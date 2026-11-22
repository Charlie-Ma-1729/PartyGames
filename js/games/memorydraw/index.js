// 記憶重畫用戶端：看圖 → 憑記憶畫 → 匿名並排投票（最像／最爆笑）→ 揭曉。房間／連線由 js/hub/client.js 處理。
import { $, el, renderRanking } from '../../hub/view.js';
import { pickRow } from '../../hub/vote.js';
import { Board, FreeInput, thumb, toolbar } from '../common/draw.js';

let A = null;
let board = null;
let input = null;
let bestPick = null;
let funnyPick = null;

const D = { state: null, idx: 0, image: null, gallery: null, reveal: null, final: null, tick: null, tool: { ci: 0, w: 8 }, myVote: null, myKey: null, done: false, sel: { best: null, funny: null } };

const SETTINGS_HTML = `
  <h2>記憶重畫規則 <span id="md-lockhint" class="note"></span></h2>
  <div class="grid">
    <label>回合數（幾張圖）<select id="md-rounds">${[1, 2, 3, 4, 5, 6, 8].map((n) => `<option value="${n}">${n} 張</option>`).join('')}</select></label>
    <label>圖片難度<select id="md-level"><option value="icons">簡單卡通（海綿寶寶、凱蒂貓…）</option><option value="easy">簡化剪影（動漫角色）</option><option value="normal">普通（角色圖）</option><option value="hard">困難（作品海報）</option><option value="mixed">全部混合</option></select></label>
    <label>看圖時間<select id="md-show"><option value="3">3 秒（很難）</option><option value="5">5 秒</option><option value="8">8 秒（輕鬆）</option></select></label>
    <label>作畫時間<select id="md-draw">${[45, 60, 75, 90, 120].map((n) => `<option value="${n}">${n} 秒</option>`).join('')}</select></label>
  </div>
  <p id="md-imginfo" class="note"></p>
  <p class="note cd-how">玩法：先看一張圖幾秒鐘，圖消失後每個人在自己的畫布上憑記憶重畫（互相看不到）。時間到後匿名並排展示所有畫作和原圖，每人投一張「最像」（不能投自己），還可以再投一張「最爆笑」。最像 +3 分，其他有得票的依票數加分，最爆笑 +1 分。至少 2 人。</p>`;

const SCREENS_HTML = `
<main id="screen-md" class="screen cd md">
  <header class="cd-top"><span id="md-round" class="cd-chip">第 1 / 1 張</span><span id="md-timer" class="cd-timer">--</span><span id="md-score" class="cd-chip">0 分</span></header>
  <p id="md-tip" class="cd-roles"></p>
  <div id="md-stage" class="cd-stage">
    <canvas id="md-canvas"></canvas>
    <div id="md-over" class="fa-over"></div>
    <img id="md-img" class="md-img hidden" alt="">
    <div id="md-cover" class="cd-intro hidden"></div>
  </div>
  <section id="md-tools" class="cd-panel hidden">
    <div id="md-toolbar"></div>
    <div class="row"><button id="md-donebtn" class="big primary" type="button">✅ 我畫好了</button></div>
    <p id="md-donen" class="tip"></p>
  </section>
  <section id="md-gallery" class="cd-panel hidden">
    <h3 id="md-gtitle">匿名作品（原圖在最上面）</h3>
    <div class="md-ref"><img id="md-refimg" alt="原圖"><span>原圖</span></div>
    <div id="md-grid" class="md-grid"></div>
  </section>
  <section id="md-votebox" class="cd-panel hidden">
    <h3>🏅 最像原圖的是？（必選，不能投自己）</h3>
    <div id="md-best"></div>
    <h3>😂 最爆笑的是？（可不選）</h3>
    <div id="md-funny"></div>
    <div class="row"><button id="md-submit" class="big primary" type="button" disabled>送出投票</button></div>
    <p id="md-votewait" class="tip"></p>
  </section>
  <section id="md-result" class="cd-panel hidden">
    <h2 id="md-result-title">本回合結果</h2>
    <p id="md-result-src" class="note"></p>
    <h3>目前排行</h3>
    <div id="md-rank" class="rank-table"></div>
    <button id="md-next" class="big primary hidden" type="button">下一張</button>
    <p id="md-nextin" class="tip"></p>
  </section>
  <div class="row cd-host">
    <button id="md-skip" class="ghost host-only" type="button">⤼ 略過這回合</button>
    <button id="md-end" class="ghost host-only" type="button">■ 結束遊戲</button>
    <button id="md-lobby" class="ghost host-only" type="button">⌂ 回大廳</button>
    <button id="md-quit" class="ghost" type="button">離開</button>
  </div>
</main>

<main id="screen-md-final" class="screen cd">
  <h1>🏆 最終排行榜</h1>
  <p id="md-final-sub" class="sub"></p>
  <div id="md-podium" class="podium"></div>
  <div id="md-table" class="rank-table"></div>
  <div class="row">
    <button id="md-final-lobby" class="big primary" type="button">回房間大廳</button>
    <button id="md-final-leave" class="ghost" type="button">離開房間</button>
  </div>
  <p id="md-final-wait" class="tip"></p>
</main>`;

const meId = () => A.me().id;
const me = () => (D.state ? D.state.players.find((p) => p.id === meId()) : null);
const isPlayer = () => { const m = me(); return !!m && !m.spectator; };
const canDraw = () => !!D.state && D.state.phase === 'draw' && isPlayer() && !D.done && Date.now() < A.toLocal(D.state.endsAt);

function build() {
  const sec = el('section', 'card gset hidden');
  sec.id = 'set-memorydraw';
  sec.innerHTML = SETTINGS_HTML;
  $('l-settings').append(sec);
  document.body.insertAdjacentHTML('beforeend', SCREENS_HTML);
  board = new Board($('md-canvas'));
  input = new FreeInput($('md-over'), {
    canDraw,
    ci: () => D.tool.ci,
    width: () => D.tool.w,
    board,
    send: (ops) => A.send({ t: 'ops', ops }),
  });
  drawToolbar();
}
const drawToolbar = () => toolbar($('md-toolbar'), D.tool, { clear: () => { if (!canDraw()) return; board.clear(); A.send({ t: 'ops', ops: [{ k: 'clear' }] }); } });

// ===================== 設定面板 =====================
function fillSettings(s, ctx) {
  $('md-rounds').value = String(s.rounds);
  $('md-level').value = s.level;
  $('md-show').value = String(s.showSec);
  $('md-draw').value = String(s.drawSec);
  for (const id of ['md-rounds', 'md-level', 'md-show', 'md-draw']) $(id).disabled = !ctx.host;
  const im = (ctx.info && ctx.info.images) || { total: 0 };
  $('md-imginfo').textContent = im.total ? `圖庫共 ${im.total} 張（簡單卡通 ${im.icons}／簡化 ${im.easy}／普通 ${im.normal}／困難 ${im.hard}）` : '⚠ 圖庫是空的：請在伺服器執行 node scripts/fetch-images.mjs';
}
const readSettings = () => ({ rounds: Number($('md-rounds').value), level: $('md-level').value, showSec: Number($('md-show').value), drawSec: Number($('md-draw').value) });

// ===================== 進入／離開 =====================
function resetRound(idx) {
  D.idx = idx; D.image = null; D.gallery = null; D.reveal = null; D.myVote = null; D.myKey = null; D.done = false; D.sel = { best: null, funny: null };
  if (input) input.reset();
}
function enter() {
  Object.assign(D, { state: null, final: null });
  resetRound(0);
  board.clear();
  clearInterval(D.tick);
  D.tick = setInterval(tick, 200);
}
function exit() { clearInterval(D.tick); D.tick = null; D.state = null; }

// ===================== 訊息 =====================
function message(m) {
  switch (m.t) {
    case 'state': return onState(m);
    case 'show': resetRound(m.idx); D.image = m.image; board.clear(); renderStage(); return;
    case 'gallery': D.gallery = m; D.image = m.image || D.image; if (D.idx !== m.idx) D.idx = m.idx; renderGallery(); return;
    case 'mykey': D.myKey = m.key; renderVoteBox(); return;
    case 'myvote': D.myVote = m; D.sel = { best: m.best, funny: m.funny }; renderVoteBox(); return;
    case 'reveal': return onReveal(m);
    case 'final': return onFinal(m);
    default: return;
  }
}
function onHub() {
  if (D.reveal) applyNext();
  if (D.final) applyFinalButtons();
}

function onState(m) {
  const prev = D.state;
  D.state = m;
  if (m.phase === 'final') return;
  A.show('md');
  if (prev && prev.phase === 'draw' && m.phase !== 'draw') input.cancel();
  if (m.phase === 'draw' && (!prev || prev.phase !== 'draw')) { board.clear(); drawToolbar(); }
  $('md-round').textContent = `第 ${m.idx} / ${m.total} 張`;
  const meP = me();
  $('md-score').textContent = `${meP ? meP.score : 0} 分`;
  renderStage();
  const spectator = !isPlayer();
  $('md-tools').classList.toggle('hidden', m.phase !== 'draw' || spectator);
  $('md-donebtn').disabled = D.done;
  $('md-donen').textContent = `${m.done}/${m.need} 人畫好了`;
  $('md-gallery').classList.toggle('hidden', !(m.phase === 'vote' || m.phase === 'reveal'));
  $('md-votebox').classList.toggle('hidden', m.phase !== 'vote' || spectator);
  $('md-result').classList.toggle('hidden', m.phase !== 'reveal');
  if (m.phase !== 'reveal') D.reveal = null;
  renderVoteBox();
  tick();
}

function renderStage() {
  const s = D.state; if (!s) return;
  const showing = s.phase === 'show';
  const img = $('md-img');
  img.classList.toggle('hidden', !showing || !D.image);
  if (showing && D.image && img.src !== D.image) img.src = D.image;
  const stage = $('md-stage');
  stage.classList.toggle('hidden', s.phase === 'vote' || s.phase === 'reveal');
  $('md-over').classList.toggle('mine', s.phase === 'draw' && isPlayer() && !D.done);
  $('md-tip').textContent = showing ? '👀 記住這張圖！' : s.phase === 'draw' ? (isPlayer() ? '🖌 憑記憶把它畫出來（別人看不到你的畫布）' : '👀 旁觀中…') : s.phase === 'vote' ? '🗳 投票時間' : '';
}

// ===================== 投票 / 揭曉 =====================
function renderGallery(reveal) {
  const g = D.gallery;
  if (!g) return;
  $('md-refimg').src = g.image || D.image || '';
  const grid = $('md-grid');
  const items = reveal ? reveal.items.map((it) => ({ ...it, ops: (g.items.find((x) => x.key === it.key) || { ops: [] }).ops })) : g.items;
  grid.replaceChildren();
  for (const it of items) {
    const card = el('div', 'md-card' + (reveal && it.id === meId() ? ' me' : ''));
    const label = el('div', 'md-key', reveal ? `${it.key}：${it.nick}` : it.key);
    card.append(label, thumb(it.ops || [], 420));
    if (reveal) card.append(el('div', 'md-res', `🏅 ${it.best} 票　😂 ${it.funny} 票　+${it.gain} 分`));
    grid.append(card);
  }
  $('md-gtitle').textContent = reveal ? '揭曉！（誰畫的 · 得票）' : '匿名作品（原圖在最上面）';
  renderVoteBox();
}

function renderVoteBox() {
  const g = D.gallery; const s = D.state;
  if (!g || !s || s.phase !== 'vote' || !isPlayer()) return;
  const keys = g.items.map((i) => i.key);
  const sig = keys.join('') + (D.myKey || '');
  if ($('md-best').dataset.sig !== sig) {
    const mk = (box, onPick, withSelf) => {
      box.replaceChildren();
      const row = pickRow(keys.map((k) => ({ id: k, label: k, disabled: k === D.myKey, sub: k === D.myKey ? '（你的畫）' : '' })), onPick);
      box.append(row.root); box.dataset.sig = sig;
      return row;
    };
    bestPick = mk($('md-best'), (k) => { D.sel.best = k; $('md-submit').disabled = false; });
    funnyPick = mk($('md-funny'), (k) => { D.sel.funny = D.sel.funny === k ? null : k; funnyPick.set(D.sel.funny); });
    $('md-funny').dataset.sig = sig;
  }
  const voted = !!D.myVote;
  bestPick.set(D.sel.best); funnyPick.set(D.sel.funny);
  bestPick.lock(voted); funnyPick.lock(voted);
  $('md-submit').disabled = voted || !D.sel.best;
  $('md-votewait').textContent = voted ? `已投票 ✅ 等待其他人…（${s.voted}/${s.voters}）` : `${s.voted}/${s.voters} 人已投票`;
}

function onReveal(m) {
  D.reveal = m;
  A.show('md');
  $('md-stage').classList.add('hidden');
  for (const id of ['md-tools', 'md-votebox']) $(id).classList.add('hidden');
  $('md-gallery').classList.remove('hidden');
  $('md-result').classList.remove('hidden');
  $('md-round').textContent = `第 ${m.idx} / ${m.total} 張`;
  $('md-tip').textContent = '';
  $('md-result-title').textContent = m.character ? `原圖：${m.title} — ${m.character}` : `原圖：${m.title}`;
  $('md-result-src').textContent = m.source ? `來源：${m.source}` : '';
  const rank = $('md-rank'); rank.replaceChildren();
  m.ranking.forEach((r) => {
    const row = el('div', 'mrow' + (r.id === meId() ? ' me' : ''));
    row.append(el('span', 'rk', String(r.rank)), el('span', 'nm', r.nick), el('span', 'pt', `${r.score}`), el('span', 'tt', ''));
    rank.append(row);
  });
  renderGallery(m);
  applyNext();
}

function applyNext() {
  const host = A.isHost();
  const last = D.reveal && D.reveal.last;
  $('md-next').classList.toggle('hidden', !host);
  $('md-next').textContent = last ? '查看最終排行榜' : '下一張';
  if (!host) $('md-nextin').textContent = '等待房主…（也會自動換下一張）';
}

function onFinal(m) {
  D.final = m;
  clearInterval(D.tick); D.tick = null;
  $('md-final-sub').textContent = `共 ${m.total} 張圖`;
  renderRanking({ podium: $('md-podium'), table: $('md-table') }, m.ranking, meId(), (r) => `最像 ${r.wins} 次・最爆笑 ${r.funnies} 次`);
  A.show('md-final');
  applyFinalButtons();
}
function applyFinalButtons() {
  const host = A.isHost();
  $('md-final-lobby').classList.toggle('hidden', !host);
  $('md-final-wait').textContent = host ? '' : '等待房主回到大廳…';
}

// ===================== 計時 =====================
function tick() {
  const s = D.state; const t = $('md-timer');
  if (!s) return;
  if (s.endsAt && ['show', 'draw', 'vote'].includes(s.phase)) {
    const left = Math.max(0, Math.ceil((A.toLocal(s.endsAt) - Date.now()) / 1000));
    t.textContent = String(left);
    t.classList.toggle('low', left <= 5);
    if (s.phase === 'draw' && left <= 0 && input) input.up({}); // 時間到：結束正在畫的那一筆（會先把剩下的點送出）
  } else { t.textContent = '—'; t.classList.remove('low'); }
  if (s.phase === 'reveal' && D.reveal && D.reveal.nextAt && A.isHost()) {
    const r = Math.max(0, Math.ceil((A.toLocal(D.reveal.nextAt) - Date.now()) / 1000));
    $('md-nextin').textContent = r > 0 ? `${r} 秒後自動下一張` : '';
  }
}

// ===================== 綁定一次性事件 =====================
function init(api) {
  A = api;
  build();
  $('md-donebtn').addEventListener('click', () => { if (D.done) return; D.done = true; input.up({}); $('md-donebtn').disabled = true; A.send({ t: 'done' }); renderStage(); });
  $('md-submit').addEventListener('click', () => {
    if (!D.sel.best || D.myVote) return;
    A.send({ t: 'vote', best: D.sel.best, funny: D.sel.funny });
    $('md-submit').disabled = true;
  });
  $('md-next').addEventListener('click', () => A.send({ t: 'next' }));
  $('md-skip').addEventListener('click', () => { if (confirm('略過這一張（不計分）？')) A.send({ t: 'skip' }); });
  $('md-end').addEventListener('click', () => { if (confirm('結束遊戲並顯示最終排行榜？')) A.send({ t: 'end' }); });
  $('md-lobby').addEventListener('click', () => { if (confirm('結束這場遊戲，回到房間大廳？')) A.toLobby(); });
  $('md-quit').addEventListener('click', () => { if (confirm('離開房間？')) A.leave(); });
  $('md-final-lobby').addEventListener('click', () => A.toLobby());
  $('md-final-leave').addEventListener('click', () => A.leave());
}

export default {
  meta: { id: 'memorydraw', name: '記憶重畫', icon: '🧠', desc: '看一張圖幾秒鐘，圖消失後憑記憶把它畫出來！匿名並排投票選最像和最爆笑。' },
  init,
  settings: {
    get el() { return $('set-memorydraw'); },
    fill: fillSettings,
    read: readSettings,
    startHint: () => null,
  },
  enter, exit, message, onHub,
};
