// 假畫家用戶端：輪流畫一條連續線 → 討論 → 投票指認 → 假畫家猜題 → 揭曉（含逐筆回放）。房間／連線由 js/hub/client.js 處理。
import { $, el, renderRanking } from '../../hub/view.js';
import { pickRow } from '../../hub/vote.js';
import { Board, FreeInput, replay } from '../common/draw.js';

let A = null;
let board = null;
let input = null;
let vote = null;
let anim = [];

const D = { state: null, idx: 0, role: null, reveal: null, final: null, tick: null, penUsed: false, turnKey: '', myVote: null, ready: false };

const SETTINGS_HTML = `
  <h2>假畫家規則 <span id="fa-lockhint" class="note"></span></h2>
  <div class="grid">
    <label>題庫分類<select id="fa-cat"></select></label>
    <label>題目難度<select id="fa-diff"><option value="easy">簡單</option><option value="all">簡單＋中等</option><option value="hard">中等＋困難</option><option value="any">全部</option></select></label>
    <label>回合數<select id="fa-rounds"><option value="0">每人當一次假畫家</option>${[1, 2, 3, 4, 5, 6, 8].map((n) => `<option value="${n}">${n} 回合</option>`).join('')}</select></label>
    <label>每筆時間<select id="fa-draw">${[10, 15, 20, 30].map((n) => `<option value="${n}">${n} 秒</option>`).join('')}</select></label>
    <label>畫幾圈<select id="fa-laps"><option value="1">1 圈</option><option value="2">2 圈</option><option value="3">3 圈</option></select></label>
    <label>討論時間<select id="fa-discuss">${[30, 60, 90, 120, 180].map((n) => `<option value="${n}">${n} 秒</option>`).join('')}</select></label>
  </div>
  <p class="note cd-how">玩法：每回合有一位「假畫家」只知道類別、不知道題目。大家輪流在同一張畫布上各畫一條連續線（每筆限時，共畫兩圈，作畫時不講話），再自由討論、同時投票指認。假畫家被過半數指認後還有一次猜題機會，猜中反敗為勝。至少 4 人。</p>`;

const SCREENS_HTML = `
<main id="screen-fa" class="screen cd fa">
  <header class="cd-top"><span id="fa-round" class="cd-chip">第 1 / 1 回合</span><span id="fa-timer" class="cd-timer">--</span><span id="fa-score" class="cd-chip">0 分</span></header>
  <p id="fa-roles" class="cd-roles"></p>
  <div id="fa-wordbar" class="cd-wordbar"></div>
  <div id="fa-stage" class="cd-stage">
    <canvas id="fa-canvas"></canvas>
    <div id="fa-over" class="fa-over"></div>
    <div id="fa-intro" class="cd-intro hidden"></div>
  </div>
  <p id="fa-turnline" class="fa-turnline"></p>
  <section id="fa-discuss" class="cd-panel hidden">
    <p class="tip">💬 自由討論！互相質疑，找出誰在亂畫。</p>
    <button id="fa-ready" class="big primary" type="button">我討論完了，進入投票</button>
    <button id="fa-skipdiscuss" class="ghost host-only" type="button">⏭ 房主：直接進入投票</button>
    <p id="fa-readyn" class="tip"></p>
  </section>
  <section id="fa-votebox" class="cd-panel hidden">
    <h3>🗳 你覺得誰是假畫家？（同時投票，過半才算抓到）</h3>
    <div id="fa-votelist"></div>
    <p id="fa-votewait" class="tip"></p>
  </section>
  <section id="fa-guessbox" class="cd-panel hidden">
    <h3 id="fa-guesstitle">🕵️ 你被抓到了！猜猜題目是什麼，猜中就翻盤</h3>
    <form id="fa-gform" class="cd-gform" autocomplete="off">
      <input id="fa-ginput" maxlength="30" placeholder="題目是…" enterkeyhint="send">
      <button class="primary" type="submit">送出</button>
    </form>
  </section>
  <section id="fa-result" class="cd-panel hidden">
    <h2 id="fa-result-title">本回合結果</h2>
    <div id="fa-result-gain" class="cd-gain"></div>
    <div id="fa-result-votes" class="fa-votes"></div>
    <div class="row"><button id="fa-replay" class="ghost" type="button">🔁 回放每一筆</button></div>
    <p id="fa-replay-note" class="tip"></p>
    <h3>目前排行</h3>
    <div id="fa-rank" class="rank-table"></div>
    <button id="fa-next" class="big primary hidden" type="button">下一回合</button>
    <p id="fa-nextin" class="tip"></p>
  </section>
  <div id="fa-roster" class="cd-roster"></div>
  <div class="row cd-host">
    <button id="fa-skip" class="ghost host-only" type="button">⤼ 略過這回合</button>
    <button id="fa-end" class="ghost host-only" type="button">■ 結束遊戲</button>
    <button id="fa-lobby" class="ghost host-only" type="button">⌂ 回大廳</button>
    <button id="fa-quit" class="ghost" type="button">離開</button>
  </div>
</main>

<main id="screen-fa-final" class="screen cd">
  <h1>🏆 最終排行榜</h1>
  <p id="fa-final-sub" class="sub"></p>
  <div id="fa-podium" class="podium"></div>
  <div id="fa-table" class="rank-table"></div>
  <div class="row">
    <button id="fa-final-lobby" class="big primary" type="button">回房間大廳</button>
    <button id="fa-final-leave" class="ghost" type="button">離開房間</button>
  </div>
  <p id="fa-final-wait" class="tip"></p>
</main>`;

const meId = () => A.me().id;
const myColor = () => { const p = D.state && D.state.players.find((x) => x.id === meId()); return p && p.color ? p.color : '#111111'; };
const isDrawer = () => !!D.state && D.state.phase === 'draw' && D.state.drawer === meId() && !D.penUsed;
const nickOf = (id) => { const p = D.state && D.state.players.find((x) => x.id === id); return p ? p.nick : '？'; };

function build() {
  const sec = el('section', 'card gset hidden');
  sec.id = 'set-fakeartist';
  sec.innerHTML = SETTINGS_HTML;
  $('l-settings').append(sec);
  document.body.insertAdjacentHTML('beforeend', SCREENS_HTML);
  board = new Board($('fa-canvas'));
  input = new FreeInput($('fa-over'), {
    canDraw: isDrawer,
    color: myColor,
    width: () => 8,
    board,
    send: (ops) => A.send({ t: 'ops', ops }),
    onEnd: () => { if (D.state && D.state.phase === 'draw' && D.state.drawer === meId()) { D.penUsed = true; A.send({ t: 'up' }); } },
  });
}

// ===================== 設定面板 =====================
function fillSettings(s, ctx) {
  const sel = $('fa-cat');
  const cats = ctx.info.categories || [];
  const sig = JSON.stringify(cats.map((c) => c.name));
  if (sel.dataset.built !== sig) {
    sel.replaceChildren(new Option('🐾 動物與物品（簡單）', '__concrete__'), new Option('🎲 全部混合', '__all__'), ...cats.map((c) => new Option(c.name, c.name)));
    sel.dataset.built = sig;
  }
  sel.value = s.category;
  $('fa-diff').value = s.difficulty;
  $('fa-rounds').value = String(s.rounds);
  $('fa-draw').value = String(s.drawSec);
  $('fa-laps').value = String(s.laps);
  $('fa-discuss').value = String(s.discussSec);
  for (const id of ['fa-cat', 'fa-diff', 'fa-rounds', 'fa-draw', 'fa-laps', 'fa-discuss']) $(id).disabled = !ctx.host;
}
const readSettings = () => ({ category: $('fa-cat').value, difficulty: $('fa-diff').value, rounds: Number($('fa-rounds').value), drawSec: Number($('fa-draw').value), laps: Number($('fa-laps').value), discussSec: Number($('fa-discuss').value) });

// ===================== 進入／離開 =====================
function resetRound(idx) {
  D.idx = idx; D.role = null; D.reveal = null; D.penUsed = false; D.turnKey = ''; D.myVote = null; D.ready = false;
  stopAnim();
  if (input) input.reset();
}
function enter() {
  Object.assign(D, { state: null, final: null });
  resetRound(0);
  board.clear();
  clearInterval(D.tick);
  D.tick = setInterval(tick, 200);
}
function exit() { clearInterval(D.tick); D.tick = null; D.state = null; stopAnim(); }

// ===================== 訊息 =====================
function message(m) {
  switch (m.t) {
    case 'state': return onState(m);
    case 'canvas': if (m.idx !== D.idx) resetRound(m.idx); stopAnim(); board.clear(); board.drawOps(m.ops || []); return;
    case 'role': if (m.idx !== D.idx) resetRound(m.idx); D.role = m; renderBars(); return;
    case 'ops': if (m.u !== meId()) board.drawOps(m.ops); return;
    case 'myvote': D.myVote = m.target; if (vote) vote.set(m.target); return;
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
  if (D.state && m.idx !== D.state.idx) { /* 新回合由 canvas 訊息重設 */ }
  D.state = m;
  if (m.phase === 'final') return;
  A.show('fa');
  const key = `${m.idx}:${m.ti}`;
  if (key !== D.turnKey) { D.turnKey = key; D.penUsed = false; }
  if (m.phase !== 'reveal') D.reveal = null;
  $('fa-round').textContent = `第 ${m.idx} / ${m.total} 回合`;
  const me = m.players.find((p) => p.id === meId());
  $('fa-score').textContent = `${me ? me.score : 0} 分`;
  $('fa-discuss').classList.toggle('hidden', m.phase !== 'discuss' || !!(me && me.spectator));
  $('fa-votebox').classList.toggle('hidden', m.phase !== 'vote' || !!(me && me.spectator));
  $('fa-guessbox').classList.toggle('hidden', !(m.phase === 'guess' && D.role && D.role.faker));
  $('fa-result').classList.toggle('hidden', m.phase !== 'reveal');
  $('fa-ready').disabled = D.ready;
  $('fa-readyn').textContent = `${m.ready} 人已準備好（全員準備好會提早投票）`;
  renderBars();
  renderRoster();
  renderVote();
  tick();
}

function renderBars() {
  const s = D.state; const bar = $('fa-wordbar');
  if (!s || s.phase === 'final') return;
  const r = D.role;
  const inGame = s.phase !== 'reveal';
  bar.classList.toggle('hidden', !inGame);
  if (inGame) {
    bar.classList.toggle('drawer', !!(r && !r.faker));
    if (!r) bar.textContent = `類別：${s.cat || '…'}`;
    else if (r.faker) bar.textContent = `🕵️ 你是假畫家！類別：${r.cat}（偷偷看別人畫，別被抓到）`;
    else bar.textContent = `🎯 類別：${r.cat}　題目：${r.word}（別畫得太明顯！）`;
  }
  const intro = $('fa-intro');
  if (s.phase === 'intro') {
    intro.classList.remove('hidden'); intro.replaceChildren();
    intro.append(el('div', 'cd-intro-title', r ? (r.faker ? '🕵️ 你是假畫家！' : '🎨 你是真畫家') : '準備中…'),
      el('div', 'cd-intro-tip', r ? (r.faker ? `只知道類別：${r.cat}` : `題目：${r.word}`) : ''),
      el('div', 'cd-intro-desc', r && r.faker ? '假裝你知道題目，畫一條線混進去！' : '畫出題目的一部分，但別讓假畫家看出來。'));
  } else intro.classList.add('hidden');
  const line = $('fa-turnline');
  if (s.phase === 'draw') {
    const mine = s.drawer === meId();
    line.textContent = mine ? (D.penUsed ? '✅ 你這筆畫完了' : '✏️ 輪到你了！畫一條連續線（放開手就結束）') : `✏️ 輪到 ${nickOf(s.drawer)} 畫（第 ${s.ti + 1} / ${s.turns.length} 筆）`;
    $('fa-over').classList.toggle('mine', mine && !D.penUsed);
  } else {
    line.textContent = s.phase === 'discuss' ? '💬 討論時間' : s.phase === 'vote' ? '🗳 投票中' : s.phase === 'guess' ? '🕵️ 假畫家被抓到了，正在猜題…' : '';
    $('fa-over').classList.remove('mine');
  }
}

function renderRoster() {
  const s = D.state; const box = $('fa-roster');
  box.replaceChildren();
  for (const p of s.players) {
    if (p.spectator) continue;
    const chip = el('span', 'cd-pchip' + (p.id === meId() ? ' me' : '') + (p.connected ? '' : ' off') + (s.drawer === p.id ? ' fa-cur' : ''));
    const dot = el('i', 'fa-dot'); dot.style.background = p.color || '#888';
    chip.append(dot, p.nick);
    box.append(chip);
  }
}

function renderVote() {
  const s = D.state;
  if (!s || s.phase !== 'vote') return;
  const me = s.players.find((p) => p.id === meId());
  if (me && me.spectator) return;
  const items = s.players.filter((p) => !p.spectator).map((p) => ({ id: p.id, label: p.nick, disabled: p.id === meId(), sub: p.id === meId() ? '（你自己）' : '' }));
  const sig = JSON.stringify(items.map((i) => i.id));
  const box = $('fa-votelist');
  if (box.dataset.sig !== sig) {
    box.replaceChildren();
    vote = pickRow(items, (id) => { D.myVote = id; A.send({ t: 'vote', target: id }); vote.lock(true); }, { cls: 'fa-vote' });
    box.append(vote.root);
    box.dataset.sig = sig;
  }
  if (vote) { vote.set(D.myVote); vote.lock(!!D.myVote); }
  $('fa-votewait').textContent = D.myVote ? `已投票，等待其他人…（${s.voted}/${s.voters}）` : `${s.voted}/${s.voters} 人已投票`;
}

function tick() {
  const s = D.state;
  if (!s) return;
  const t = $('fa-timer');
  if (s.endsAt && ['draw', 'discuss', 'vote', 'guess'].includes(s.phase)) {
    const left = Math.max(0, Math.ceil((A.toLocal(s.endsAt) - Date.now()) / 1000));
    t.textContent = String(left);
    t.classList.toggle('low', left <= 5);
  } else {
    t.textContent = s.phase === 'intro' ? '準備' : '—';
    t.classList.remove('low');
  }
  if (s.phase === 'reveal' && D.reveal && D.reveal.nextAt && A.isHost()) {
    const r = Math.max(0, Math.ceil((A.toLocal(D.reveal.nextAt) - Date.now()) / 1000));
    $('fa-nextin').textContent = r > 0 ? `${r} 秒後自動下一回合` : '';
  }
}

// ===================== 揭曉 / 回放 =====================
function stopAnim() { anim.forEach(clearTimeout); anim = []; }

function playback(m) {
  stopAnim();
  board.clear();
  const groups = [];
  for (const op of m.ops || []) {
    const g = groups[groups.length - 1];
    if (g && g.n === op.n) g.ops.push(op); else groups.push({ n: op.n, u: op.u, ops: [op] });
  }
  $('fa-replay-note').textContent = '';
  groups.forEach((g, i) => {
    anim.push(setTimeout(() => {
      board.drawOps(g.ops);
      $('fa-replay-note').textContent = `第 ${i + 1} 筆：${nickOf(g.u)}`;
      if (i === groups.length - 1) anim.push(setTimeout(() => { $('fa-replay-note').textContent = '回放完畢'; }, 900));
    }, i * 800));
  });
}

function onReveal(m) {
  D.reveal = m;
  A.show('fa');
  $('fa-result').classList.remove('hidden');
  for (const id of ['fa-discuss', 'fa-votebox', 'fa-guessbox']) $(id).classList.add('hidden');
  $('fa-wordbar').classList.remove('hidden');
  $('fa-wordbar').classList.remove('drawer');
  $('fa-wordbar').textContent = `題目：${m.word}（類別：${m.cat}）　🕵️ 假畫家：${m.faker.nick}`;
  $('fa-round').textContent = `第 ${m.idx} / ${m.total} 回合`;
  const title = m.abandoned ? '回合中斷了（沒有人得分）'
    : !m.caught ? (m.accused ? `🕵️ 大家冤枉了 ${m.accused.nick}！假畫家 ${m.faker.nick} 逃過一劫` : `🕵️ 沒人被過半數指認，假畫家 ${m.faker.nick} 獲勝`)
      : m.guessed ? `😈 抓到了，但假畫家猜中「${m.guess}」，反敗為勝！` : `🎉 抓到假畫家 ${m.faker.nick}！${m.guess ? `他猜「${m.guess}」，錯了` : '他沒猜出來'}`;
  $('fa-result-title').textContent = title;
  const mine = m.gain[meId()];
  $('fa-result-gain').textContent = m.abandoned ? '' : mine ? `你這回合 +${mine} 分` : '你這回合沒有得分';
  const vb = $('fa-result-votes'); vb.replaceChildren();
  (m.tally || []).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).forEach((x) => vb.append(el('span', 'cd-pchip', `${x.nick} ×${x.n}`)));
  const rank = $('fa-rank'); rank.replaceChildren();
  m.ranking.forEach((r) => {
    const row = el('div', 'mrow' + (r.id === meId() ? ' me' : ''));
    row.append(el('span', 'rk', String(r.rank)), el('span', 'nm', r.nick), el('span', 'pt', `${r.score}`), el('span', 'tt', ''));
    rank.append(row);
  });
  board.clear(); replay(board, m.ops);
  $('fa-replay-note').textContent = '';
  applyNext();
}

function applyNext() {
  const host = A.isHost();
  const last = D.reveal && D.reveal.last;
  $('fa-next').classList.toggle('hidden', !host);
  $('fa-next').textContent = last ? '查看最終排行榜' : '下一回合';
  if (!host) $('fa-nextin').textContent = '等待房主…（也會自動換下一回合）';
}

function onFinal(m) {
  D.final = m;
  clearInterval(D.tick); D.tick = null;
  $('fa-final-sub').textContent = `共 ${m.total} 回合`;
  renderRanking({ podium: $('fa-podium'), table: $('fa-table') }, m.ranking, meId(), (r) => `抓到 ${r.caught} 次・騙過 ${r.fooled} 次`);
  A.show('fa-final');
  applyFinalButtons();
}
function applyFinalButtons() {
  const host = A.isHost();
  $('fa-final-lobby').classList.toggle('hidden', !host);
  $('fa-final-wait').textContent = host ? '' : '等待房主回到大廳…';
}

// ===================== 綁定一次性事件 =====================
function init(api) {
  A = api;
  build();
  $('fa-ready').addEventListener('click', () => { D.ready = true; $('fa-ready').disabled = true; A.send({ t: 'ready' }); });
  $('fa-gform').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('fa-ginput').value.trim();
    if (!text) return;
    A.send({ t: 'guess', text });
    $('fa-ginput').value = '';
    $('fa-guessbox').classList.add('hidden');
  });
  $('fa-replay').addEventListener('click', () => { if (D.reveal) playback(D.reveal); });
  $('fa-skipdiscuss').addEventListener('click', () => A.send({ t: 'skipdiscuss' }));
  $('fa-next').addEventListener('click', () => A.send({ t: 'next' }));
  $('fa-skip').addEventListener('click', () => { if (confirm('略過這一回合（不計分）？')) A.send({ t: 'skip' }); });
  $('fa-end').addEventListener('click', () => { if (confirm('結束遊戲並顯示最終排行榜？')) A.send({ t: 'end' }); });
  $('fa-lobby').addEventListener('click', () => { if (confirm('結束這場遊戲，回到房間大廳？')) A.toLobby(); });
  $('fa-quit').addEventListener('click', () => { if (confirm('離開房間？')) A.leave(); });
  $('fa-final-lobby').addEventListener('click', () => A.toLobby());
  $('fa-final-leave').addEventListener('click', () => A.leave());
}

export default {
  meta: { id: 'fakeartist', name: '假畫家', icon: '🕵️', desc: '大家輪流畫一條線合力畫出題目，但有一位假畫家根本不知道題目！討論、投票抓出他。' },
  init,
  settings: {
    get el() { return $('set-fakeartist'); },
    fill: fillSettings,
    read: readSettings,
    startHint: () => null,
  },
  enter, exit, message, onHub,
};
