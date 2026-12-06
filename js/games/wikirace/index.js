// 維基競速用戶端：直接向 zh.wikipedia.org 取條目內容（繁體 zh-tw 轉換），只允許點條目內的連結，可按上一頁；每步回報給伺服器。
// 房間／連線由 js/hub/client.js 處理；規則與計分在 server/games/wikirace.mjs。
import { $, el, renderRanking } from '../../hub/view.js';

const API = 'https://zh.wikipedia.org/w/api.php';
const SS = 'partygames-wr-stack'; // sessionStorage：重新整理後還原這回合走過的路徑

let A = null;
const W = {
  state: null, roundKey: '', playKey: '', stack: [], done: false, busy: false, tick: null, roundEnd: null, final: null,
  cache: new Map(), startP: null, loadSeq: 0,
};

const DIFF_LABEL = { easy: '🟢 簡單', medium: '🟡 中等', hard: '🔴 困難' };
/** 標題 → 繁體顯示名稱（條目載入過、或補查過的都記在這裡）。伺服器給的名稱偶爾是簡體原名，一律以這裡為準 */
const DISP = new Map();
const dispOf = (x) => (x && (DISP.get(norm(x.title)) || x.display)) || '';
function ensureDisp(x) {
  if (!x || DISP.has(norm(x.title))) return Promise.resolve();
  const url = `${API}?action=parse&page=${encodeURIComponent(norm(x.title))}&variant=zh-tw&prop=displaytitle&redirects=1&format=json&formatversion=2&origin=*`;
  return fetch(url).then((r) => r.json()).then((j) => {
    const tmp = document.createElement('div'); tmp.innerHTML = (j.parse && j.parse.displaytitle) || '';
    const t = (tmp.textContent || '').trim();
    if (t) DISP.set(norm(x.title), t);
  }).catch(() => {});
}
const norm = (s) => String(s || '').replace(/_/g, ' ').trim();
/** 目標條目的簡介（第一段，繁體）；抓不到就回空字串，不影響遊戲 */
const BLURB = new Map();
function getBlurb(x) {
  const key = norm(x.title);
  if (!BLURB.has(key)) {
    const url = `${API}?action=query&prop=extracts&exintro=1&explaintext=1&exchars=260&redirects=1&variant=zh-tw&titles=${encodeURIComponent(key)}&format=json&formatversion=2&origin=*`;
    BLURB.set(key, fetch(url).then((r) => r.json()).then((j) => {
      const pg = j.query && j.query.pages && j.query.pages[0];
      return ((pg && pg.extract) || '').replace(/\s*\n+\s*/g, ' ').trim();
    }).catch(() => ''));
  }
  return BLURB.get(key);
}
const meId = () => A.me().id;
const fmtMs = (ms) => { const s = ms / 1000; return s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)} 秒`; };
const fmtLeft = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const SETTINGS_HTML = `
  <h2>維基競速規則 <span id="wr-lockhint" class="note"></span></h2>
  <div class="grid">
    <label>限時<select id="wr-dur">
      <option value="60">1 分鐘</option><option value="120">2 分鐘</option><option value="180">3 分鐘</option><option value="300">5 分鐘</option>
      <option value="600">10 分鐘</option><option value="900">15 分鐘</option><option value="1200">20 分鐘</option><option value="1800">30 分鐘</option>
    </select></label>
    <label>回合數<select id="wr-rounds"><option value="1">1 回合</option><option value="2">2 回合</option><option value="3">3 回合</option><option value="5">5 回合</option></select></label>
    <label>難度<select id="wr-diff"><option value="easy">🟢 簡單（目標跟起點很相關，最多 2 步）</option><option value="medium">🟡 中等（有點關聯，最多 3 步）</option><option value="hard">🔴 困難（兩個條目毫不相干，要繞很遠）</option></select></label>
    <label>題目範圍<select id="wr-pool"><option value="random">🎲 完全隨機（什麼冷門條目都可能）</option><option value="popular">⭐ 熱門條目（起點取自最多條目連到的前 5000 名）</option></select></label>
  </div>
  <p class="note wr-how">所有人同時從 A 條目出發，<b>只能點條目裡的超連結</b>走到 B 條目（不能搜尋、不能直接輸入網址），可以按「上一頁」。時間內抵達的人依先後排名，沒抵達的算 DNF。條目內容直接來自 zh.wikipedia.org（繁體顯示），需要能連上維基百科。</p>`;

const SCREENS_HTML = `
<main id="screen-wr" class="screen wr">
  <header class="wr-top"><span id="wr-round" class="wr-chip">第 1 / 1 回合</span><span id="wr-timer" class="wr-timer">--</span><span id="wr-clicks" class="wr-chip">0 步</span></header>
  <div id="wr-goal" class="wr-goal hidden">
    <span class="wr-pt"><small>起點</small><b id="wr-start"></b></span>
    <span class="wr-arrow">➜</span>
    <span class="wr-pt target"><small>目標</small><b id="wr-target"></b></span>
  </div>
  <section id="wr-loading" class="wr-panel hidden"><div class="wr-big">🧭 出題中…</div><p class="wr-tip">正在向維基百科抽題目，請稍候。</p></section>
  <section id="wr-fail" class="wr-panel hidden"><div class="wr-big">😵 出不了題</div><p id="wr-fail-msg" class="wr-tip"></p></section>
  <section id="wr-intro" class="wr-panel hidden">
    <div class="wr-big">準備出發！ <span id="wr-diff-tag" class="wr-chip"></span></div>
    <p class="wr-tip">從<b id="wr-intro-start"></b>出發，點條目裡的連結走到<b id="wr-intro-target"></b>。先想想目標是什麼、跟哪些東西有關。</p>
    <div id="wr-blurb" class="wr-blurb hidden"><small>🎯 目標簡介</small><p id="wr-blurb-text"></p></div>
    <div id="wr-intro-count" class="wr-count">10</div>
  </section>
  <section id="wr-play" class="wr-panel hidden">
    <div class="wr-bar">
      <button id="wr-back" class="ghost" type="button">← 上一頁</button>
      <span id="wr-cur" class="wr-cur"></span>
      <div class="wr-find">
        <input id="wr-find" type="search" placeholder="🔍 搜尋本頁（Ctrl+F）" autocomplete="off" spellcheck="false">
        <span id="wr-find-n" class="wr-find-n"></span>
        <button id="wr-find-prev" class="ghost" type="button" title="上一個（Shift+Enter）">▲</button>
        <button id="wr-find-next" class="ghost" type="button" title="下一個（Enter）">▼</button>
      </div>
    </div>
    <div id="wr-doneban" class="wr-doneban hidden"></div>
    <div class="wr-main">
      <div id="wr-article" class="wr-article" tabindex="-1"></div>
      <aside class="wr-side"><h3>大家在哪</h3><div id="wr-prog" class="wr-prog"></div></aside>
    </div>
  </section>
  <section id="wr-result" class="wr-panel hidden">
    <h2 id="wr-result-title">本回合結果</h2>
    <div id="wr-result-rows" class="wr-rows"></div>
    <h3>目前總分</h3>
    <div id="wr-rank" class="rank-table"></div>
    <button id="wr-next" class="big primary hidden" type="button">下一回合</button>
    <p id="wr-nextin" class="tip"></p>
  </section>
  <div class="row wr-host">
    <button id="wr-end" class="ghost host-only" type="button">■ 結束遊戲</button>
    <button id="wr-lobby" class="ghost host-only" type="button">⌂ 回大廳</button>
    <button id="wr-quit" class="ghost" type="button">離開</button>
  </div>
</main>

<main id="screen-wr-final" class="screen wr">
  <h1>🏆 維基競速總排行</h1>
  <p id="wr-final-sub" class="sub"></p>
  <div id="wr-podium" class="podium"></div>
  <div id="wr-table" class="rank-table"></div>
  <div class="row">
    <button id="wr-final-lobby" class="big primary" type="button">回房間大廳</button>
    <button id="wr-final-leave" class="ghost" type="button">離開房間</button>
  </div>
  <p id="wr-final-wait" class="tip"></p>
</main>`;

const PANELS = ['wr-loading', 'wr-fail', 'wr-intro', 'wr-play', 'wr-result'];
const show = (id) => PANELS.forEach((x) => $(x).classList.toggle('hidden', x !== id));

function build() {
  const sec = el('section', 'card gset hidden');
  sec.id = 'set-wikirace';
  sec.innerHTML = SETTINGS_HTML;
  $('l-settings').append(sec);
  document.body.insertAdjacentHTML('beforeend', SCREENS_HTML);
}

// ===================== 設定面板 =====================
function fillSettings(s, ctx) {
  $('wr-dur').value = String(s.duration);
  $('wr-rounds').value = String(s.rounds);
  $('wr-pool').value = s.pool;
  $('wr-diff').value = s.difficulty;
  for (const id of ['wr-dur', 'wr-rounds', 'wr-pool', 'wr-diff']) $(id).disabled = !ctx.host;
}
const readSettings = () => ({ duration: Number($('wr-dur').value), rounds: Number($('wr-rounds').value), difficulty: $('wr-diff').value, pool: $('wr-pool').value });

// ===================== 維基百科條目 =====================
const DROP = 'script,style,link,iframe,object,embed,form,input,button,select,textarea,.mw-editsection,.navbar,.noprint,.noteTA,.mw-empty-elt';

/** 把維基百科回傳的 HTML 清乾淨：移除可執行內容，連結改成只有「站內條目」可點 */
function sanitize(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll(DROP).forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((n) => {
    for (const a of [...n.attributes]) if (/^on/i.test(a.name)) n.removeAttribute(a.name);
    const st = n.getAttribute('style');
    if (st) n.setAttribute('style', st.replace(/position\s*:[^;]*;?/gi, '').replace(/url\([^)]*\)/gi, ''));
  });
  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    img.setAttribute('src', src.startsWith('//') ? 'https:' + src : src);
    img.removeAttribute('srcset');
    img.setAttribute('loading', 'lazy');
    img.setAttribute('referrerpolicy', 'no-referrer');
  });
  doc.querySelectorAll('a').forEach((a) => {
    const h = a.getAttribute('href') || '';
    if (h.startsWith('#')) { a.dataset.wrAnchor = h.slice(1); a.setAttribute('href', '#'); return; }
    const m = /^(?:https?:)?(?:\/\/zh\.wikipedia\.org)?\/(?:wiki|zh(?:-[a-z]+)?)\/([^?#]+)/i.exec(h);
    if (m && !a.classList.contains('new')) {
      let t = '';
      try { t = decodeURIComponent(m[1]).replace(/_/g, ' '); } catch { /* 壞掉的編碼 */ }
      if (t && !t.includes(':')) { a.dataset.wr = t; a.setAttribute('href', '#'); a.removeAttribute('target'); return; } // 含半形冒號 = 檔案／分類／維基專頁，不能點
    }
    a.removeAttribute('href'); a.removeAttribute('target');
    a.classList.add('wr-off');
  });
  return doc.body.innerHTML;
}

/** 取得條目（含重新導向解析、繁體轉換），結果快取，上一頁不用再下載 */
function getPage(title) {
  const key = norm(title);
  let p = W.cache.get(key);
  if (p) return p;
  const url = `${API}?action=parse&page=${encodeURIComponent(key)}&variant=zh-tw&prop=text%7Cdisplaytitle&redirects=1&disableeditsection=1&disablelimitreport=1&format=json&formatversion=2&origin=*`;
  p = fetch(url).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then((j) => {
    if (j.error || !j.parse) throw new Error((j.error && j.error.info) || '條目不存在');
    const tmp = document.createElement('div');
    tmp.innerHTML = j.parse.displaytitle || '';
    const page = { title: norm(j.parse.title), display: (tmp.textContent || j.parse.title).trim(), html: sanitize(j.parse.text) };
    DISP.set(norm(page.title), page.display);
    W.cache.set(norm(page.title), Promise.resolve(page));
    return page;
  });
  p.catch(() => { if (W.cache.get(key) === p) W.cache.delete(key); });
  W.cache.set(key, p);
  return p;
}

// ===================== 頁內搜尋（Ctrl+F）=====================
const FIND = { hits: [], i: -1, q: '' };
const MAX_HITS = 500;

function clearHits() {
  const body = $('wr-article').querySelector('.wr-body');
  if (body) { body.querySelectorAll('mark.wr-hit').forEach((m) => m.replaceWith(document.createTextNode(m.textContent))); body.normalize(); }
  FIND.hits = []; FIND.i = -1;
}

/** 在目前條目內文標出所有符合的字（不分大小寫），保留連結的點擊；keepPos = 內容沒變、只是重新標示時 */
function runFind(scroll = true) {
  clearHits();
  const q = $('wr-find').value.trim();
  FIND.q = q;
  const body = $('wr-article').querySelector('.wr-body');
  if (!q || !body) { $('wr-find-n').textContent = ''; return; }
  const needle = q.toLowerCase();
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.toLowerCase().includes(needle)) nodes.push(n);
  outer: for (const node of nodes) {
    const text = node.nodeValue; const low = text.toLowerCase();
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (let at = low.indexOf(needle); at !== -1; at = low.indexOf(needle, pos)) {
      if (at > pos) frag.append(text.slice(pos, at));
      const m = el('mark', 'wr-hit', text.slice(at, at + needle.length));
      frag.append(m); FIND.hits.push(m);
      pos = at + needle.length;
      if (FIND.hits.length >= MAX_HITS) { frag.append(text.slice(pos)); node.replaceWith(frag); break outer; }
    }
    if (pos < text.length) frag.append(text.slice(pos));
    node.replaceWith(frag);
  }
  if (FIND.hits.length) gotoHit(0, scroll); else $('wr-find-n').textContent = '找不到';
}

function gotoHit(i, scroll = true) {
  if (!FIND.hits.length) return;
  if (FIND.hits[FIND.i]) FIND.hits[FIND.i].classList.remove('cur');
  FIND.i = (i + FIND.hits.length) % FIND.hits.length;
  const m = FIND.hits[FIND.i];
  m.classList.add('cur');
  $('wr-find-n').textContent = `${FIND.i + 1} / ${FIND.hits.length}${FIND.hits.length >= MAX_HITS ? '+' : ''}`;
  if (scroll) m.scrollIntoView({ block: 'center', inline: 'nearest' });
}

let findTimer = null;
const findSoon = () => { clearTimeout(findTimer); findTimer = setTimeout(() => runFind(), 120); };

function renderPage(page) {
  const box = $('wr-article');
  box.replaceChildren();
  box.append(el('h1', 'wr-title', page.display));
  const body = el('div', 'wr-body');
  body.innerHTML = page.html;
  box.append(body);
  box.scrollTop = 0;
  $('wr-cur').textContent = page.display;
  if ($('wr-find').value.trim()) runFind(false); // 換頁後沿用同一個關鍵字繼續標示（不自動捲動，從頁首開始看）
  else $('wr-find-n').textContent = '';
  $('wr-back').disabled = W.stack.length < 2 || W.done;
}

const saveStack = () => { try { sessionStorage.setItem(SS, JSON.stringify({ key: W.playKey, stack: W.stack })); } catch { /* ignore */ } };
const loadStack = () => { try { const j = JSON.parse(sessionStorage.getItem(SS) || 'null'); return j && j.key === W.playKey && Array.isArray(j.stack) && j.stack.length ? j.stack : null; } catch { return null; } };

const playing = () => !!W.state && W.state.phase === 'play' && !W.done;

async function visit(title) {
  if (!playing() || W.busy) return;
  W.busy = true;
  $('wr-article').classList.add('loading');
  const seq = ++W.loadSeq;
  try {
    const page = await getPage(title);
    if (seq !== W.loadSeq || !playing()) return;
    W.stack.push({ title: page.title, display: page.display });
    saveStack();
    renderPage(page);
    $('wr-clicks').textContent = `${W.stack.length - 1} 步`;
    A.send({ t: 'nav', via: 'link', title: page.title, display: page.display });
  } catch (e) {
    A.toast('條目載入失敗，請再點一次（' + (e.message || e) + '）', true);
  } finally {
    W.busy = false;
    $('wr-article').classList.remove('loading');
  }
}

async function back() {
  if (!playing() || W.busy || W.stack.length < 2) return;
  W.busy = true;
  const seq = ++W.loadSeq;
  try {
    const prev = W.stack[W.stack.length - 2];
    const page = await getPage(prev.title);
    if (seq !== W.loadSeq || !playing()) return;
    W.stack.pop();
    saveStack();
    renderPage(page);
    A.send({ t: 'nav', via: 'back', title: page.title, display: page.display });
  } catch (e) {
    A.toast('條目載入失敗，請再按一次', true);
  } finally { W.busy = false; }
}

function onArticleClick(e) {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  if (a.dataset.wr) visit(a.dataset.wr);
  else if (a.dataset.wrAnchor !== undefined) {
    let id = a.dataset.wrAnchor;
    try { id = decodeURIComponent(id); } catch { /* 用原值 */ }
    const t = [...$('wr-article').querySelectorAll('[id]')].find((x) => x.id === id);
    if (t) t.scrollIntoView({ block: 'start' });
  } else A.toast('這個連結不能點（只能點維基百科的條目連結）');
}

// ===================== 進入／離開 =====================
function enter() {
  Object.assign(W, { state: null, roundKey: '', playKey: '', stack: [], done: false, busy: false, roundEnd: null, final: null, startP: null });
  W.cache.clear();
  clearInterval(W.tick);
  W.tick = setInterval(tick, 200);
}
function exit() {
  clearInterval(W.tick); W.tick = null;
  W.state = null; W.cache.clear(); W.startP = null;
  try { sessionStorage.removeItem(SS); } catch { /* ignore */ }
}

function message(m) {
  switch (m.t) {
    case 'state': return onState(m);
    case 'roundEnd': return onRoundEnd(m);
    case 'final': return onFinal(m);
    default: return;
  }
}
function onHub() {
  if (W.roundEnd) applyNext();
  if (W.final) applyFinalButtons();
}

// ===================== 狀態 =====================
function onState(m) {
  W.state = m;
  if (m.phase === 'final') return;
  A.show('wr');
  $('wr-round').textContent = `第 ${m.idx} / ${m.total} 回合`;
  const goal = $('wr-goal');
  goal.classList.toggle('hidden', !m.start);
  if (m.start) { // 先用伺服器給的名稱，補查繁體後再換
    const paint = () => { $('wr-start').textContent = dispOf(m.start); $('wr-target').textContent = dispOf(m.target); $('wr-intro-start').textContent = `「${dispOf(m.start)}」`; $('wr-intro-target').textContent = `「${dispOf(m.target)}」`; };
    paint();
    Promise.all([ensureDisp(m.start), ensureDisp(m.target)]).then(() => { if (W.state === m) paint(); });
  }
  const me = m.players.find((p) => p.id === meId());
  const myClicks = me ? me.clicks : 0;
  $('wr-clicks').textContent = `${myClicks} 步`;

  if (m.phase === 'loading') { W.roundKey = ''; W.roundEnd = null; show('wr-loading'); }
  else if (m.phase === 'failed') { show('wr-fail'); $('wr-fail-msg').textContent = (m.error || '') + (A.isHost() ? '' : '（請房主回大廳重開）'); }
  else if (m.phase === 'intro') {
    W.roundEnd = null;
    show('wr-intro');
    $('wr-diff-tag').textContent = DIFF_LABEL[m.difficulty] || '';
    const key = `${m.idx}|${m.start.title}|${m.target.title}`;
    if (W.roundKey !== key) { // 新回合：清掉快取，背景先載入起點（開賽那刻才顯示，所以不會有人搶先看）
      W.roundKey = key; W.done = false; W.stack = []; W.cache.clear(); $('wr-find').value = '';
      W.startP = getPage(m.start.title); W.startP.catch(() => {});
      $('wr-blurb').classList.add('hidden');
      getBlurb(m.target).then((t) => {
        if (W.roundKey !== key || !t) return;
        $('wr-blurb-text').textContent = t;
        $('wr-blurb').classList.remove('hidden');
      });
    }
  } else if (m.phase === 'play') {
    W.roundEnd = null;
    show('wr-play');
    const key = `${m.idx}|${m.start.title}|${m.target.title}`;
    if (W.playKey !== key) { W.playKey = key; W.roundKey = key; startPlay(m); }
    W.done = !!(me && me.done);
    renderProgress(m);
    renderDone(m, me);
    $('wr-back').disabled = W.stack.length < 2 || W.done;
  }
  tick();
}

async function startPlay(m) {
  W.stack = loadStack() || [{ title: m.start.title, display: dispOf(m.start) }]; // 重新整理後接續走過的路
  W.done = false;
  $('wr-article').replaceChildren(el('p', 'wr-tip', '載入條目中…'));
  const top = W.stack[W.stack.length - 1];
  try {
    const page = await (W.stack.length === 1 && W.startP ? W.startP : getPage(top.title));
    if (W.playKey !== `${m.idx}|${m.start.title}|${m.target.title}`) return;
    renderPage(page);
  } catch (e) {
    $('wr-article').replaceChildren(el('p', 'wr-tip', '條目載入失敗：' + (e.message || e) + '。確認網路能連到 zh.wikipedia.org，再按「重新載入」。'));
    const b = el('button', 'ghost', '重新載入'); b.type = 'button';
    b.addEventListener('click', () => { W.cache.clear(); startPlay(m); });
    $('wr-article').append(b);
  }
  $('wr-clicks').textContent = `${W.stack.length - 1} 步`;
}

function renderDone(m, me) {
  const ban = $('wr-doneban');
  ban.classList.toggle('hidden', !(me && me.done));
  if (me && me.done) ban.textContent = `🎉 你抵達了「${dispOf(m.target)}」！第 ${me.doneRank || '?'} 個到達（${fmtMs(me.doneMs)}、${me.clicks} 步）。等其他人到達或時間結束…`;
}

function renderProgress(m) {
  const box = $('wr-prog');
  box.replaceChildren();
  const list = m.players.filter((p) => !p.spectator).sort((a, b) => (b.done - a.done) || (a.doneMs || 0) - (b.doneMs || 0) || b.clicks - a.clicks);
  list.forEach((p) => {
    const c = el('div', 'wr-pchip' + (p.done ? ' done' : '') + (p.id === meId() ? ' me' : '') + (p.connected ? '' : ' off'));
    c.append(el('b', null, p.nick), el('span', 'wr-pst', p.done ? `✔ 第 ${p.doneRank} 個抵達・${fmtMs(p.doneMs)}` : `${p.clicks} 步`), el('span', 'wr-pcur', p.cur ? '📍 ' + p.cur : ''));
    box.append(c);
  });
}

function tick() {
  const s = W.state;
  if (!s) return;
  const t = $('wr-timer');
  if (s.phase === 'intro') {
    const left = Math.max(0, Math.ceil((A.toLocal(s.introEndsAt) - Date.now()) / 1000));
    $('wr-intro-count').textContent = String(left);
    t.textContent = '準備'; t.classList.remove('low');
  } else if (s.phase === 'play') {
    const left = Math.max(0, Math.ceil((A.toLocal(s.endsAt) - Date.now()) / 1000));
    t.textContent = fmtLeft(left);
    t.classList.toggle('low', left <= 30);
  } else if (s.phase === 'roundEnd') {
    t.textContent = '—'; t.classList.remove('low');
    if (W.roundEnd && W.roundEnd.nextAt) {
      const r = Math.max(0, Math.ceil((A.toLocal(W.roundEnd.nextAt) - Date.now()) / 1000));
      $('wr-nextin').textContent = r > 0 ? `${r} 秒後自動${W.roundEnd.last ? '看總排行' : '下一回合'}` : '';
    }
  } else { t.textContent = '--'; t.classList.remove('low'); }
}

// ===================== 結果 =====================
function onRoundEnd(m) {
  W.roundEnd = m;
  W.done = true; // 這回合結束，不能再點
  A.show('wr');
  show('wr-result');
  $('wr-goal').classList.remove('hidden');
  $('wr-start').textContent = dispOf(m.start); $('wr-target').textContent = dispOf(m.target);
  $('wr-round').textContent = `第 ${m.idx} / ${m.total} 回合`;
  const arrived = m.results.filter((r) => r.rank).length;
  $('wr-result-title').textContent = m.reason === 'abandoned' ? '本回合中止' : `${arrived} / ${m.results.length} 人抵達「${dispOf(m.target)}」`;
  const rows = $('wr-result-rows'); rows.replaceChildren();
  m.results.forEach((r) => {
    const row = el('div', 'wr-row' + (r.rank ? '' : ' dnf') + (r.id === meId() ? ' me' : ''));
    const head = el('div', 'wr-rowhead');
    head.append(
      el('span', 'wr-rk', r.rank ? (['🥇', '🥈', '🥉'][r.rank - 1] || String(r.rank)) : 'DNF'),
      el('span', 'wr-nm', r.nick),
      el('span', 'wr-meta', r.rank ? `${fmtMs(r.ms)}・${r.clicks} 步` : `${r.clicks} 步（未抵達）`),
      el('span', 'wr-pts', r.points ? `+${r.points}` : '0'),
    );
    row.append(head);
    const det = el('details', 'wr-path');
    det.append(el('summary', null, '走過的路徑'), el('p', null, r.path.join(' → ')));
    row.append(det);
    rows.append(row);
  });
  const rank = $('wr-rank'); rank.replaceChildren();
  m.ranking.forEach((r) => {
    const row = el('div', 'mrow' + (r.id === meId() ? ' me' : ''));
    row.append(el('span', 'rk', String(r.rank)), el('span', 'nm', r.nick), el('span', 'pt', `${r.score}`), el('span', 'tt', ''));
    rank.append(row);
  });
  applyNext();
}

function applyNext() {
  const host = A.isHost();
  const last = W.roundEnd && W.roundEnd.last;
  $('wr-next').classList.toggle('hidden', !host);
  $('wr-next').textContent = last ? '查看總排行' : '下一回合';
  if (!host) $('wr-nextin').textContent = '等待房主…（也會自動繼續）';
}

function onFinal(m) {
  W.final = m;
  clearInterval(W.tick); W.tick = null;
  try { sessionStorage.removeItem(SS); } catch { /* ignore */ }
  $('wr-final-sub').textContent = `共 ${m.total} 回合`;
  renderRanking({ podium: $('wr-podium'), table: $('wr-table') }, m.ranking, meId(), (r) => `第一名 ${r.wins} 回合・抵達 ${r.finishes}/${r.rounds} 回合`);
  A.show('wr-final');
  applyFinalButtons();
}

function applyFinalButtons() {
  const host = A.isHost();
  $('wr-final-lobby').classList.toggle('hidden', !host);
  $('wr-final-wait').textContent = host ? '' : '等待房主回到大廳…';
}

// ===================== 綁定一次性事件 =====================
function init(api) {
  A = api;
  build();
  $('wr-article').addEventListener('click', onArticleClick);
  $('wr-back').addEventListener('click', back);
  $('wr-next').addEventListener('click', () => A.send({ t: 'next' }));
  $('wr-end').addEventListener('click', () => { if (confirm('結束遊戲並顯示總排行？')) A.send({ t: 'end' }); });
  $('wr-lobby').addEventListener('click', () => { if (confirm('結束這場遊戲，回到房間大廳？')) A.toLobby(); });
  $('wr-quit').addEventListener('click', () => { if (confirm('離開房間？')) A.leave(); });
  $('wr-final-lobby').addEventListener('click', () => A.toLobby());
  $('wr-final-leave').addEventListener('click', () => A.leave());
  const find = $('wr-find');
  find.addEventListener('input', findSoon);
  find.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (FIND.q !== find.value.trim()) runFind(); else gotoHit(FIND.i + (e.shiftKey ? -1 : 1)); }
    else if (e.key === 'Escape') { find.value = ''; runFind(); find.blur(); }
  });
  $('wr-find-next').addEventListener('click', () => gotoHit(FIND.i + 1));
  $('wr-find-prev').addEventListener('click', () => gotoHit(FIND.i - 1));
  document.addEventListener('keydown', (e) => {
    if (!$('screen-wr').classList.contains('active') || $('wr-play').classList.contains('hidden')) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyF') { e.preventDefault(); find.focus(); find.select(); return; } // 瀏覽器內建的 Ctrl+F 會找整個網頁，改成只找條目
    if (e.target === find) return;
    if (e.altKey && e.code === 'ArrowLeft') { e.preventDefault(); back(); }
  });
}

export default {
  meta: { id: 'wikirace', name: '維基競速', icon: '🧭', desc: '隨機抽兩個維基百科條目（繁體中文），所有人從 A 條目出發，只能點條目裡的超連結走到 B 條目，可以按上一頁。限時內先到的先贏，沒到的算 DNF。' },
  init,
  settings: {
    get el() { return $('set-wikirace'); },
    fill: fillSettings,
    read: readSettings,
  },
  enter, exit, message, onHub,
};
