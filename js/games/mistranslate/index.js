// 亂翻台詞用戶端：看被亂翻過的台詞、8 選 1 或打字搜尋猜作品名，提示隨時間公開。房間／連線由 js/hub/client.js 處理。
import { $, el, renderRanking } from '../../hub/view.js';

let A = null;

const LANG = { 'zh-TW': '中文', en: '英文', ja: '日文', ko: '韓文', fr: '法文', de: '德文', es: '西班牙文', ru: '俄文', it: '義大利文', pt: '葡萄牙文', th: '泰文', vi: '越南文', id: '印尼文', tr: '土耳其文', ar: '阿拉伯文', cy: '威爾斯文', mt: '馬爾他文', sw: '斯瓦希里文', zu: '祖魯文', yo: '約魯巴文', ig: '伊博文', am: '阿姆哈拉文', ne: '尼泊爾文', haw: '夏威夷文', sm: '薩摩亞文', la: '拉丁文', eo: '世界語', ku: '庫德文', mi: '毛利文', jw: '爪哇文', su: '巽他文', gd: '蘇格蘭蓋爾文', ht: '海地克里奧爾文', lb: '盧森堡文', yi: '意第緒文', uz: '烏茲別克文', kk: '哈薩克文', mn: '蒙古文', si: '僧伽羅文', my: '緬甸文', km: '高棉文', lo: '寮文', ha: '豪薩文', sn: '修納文', st: '塞索托文', xh: '科薩文' };
const D = { state: null, q: null, hints: [], result: null, reveal: null, final: null, tick: null, works: [], typedLeft: 3 };

const SETTINGS_HTML = `
  <h2>亂翻台詞規則 <span id="mt-lockhint" class="note"></span></h2>
  <div class="grid">
    <label>題數<select id="mt-rounds">${[5, 8, 10, 15, 20, 30].map((n) => `<option value="${n}">${n} 題</option>`).join('')}</select></label>
    <label>難度（翻譯跳數）<select id="mt-hops"><option value="5">5 跳：入門</option><option value="8">8 跳：普通</option><option value="10">10 跳：困難</option><option value="12">12 跳：很難</option><option value="15">15 跳：地獄</option><option value="20">20 跳：不可能</option></select></label>
    <label>作答方式<select id="mt-mode"><option value="choice">8 選 1</option><option value="typing">打字搜尋（最多猜 3 次）</option></select></label>
    <label>題目來源<select id="mt-source"><option value="all">全部（作品台詞＋人物名言）</option><option value="work">只要作品台詞（猜作品）</option><option value="person">只要人物名言（猜是誰說的）</option></select></label>
    <label>每題時間<select id="mt-sec">${[20, 30, 40, 50].map((n) => `<option value="${n}">${n} 秒</option>`).join('')}</select></label>
  </div>
  <p id="mt-info" class="note"></p>
  <p class="note cd-how">玩法：經典台詞被翻來翻去（中→英→日→…→中）變得怪怪的，猜猜它出自哪部作品；如果是名人名言，就選是誰說的！提示（類型／領域 → 年份 → 角色／身分）會隨時間公開，答得越快、用越少提示分數越高。最後揭曉每一跳的翻譯結果。單人也能玩。</p>`;

const SCREENS_HTML = `
<main id="screen-mt" class="screen cd mt">
  <header class="cd-top"><span id="mt-round" class="cd-chip">第 1 / 1 題</span><span id="mt-timer" class="cd-timer">--</span><span id="mt-score" class="cd-chip">0 分</span></header>
  <section id="mt-qbox" class="cd-panel">
    <p id="mt-hopbadge" class="mt-hopbadge"></p>
    <div id="mt-text" class="mt-text">…</div>
    <div id="mt-hints" class="mt-hints"></div>
  </section>
  <section id="mt-choice" class="cd-panel hidden"><div id="mt-choices" class="mt-choices"></div></section>
  <section id="mt-typing" class="cd-panel hidden">
    <form id="mt-form" class="cd-gform" autocomplete="off">
      <input id="mt-input" maxlength="40" placeholder="輸入作品名（會即時搜尋）" enterkeyhint="send">
      <button class="primary" type="submit">送出</button>
    </form>
    <div id="mt-suggest" class="mt-suggest"></div>
  </section>
  <p id="mt-feedback" class="mt-feedback"></p>
  <p id="mt-wait" class="tip"></p>
  <section id="mt-result" class="cd-panel hidden">
    <h2 id="mt-result-title">揭曉</h2>
    <div id="mt-chain" class="mt-chain"></div>
    <p id="mt-meta" class="note"></p>
    <div id="mt-players" class="mt-players"></div>
    <h3>目前排行</h3>
    <div id="mt-rank" class="rank-table"></div>
    <button id="mt-next" class="big primary hidden" type="button">下一題</button>
    <p id="mt-nextin" class="tip"></p>
  </section>
  <div class="row cd-host">
    <button id="mt-skip" class="ghost host-only" type="button">⤼ 直接揭曉</button>
    <button id="mt-end" class="ghost host-only" type="button">■ 結束遊戲</button>
    <button id="mt-lobby" class="ghost host-only" type="button">⌂ 回大廳</button>
    <button id="mt-quit" class="ghost" type="button">離開</button>
  </div>
</main>

<main id="screen-mt-final" class="screen cd">
  <h1>🏆 最終排行榜</h1>
  <p id="mt-final-sub" class="sub"></p>
  <div id="mt-podium" class="podium"></div>
  <div id="mt-table" class="rank-table"></div>
  <div class="row">
    <button id="mt-final-lobby" class="big primary" type="button">回房間大廳</button>
    <button id="mt-final-leave" class="ghost" type="button">離開房間</button>
  </div>
  <p id="mt-final-wait" class="tip"></p>
</main>`;

const meId = () => A.me().id;
const me = () => (D.state ? D.state.players.find((p) => p.id === meId()) : null);
const isSpectator = () => { const m = me(); return !!m && m.spectator; };

function build() {
  const sec = el('section', 'card gset hidden');
  sec.id = 'set-mistranslate';
  sec.innerHTML = SETTINGS_HTML;
  $('l-settings').append(sec);
  document.body.insertAdjacentHTML('beforeend', SCREENS_HTML);
}

// ===================== 設定面板 =====================
function fillSettings(s, ctx) {
  $('mt-rounds').value = String(s.rounds);
  $('mt-hops').value = String(s.hops);
  $('mt-mode').value = s.mode;
  $('mt-sec').value = String(s.answerSec);
  $('mt-source').value = s.source || 'all';
  for (const id of ['mt-rounds', 'mt-hops', 'mt-mode', 'mt-sec', 'mt-source']) $(id).disabled = !ctx.host;
  const info = ctx.info || {};
  D.works = info.works || [];
  const n = (info.hops && info.hops[String(s.hops)]) || 0;
  const k = info.kinds || {};
  $('mt-info').textContent = info.lines ? `題庫共 ${info.lines} 句（作品台詞 ${k.work ?? info.lines}、人物名言 ${k.person ?? 0}；${s.hops} 跳可用 ${n} 句）。同一系列每場最多 2 題` : '⚠ 題庫是空的：請在伺服器執行 node scripts/build-mistranslate.mjs';
}
const readSettings = () => ({ rounds: Number($('mt-rounds').value), hops: Number($('mt-hops').value), mode: $('mt-mode').value, answerSec: Number($('mt-sec').value), source: $('mt-source').value });

// ===================== 進入／離開 =====================
function enter() {
  Object.assign(D, { state: null, q: null, hints: [], result: null, reveal: null, final: null });
  clearInterval(D.tick);
  D.tick = setInterval(tick, 200);
}
function exit() { clearInterval(D.tick); D.tick = null; D.state = null; }

// ===================== 訊息 =====================
function message(m) {
  switch (m.t) {
    case 'state': return onState(m);
    case 'q': return onQuestion(m);
    case 'hint': D.hints.push(m); renderHints(); return;
    case 'result': D.result = m; renderFeedback(); lockInputs(); return;
    case 'wrong': D.typedLeft = m.left; $('mt-feedback').textContent = `❌ 不對，還可以再猜 ${m.left} 次`; $('mt-feedback').className = 'mt-feedback bad'; $('mt-input').value = ''; renderSuggest(); return;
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
  D.state = m;
  if (m.phase === 'final') return;
  A.show('mt');
  $('mt-round').textContent = `第 ${m.idx} / ${m.total} 題`;
  const p = me();
  $('mt-score').textContent = `${p ? p.score : 0} 分`;
  const ask = m.phase === 'ask';
  $('mt-result').classList.toggle('hidden', m.phase !== 'reveal');
  $('mt-qbox').classList.toggle('hidden', m.phase === 'reveal' && false);
  $('mt-wait').textContent = ask ? `${m.answered}/${m.need} 人已作答` : '';
  if (m.phase !== 'reveal') D.reveal = null;
  renderInputs();
  tick();
}

function onQuestion(m) {
  D.q = m; D.hints = (m.hints || []).slice(); D.result = null; D.typedLeft = 3;
  $('mt-text').textContent = m.text;
  $('mt-hopbadge').textContent = `🌀 ${m.hops} 跳亂翻`;
  $('mt-feedback').textContent = ''; $('mt-feedback').className = 'mt-feedback';
  $('mt-input').value = '';
  $('mt-input').placeholder = m.kind === 'person' ? '輸入人名（會即時搜尋）' : '輸入作品名（會即時搜尋）';
  buildChoices();
  renderHints();
  renderInputs();
  renderSuggest();
}

function renderHints() {
  const box = $('mt-hints');
  box.replaceChildren();
  const total = 3;
  D.hints.forEach((h) => box.append(el('span', 'mt-hint on', `💡 ${h.text}`)));
  for (let i = D.hints.length; i < total; i++) box.append(el('span', 'mt-hint', '💡 ？？？'));
}

function renderInputs() {
  const s = D.state; const q = D.q;
  const ask = !!s && s.phase === 'ask' && !!q;
  const can = ask && !isSpectator();
  $('mt-choice').classList.toggle('hidden', !(can && q.mode === 'choice'));
  $('mt-typing').classList.toggle('hidden', !(can && q.mode === 'typing'));
  $('mt-qbox').classList.toggle('hidden', !q);
  lockInputs();
}
function lockInputs() {
  const done = !!D.result && (D.result.ok || (D.q && D.q.mode === 'choice') || D.typedLeft <= 0);
  $('mt-choices').querySelectorAll('button').forEach((b) => { b.disabled = done || !!D.result; });
  $('mt-input').disabled = !!(D.result && (D.result.ok || D.typedLeft <= 0));
}

function buildChoices() {
  const box = $('mt-choices');
  box.replaceChildren();
  const q = D.q;
  if (!q || !q.choices) return;
  q.choices.forEach((label, i) => {
    const b = el('button', 'mt-opt', label);
    b.type = 'button';
    b.dataset.k = String(i);
    b.addEventListener('click', () => {
      if (D.result) return;
      A.send({ t: 'ans', choice: i });
      b.classList.add('picked');
    });
    box.append(b);
  });
}

function renderSuggest() {
  const box = $('mt-suggest');
  box.replaceChildren();
  const text = $('mt-input').value.trim().toLowerCase();
  if (!text) return;
  const kind = D.q && D.q.kind === 'person' ? 'person' : 'work';
  const hits = D.works.filter((w) => (w.kind || 'work') === kind).filter((w) => [w.name, ...(w.aliases || [])].some((x) => x.toLowerCase().includes(text))).slice(0, 8);
  hits.forEach((w) => {
    const b = el('button', 'mt-sug', w.name);
    b.type = 'button';
    b.addEventListener('click', () => { $('mt-input').value = w.name; submitText(); });
    box.append(b);
  });
}
function submitText() {
  const text = $('mt-input').value.trim();
  if (!text || D.result) return;
  A.send({ t: 'ans', text });
  $('mt-suggest').replaceChildren();
}

function renderFeedback() {
  const r = D.result; const f = $('mt-feedback');
  if (!r) return;
  if (r.ok) { f.textContent = `✅ 答對了！+${r.gain} 分${r.hints ? `（用了 ${r.hints} 個提示）` : ''}`; f.className = 'mt-feedback ok'; } else { f.textContent = '❌ 答錯了…等揭曉'; f.className = 'mt-feedback bad'; }
  document.querySelectorAll('#mt-choices .picked').forEach((b) => b.classList.add(r.ok ? 'ok' : 'bad'));
}

function tick() {
  const s = D.state; const t = $('mt-timer');
  if (!s) return;
  if (s.endsAt && s.phase === 'ask') {
    const left = Math.max(0, Math.ceil((A.toLocal(s.endsAt) - Date.now()) / 1000));
    t.textContent = String(left);
    t.classList.toggle('low', left <= 5);
  } else { t.textContent = '—'; t.classList.remove('low'); }
  if (s.phase === 'reveal' && D.reveal && D.reveal.nextAt && A.isHost()) {
    const r = Math.max(0, Math.ceil((A.toLocal(D.reveal.nextAt) - Date.now()) / 1000));
    $('mt-nextin').textContent = r > 0 ? `${r} 秒後自動下一題` : '';
  }
}

// ===================== 揭曉 =====================
function onReveal(m) {
  D.reveal = m;
  A.show('mt');
  for (const id of ['mt-choice', 'mt-typing']) $(id).classList.add('hidden');
  $('mt-result').classList.remove('hidden');
  $('mt-wait').textContent = '';
  $('mt-round').textContent = `第 ${m.idx} / ${m.total} 題`;
  const mine = m.results.find((r) => r.id === meId());
  $('mt-result-title').textContent = m.kind === 'person' ? `🗣️ 這是 ${m.work} 說的` : `🎬 出自《${m.work}》`;
  if (mine && mine.ok) { $('mt-feedback').textContent = `✅ 你答對了！+${mine.gain} 分`; $('mt-feedback').className = 'mt-feedback ok'; } else if (mine) { $('mt-feedback').textContent = mine.answered ? '❌ 你答錯了' : '⏰ 你沒作答'; $('mt-feedback').className = 'mt-feedback bad'; }
  const chain = $('mt-chain'); chain.replaceChildren();
  m.chain.forEach((c, i) => {
    const row = el('div', 'mt-step' + (i === 0 ? ' orig' : i === m.chain.length - 1 ? ' final' : ''));
    row.append(el('span', 'mt-lang', i === 0 ? '原句' : `第 ${i} 跳 → ${LANG[c.lang] || c.lang}`), el('span', 'mt-line', c.text));
    chain.append(row);
    if (i < m.chain.length - 1) chain.append(el('div', 'mt-arrow', '↓'));
  });
  const bits = [m.genre, m.year ? `${m.year} 年` : '', m.character ? `${m.kind === 'person' ? '身分' : '角色'}：${m.character}` : '', m.aliases.length ? `別名：${m.aliases.join('、')}` : ''].filter(Boolean);
  $('mt-meta').textContent = bits.join('　・　');
  const pl = $('mt-players'); pl.replaceChildren();
  m.results.forEach((r) => pl.append(el('span', 'cd-pchip' + (r.ok ? ' mt-ok' : ''), `${r.ok ? '✅' : r.answered ? '❌' : '⏰'} ${r.nick}${r.ok ? ` +${r.gain}` : ''}`)));
  const rank = $('mt-rank'); rank.replaceChildren();
  m.ranking.forEach((r) => {
    const row = el('div', 'mrow' + (r.id === meId() ? ' me' : ''));
    row.append(el('span', 'rk', String(r.rank)), el('span', 'nm', r.nick), el('span', 'pt', `${r.score}`), el('span', 'tt', ''));
    rank.append(row);
  });
  applyNext();
}

function applyNext() {
  const host = A.isHost();
  const last = D.reveal && D.reveal.last;
  $('mt-next').classList.toggle('hidden', !host);
  $('mt-next').textContent = last ? '查看最終排行榜' : '下一題';
  if (!host) $('mt-nextin').textContent = '等待房主…（也會自動換下一題）';
}

function onFinal(m) {
  D.final = m;
  clearInterval(D.tick); D.tick = null;
  $('mt-final-sub').textContent = `共 ${m.total} 題`;
  renderRanking({ podium: $('mt-podium'), table: $('mt-table') }, m.ranking, meId(), (r) => `答對 ${r.correct} 題`);
  A.show('mt-final');
  applyFinalButtons();
}
function applyFinalButtons() {
  const host = A.isHost();
  $('mt-final-lobby').classList.toggle('hidden', !host);
  $('mt-final-wait').textContent = host ? '' : '等待房主回到大廳…';
}

// ===================== 綁定一次性事件 =====================
function init(api) {
  A = api;
  build();
  $('mt-input').addEventListener('input', renderSuggest);
  $('mt-form').addEventListener('submit', (e) => { e.preventDefault(); submitText(); });
  $('mt-next').addEventListener('click', () => A.send({ t: 'next' }));
  $('mt-skip').addEventListener('click', () => A.send({ t: 'skip' }));
  $('mt-end').addEventListener('click', () => { if (confirm('結束遊戲並顯示最終排行榜？')) A.send({ t: 'end' }); });
  $('mt-lobby').addEventListener('click', () => { if (confirm('結束這場遊戲，回到房間大廳？')) A.toLobby(); });
  $('mt-quit').addEventListener('click', () => { if (confirm('離開房間？')) A.leave(); });
  $('mt-final-lobby').addEventListener('click', () => A.toLobby());
  $('mt-final-leave').addEventListener('click', () => A.leave());
}

export default {
  meta: { id: 'mistranslate', name: '亂翻台詞', icon: '🌀', desc: '經典台詞被翻來翻去變得怪怪的，猜猜它出自哪部作品！提示隨時間公開，答得越快分數越高。' },
  init,
  settings: {
    get el() { return $('set-mistranslate'); },
    fill: fillSettings,
    read: readSettings,
    startHint: () => null,
  },
  enter, exit, message, onHub,
};
