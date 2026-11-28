// 盲畫指揮用戶端：指揮者看目標圖並用嘴巴指揮、畫家看不到自己的筆跡、其他人看即時畫布 → 並排揭曉（星等／投票／排名／猜題）。
// 四種模式（duo 一指一畫／race 一指多畫比賽／guess 打字猜圖／all 全員指揮一人）見 server/games/blindpaint.mjs。房間／連線由 js/hub/client.js 處理。
import { $, el, renderRanking } from '../../hub/view.js';
import { starRow, pickRow } from '../../hub/vote.js';
import { Board, FreeInput, replay, toolbar, thumb } from '../common/draw.js';
import { W, H } from '../common/strokes.js';

let A = null;
let board = null;
let input = null;
let stars = null;

const D = {
  state: null, idx: 0, target: null, peekUntil: 0, show: null, result: null, final: null, tick: null, tool: { ci: 0, w: 16 },
  myRate: 0, reported: false, ops: new Map(), boards: new Map(), gridKey: '', myKey: null, myVote: null, voteRow: null, rankSel: [], rankSent: false, glog: [],
};

const MODE_INFO = {
  duo: '一人指揮、下一位玩家畫，其他人只能看；揭曉後全員打 1～5 星，平均星數 = 指揮者與畫家各自的分數。',
  race: '一人指揮，其餘所有人各畫各的（都看不到自己的線）；揭曉後匿名並排，依「評分方式」決定名次。指揮者得所有畫家的平均分。',
  guess: '一人指揮、一人畫，其他人看畫布並打字猜這是什麼：越早猜對分數越高（1～3 分），指揮者與畫家得全體猜題者的平均分。',
  all: '全部的人一起用嘴巴指揮一位畫家（輪流當畫家）；揭曉後所有指揮者打 1～5 星，平均星數大家都得。',
};

const SETTINGS_HTML = `
  <h2>盲畫指揮規則 <span id="bps-lockhint" class="note"></span></h2>
  <div class="grid">
    <label>模式<select id="bps-mode">
      <option value="duo">① 一人指揮・一人畫・其他人看</option>
      <option value="race">② 一人指揮・其他人全部都畫（比賽）</option>
      <option value="guess">③ 一人指揮・一人畫・其他人打字猜</option>
      <option value="all">④ 全部人指揮・一人畫</option>
    </select></label>
    <label id="bps-judge-l">評分方式（模式②）<select id="bps-judge"><option value="vote">畫家互相投票「最像的一張」</option><option value="conductor">指揮者幫畫作排名</option></select></label>
    <label>指揮者看圖<select id="bps-target"><option value="peek">限時偷看（可再看一次）</option><option value="always">一直看得到，不隱藏</option></select></label>
    <label>旁觀者看得到題目圖片<select id="bps-spec"><option value="no">不能（揭曉才看到）</option><option value="yes">可以</option></select></label>
    <label>輪幾輪（每輪每人當一次主角）<select id="bps-rounds"><option value="1">1 輪</option><option value="2">2 輪</option><option value="3">3 輪</option></select></label>
    <label>圖片難度<select id="bps-level"><option value="icons">簡單卡通（海綿寶寶、喜德…）</option><option value="easy">簡化剪影（動漫角色）</option><option value="normal">普通（角色圖）</option><option value="hard">困難（作品海報）</option><option value="mixed">全部混合</option></select></label>
    <label>畫家看自己的線<select id="bps-sight"><option value="blind">困難：看不到自己畫的線</option><option value="see">簡單模式：看得到自己畫的線</option></select></label>
    <label id="bps-cursor-l">畫家游標（看不到線時）<select id="bps-cursor"><option value="show">簡單：看得到游標</option><option value="hide">困難：連游標也看不到</option></select></label>
    <label>作畫時間<select id="bps-paint">${[60, 90, 120, 150].map((n) => `<option value="${n}">${n} 秒</option>`).join('')}</select></label>
    <label>指揮者先看圖<select id="bps-peek">${[5, 10, 15, 20].map((n) => `<option value="${n}">${n} 秒</option>`).join('')}</select></label>
  </div>
  <p id="bps-modeinfo" class="note"></p>
  <p id="bps-imginfo" class="note"></p>
  <p class="note cd-how">玩法：指揮者看得到目標圖；畫家看得到畫布，但<b>看不到自己畫出的線</b>。指揮者只能用語音說形狀、方向、位置，<b>不能說出圖案名稱</b>（說了其他人可以按檢舉，過半數檢舉指揮者扣 1 分）。需要大家開語音或面對面玩。至少 3 人。「旁觀者」指不參與這一回合出力的人（旁觀身分，模式①的觀眾）；打開後他們能一直看到題目圖。</p>`;

const SCREENS_HTML = `
<main id="screen-bp" class="screen cd bp">
  <header class="cd-top"><span id="bp-round" class="cd-chip">第 1 / 1 回合</span><span id="bp-timer" class="cd-timer">--</span><span id="bp-score" class="cd-chip">0 分</span></header>
  <p id="bp-roles" class="cd-roles"></p>
  <div id="bp-banner" class="cd-wordbar"></div>
  <div class="bp-wrap">
    <div id="bp-grid" class="bp-grid hidden"></div>
    <div id="bp-stage" class="cd-stage">
      <canvas id="bp-canvas"></canvas>
      <div id="bp-over" class="fa-over"><i id="bp-cur" class="bp-cur hidden"></i></div>
      <div id="bp-blind" class="bp-blind hidden">🙈 你看不到自己畫的線，聽指揮者的指令！</div>
      <div id="bp-intro" class="cd-intro hidden"></div>
    </div>
    <div id="bp-ref" class="bp-ref hidden"><img id="bp-refimg" alt="原圖"><span>原圖</span></div>
  </div>
  <section id="bp-target" class="cd-panel hidden">
    <div class="bp-targetbox"><img id="bp-targetimg" alt="目標圖"></div>
    <div class="row"><button id="bp-peek" class="ghost" type="button">🙈 先藏起來</button><button id="bp-finish" class="primary" type="button">✅ 畫好了，結束</button></div>
    <p id="bp-targettip" class="tip">🎙 只能說形狀、方向、位置；不能說出圖案名稱（例如「這是一隻貓」）！</p>
  </section>
  <section id="bp-tools" class="cd-panel hidden"><div id="bp-toolbar"></div><div class="row"><button id="bp-finish2" class="ghost" type="button">✅ 我畫完了</button></div></section>
  <section id="bp-guess" class="cd-panel hidden">
    <div id="bp-glog" class="bp-glog"></div>
    <form id="bp-gform" class="row"><input id="bp-ginput" maxlength="40" autocomplete="off" placeholder="猜猜這是什麼…"><button class="primary" type="submit">猜</button></form>
    <p id="bp-gdone" class="tip hidden">✅ 你猜對了！等其他人…</p>
  </section>
  <section id="bp-audience" class="cd-panel hidden">
    <button id="bp-report" class="ghost" type="button">🚩 檢舉：指揮者說出了圖案名稱</button>
    <p id="bp-reportn" class="tip"></p>
  </section>
  <section id="bp-ratebox" class="cd-panel hidden">
    <h3 id="bp-ratetitle">⭐ 這幅畫跟原圖像不像？</h3>
    <div id="bp-stars" class="row"></div>
    <div id="bp-vote"></div>
    <div id="bp-rankui"></div>
    <p id="bp-ratewait" class="tip"></p>
  </section>
  <section id="bp-result" class="cd-panel hidden">
    <h2 id="bp-result-title">本回合結果</h2>
    <div id="bp-result-gain" class="cd-gain"></div>
    <p id="bp-result-note" class="note"></p>
    <h3>目前排行</h3>
    <div id="bp-rank" class="rank-table"></div>
    <button id="bp-next" class="big primary hidden" type="button">下一回合</button>
    <p id="bp-nextin" class="tip"></p>
  </section>
  <div id="bp-roster" class="cd-roster"></div>
  <div class="row cd-host">
    <button id="bp-skip" class="ghost host-only" type="button">⤼ 略過這回合</button>
    <button id="bp-end" class="ghost host-only" type="button">■ 結束遊戲</button>
    <button id="bp-lobby" class="ghost host-only" type="button">⌂ 回大廳</button>
    <button id="bp-quit" class="ghost" type="button">離開</button>
  </div>
</main>

<main id="screen-bp-final" class="screen cd">
  <h1>🏆 最終排行榜</h1>
  <p id="bp-final-sub" class="sub"></p>
  <div id="bp-podium" class="podium"></div>
  <div id="bp-table" class="rank-table"></div>
  <div class="row">
    <button id="bp-final-lobby" class="big primary" type="button">回房間大廳</button>
    <button id="bp-final-leave" class="ghost" type="button">離開房間</button>
  </div>
  <p id="bp-final-wait" class="tip"></p>
</main>`;

const meId = () => A.me().id;
/** c 指揮者｜p 畫家｜a 其他人（觀眾／猜題者）｜none 沒有回合 */
const roleOf = (s) => (!s || !s.conductors || !s.conductors.length ? 'none' : s.conductors.includes(meId()) ? 'c' : s.painters.includes(meId()) ? 'p' : 'a');
const nickOf = (id) => { const p = D.state && D.state.players.find((x) => x.id === id); return p ? p.nick : '？'; };
const namesOf = (ids) => (ids.length > 2 ? `全體 ${ids.length} 人` : ids.map(nickOf).join('、'));
const canDraw = () => !!D.state && D.state.phase === 'paint' && roleOf(D.state) === 'p';
const fmt = (n) => (n == null ? '—' : String(Math.round(n * 100) / 100));
const isSpectator = (s) => { const me = s.players.find((p) => p.id === meId()); return !!(me && me.spectator); };

function build() {
  const sec = el('section', 'card gset hidden');
  sec.id = 'set-blindpaint';
  sec.innerHTML = SETTINGS_HTML;
  $('l-settings').append(sec);
  document.body.insertAdjacentHTML('beforeend', SCREENS_HTML);
  board = new Board($('bp-canvas'));
  input = new FreeInput($('bp-over'), {
    canDraw,
    ci: () => D.tool.ci,
    width: () => D.tool.w,
    get board() { return seeSelf() ? board : null; }, // 預設畫家看不到自己的筆跡；簡單模式（sight=see）本機即時繪製
    send: (ops) => A.send({ t: 'ops', ops }),
    onMove: (p) => moveCursor(p),
  });
  stars = starRow((n) => { D.myRate = n; A.send({ t: 'rate', stars: n }); stars.lock(true); });
  $('bp-stars').append(stars.root);
  drawToolbar();
  $('bps-mode').addEventListener('change', syncSettingsView);
  $('bps-sight').addEventListener('change', syncSettingsView);
}
/** 簡單模式：畫家看得到自己畫的線 */
const seeSelf = () => !!D.state && !!D.state.see;
const drawToolbar = () => toolbar($('bp-toolbar'), D.tool, { clear: () => { if (canDraw()) { if (seeSelf()) board.clear(); A.send({ t: 'ops', ops: [{ k: 'clear' }] }); } } });

/** 畫家的游標標記（游標設定＝顯示，且不是簡單模式——簡單模式看得到線，用系統游標即可） */
function moveCursor(p) {
  const c = $('bp-cur');
  const show = !!D.state && D.state.cursor === 'show' && !seeSelf() && roleOf(D.state) === 'p' && D.state.phase === 'paint';
  c.classList.toggle('hidden', !show);
  if (!show) return;
  c.style.left = `${(p[0] / W) * 100}%`;
  c.style.top = `${(p[1] / H) * 100}%`;
}

// ===================== 設定面板 =====================
const SET_IDS = ['bps-mode', 'bps-judge', 'bps-target', 'bps-spec', 'bps-rounds', 'bps-level', 'bps-sight', 'bps-cursor', 'bps-paint', 'bps-peek'];
function syncSettingsView() {
  const mode = $('bps-mode').value;
  $('bps-cursor-l').classList.toggle('hidden', $('bps-sight').value === 'see');
  $('bps-judge-l').classList.toggle('hidden', mode !== 'race');
  $('bps-modeinfo').textContent = MODE_INFO[mode] || '';
}
function fillSettings(s, ctx) {
  $('bps-mode').value = s.mode;
  $('bps-judge').value = s.judge;
  $('bps-target').value = s.targetShow;
  $('bps-spec').value = s.specSee;
  $('bps-rounds').value = String(s.rounds);
  $('bps-level').value = s.level;
  $('bps-cursor').value = s.cursor;
  $('bps-sight').value = s.sight || 'blind';
  $('bps-paint').value = String(s.paintSec);
  $('bps-peek').value = String(s.peekSec);
  for (const id of SET_IDS) $(id).disabled = !ctx.host;
  syncSettingsView();
  const im = (ctx.info && ctx.info.images) || { total: 0 };
  $('bps-imginfo').textContent = im.total ? `圖庫共 ${im.total} 張（簡單卡通 ${im.icons}／簡化 ${im.easy}／普通 ${im.normal}／困難 ${im.hard}）` : '⚠ 圖庫是空的：請在伺服器執行 node scripts/fetch-images.mjs';
}
const readSettings = () => ({
  mode: $('bps-mode').value, judge: $('bps-judge').value, targetShow: $('bps-target').value, specSee: $('bps-spec').value,
  rounds: Number($('bps-rounds').value), level: $('bps-level').value, cursor: $('bps-cursor').value, sight: $('bps-sight').value, paintSec: Number($('bps-paint').value), peekSec: Number($('bps-peek').value),
});

// ===================== 進入／離開 =====================
function resetTurn(idx) {
  D.idx = idx; D.target = null; D.show = null; D.result = null; D.myRate = 0; D.reported = false; D.peekUntil = 0;
  D.ops = new Map(); D.boards = new Map(); D.gridKey = ''; D.myKey = null; D.myVote = null; D.voteRow = null; D.rankSel = []; D.rankSent = false; D.glog = [];
  $('bp-vote').dataset.k = '';
  if (stars) { stars.set(0); stars.lock(false); }
  if (input) input.reset();
}
function enter() {
  Object.assign(D, { state: null, final: null });
  resetTurn(0);
  board.clear();
  clearInterval(D.tick);
  D.tick = setInterval(tick, 200);
}
function exit() { clearInterval(D.tick); D.tick = null; D.state = null; }

// ===================== 訊息 =====================
/** 這位畫家的畫要畫在哪塊畫布：race 有各自的格子；其他模式只有一塊主畫布 */
const boardFor = (pid) => D.boards.get(pid) || (D.state && D.state.mode === 'race' && pid !== meId() ? null : board);

function message(m) {
  switch (m.t) {
    case 'state': return onState(m);
    case 'canvas': {
      if (m.idx !== D.idx) resetTurn(m.idx);
      if (m.pid == null) { D.ops = new Map(); board.clear(); for (const b of D.boards.values()) b.clear(); return; }
      D.ops.set(m.pid, (m.ops || []).slice());
      const b = boardFor(m.pid);
      if (b) { b.clear(); replay(b, m.ops); }
      return;
    }
    case 'target': if (m.idx !== D.idx) resetTurn(m.idx); D.target = m; D.peekUntil = Date.now() + (m.peekMs || 10000); renderTarget(); return;
    case 'ops': {
      const list = D.ops.get(m.pid) || []; list.push(...m.ops); D.ops.set(m.pid, list);
      const b = boardFor(m.pid);
      if (b) replay(b, m.ops);
      return;
    }
    case 'showoff': D.show = m; if (D.state) renderShow(); return;
    case 'mykey': D.myKey = m.key; if (D.state) { renderVote(); renderShow(); } return;
    case 'myrate': D.myRate = m.stars; if (stars) { stars.set(m.stars); stars.lock(true); } return;
    case 'myvote': D.myVote = m.key; if (D.voteRow) { D.voteRow.set(m.key); D.voteRow.lock(true); } return;
    case 'guesslog': D.glog.push(m); if (D.glog.length > 30) D.glog.shift(); renderGuess(); return;
    case 'result': return onResult(m);
    case 'final': return onFinal(m);
    case 'skipped': A.toast(m.reason, true); return;
    default: return;
  }
}
function onHub() {
  if (D.result) applyNext();
  if (D.final) applyFinalButtons();
}

function onState(m) {
  const prev = D.state;
  D.state = m;
  if (m.phase === 'final') return;
  A.show('bp');
  if (m.idx !== D.idx && m.idx) resetTurn(m.idx);
  if (prev && prev.phase === 'paint' && m.phase !== 'paint') input.cancel();
  const role = roleOf(m);
  const spectator = isSpectator(m);
  $('bp-round').textContent = `第 ${m.idx} / ${m.total} 回合`;
  const me = m.players.find((p) => p.id === meId());
  $('bp-score').textContent = `${fmt(me ? me.score : 0)} 分`;
  $('bp-roles').replaceChildren();
  if (m.conductors.length) $('bp-roles').append('🎙 指揮者：', el('b', null, namesOf(m.conductors)), '　🖌 畫家：', el('b', null, namesOf(m.painters)));
  const paintingPhase = m.phase === 'intro' || m.phase === 'paint';
  $('bp-tools').classList.toggle('hidden', !(role === 'p' && paintingPhase));
  $('bp-finish2').classList.toggle('hidden', m.mode === 'race'); // race：一位畫家不能替大家結束
  $('bp-blind').classList.toggle('hidden', !(role === 'p' && paintingPhase && !m.see));
  // 檢舉：duo 觀眾、guess 猜題者、race 的畫家；all 沒有檢舉
  const canReport = (m.mode === 'race' ? role === 'p' : (m.mode === 'duo' || m.mode === 'guess') && role === 'a' && !spectator) && (m.phase === 'paint' || m.phase === 'rate');
  $('bp-audience').classList.toggle('hidden', !canReport);
  $('bp-report').disabled = D.reported;
  $('bp-reportn').textContent = `已有 ${m.reports} 人檢舉（超過一半 = ${Math.floor(m.audience / 2) + 1} 人才會扣分）`;
  renderRatePanel(m, role, spectator);
  $('bp-result').classList.toggle('hidden', m.phase !== 'result');
  if (m.phase !== 'result') D.result = null;
  $('bp-over').classList.toggle('mine', role === 'p' && m.phase === 'paint');
  $('bp-over').classList.toggle('nocursor', m.cursor === 'hide' && !m.see);
  if (!(role === 'p' && m.phase === 'paint') || m.see) $('bp-cur').classList.add('hidden');
  renderBanner();
  renderTarget();
  renderShow();
  renderGuess();
  renderRoster();
  tick();
}

/** 評分面板：duo 觀眾／all 指揮者打星；race 畫家投票或指揮者排名 */
function renderRatePanel(m, role, spectator) {
  let kind = null;
  if (m.phase === 'rate' && !spectator) {
    if ((m.mode === 'duo' && role === 'a') || (m.mode === 'all' && role === 'c')) kind = 'stars';
    else if (m.mode === 'race' && m.judge === 'vote' && role === 'p') kind = 'vote';
    else if (m.mode === 'race' && m.judge === 'conductor' && role === 'c') kind = 'rank';
  }
  $('bp-ratebox').classList.toggle('hidden', !kind);
  $('bp-stars').classList.toggle('hidden', kind !== 'stars');
  $('bp-vote').classList.toggle('hidden', kind !== 'vote');
  $('bp-rankui').classList.toggle('hidden', kind !== 'rank');
  if (!kind) return;
  $('bp-ratetitle').textContent = kind === 'stars' ? (m.mode === 'all' ? '⭐ 這幅畫跟原圖像不像？（大家一起指揮的成果）' : '⭐ 這幅畫跟原圖像不像？（給指揮者＋畫家這組評分）')
    : kind === 'vote' ? '🗳 哪一張最像原圖？（不能投自己）' : '🏅 把畫作由「最像」排到「最不像」';
  if (kind === 'vote') renderVote();
  if (kind === 'rank') renderRank();
  const done = kind === 'stars' ? D.myRate : kind === 'vote' ? D.myVote : D.rankSent;
  $('bp-ratewait').textContent = kind === 'rank' ? (D.rankSent ? '已送出排名 ✅' : '') : done ? `已投 ✅ 等待其他人…（${m.rated}/${m.raters}）` : `${m.rated}/${m.raters} 人已完成`;
}

function renderVote() {
  const box = $('bp-vote');
  const keys = D.show ? D.show.drawings.map((d) => d.key) : [];
  const sig = `${D.idx}:${keys.join('')}:${D.myKey}`;
  if (box.dataset.k === sig) return;
  box.dataset.k = sig;
  box.replaceChildren();
  D.voteRow = null;
  if (!keys.length) return;
  D.voteRow = pickRow(keys.map((k) => ({ id: k, label: k, disabled: k === D.myKey, sub: k === D.myKey ? '（你的畫）' : '' })), (k) => { D.myVote = k; A.send({ t: 'vote', key: k }); D.voteRow.lock(true); });
  if (D.myVote) { D.voteRow.set(D.myVote); D.voteRow.lock(true); }
  box.append(D.voteRow.root);
}

function renderRank() {
  const box = $('bp-rankui');
  box.replaceChildren();
  if (!D.show) return;
  const keys = D.show.drawings.map((d) => d.key);
  box.append(el('p', 'tip', D.rankSel.length ? `名次：${D.rankSel.join(' ＞ ')}` : '依序點「最像」到「最不像」的畫（第 1 名先點）'));
  const row = el('div', 'row');
  for (const k of keys) {
    const at = D.rankSel.indexOf(k);
    const b = el('button', 'ghost', at >= 0 ? `${k}（第 ${at + 1} 名）` : k);
    b.type = 'button'; b.disabled = at >= 0 || D.rankSent;
    b.addEventListener('click', () => {
      D.rankSel.push(k);
      if (D.rankSel.length === keys.length) { A.send({ t: 'rank', order: D.rankSel }); D.rankSent = true; }
      renderRank();
    });
    row.append(b);
  }
  if (D.rankSel.length && !D.rankSent) { const r = el('button', 'ghost', '↺ 重排'); r.type = 'button'; r.addEventListener('click', () => { D.rankSel = []; renderRank(); }); row.append(r); }
  box.append(row);
}

function renderGuess() {
  const s = D.state;
  if (!s) return;
  const role = roleOf(s);
  const on = s.mode === 'guess' && (s.phase === 'paint' || s.phase === 'result');
  $('bp-guess').classList.toggle('hidden', !on);
  if (!on) return;
  const mine = s.solved.includes(meId());
  const canGuess = s.phase === 'paint' && role === 'a' && !isSpectator(s) && s.guessers.includes(meId()) && !mine;
  $('bp-gform').classList.toggle('hidden', !canGuess);
  $('bp-gdone').classList.toggle('hidden', !(mine && s.phase === 'paint'));
  const log = $('bp-glog');
  log.replaceChildren();
  for (const g of D.glog) log.append(el('div', g.ok ? 'ok' : '', g.ok ? `✅ ${g.nick} 猜對了！` : `${g.nick}：${g.text}`));
  log.scrollTop = log.scrollHeight;
}

function bannerText(s, role, spectator) {
  if (role === 'c') return { race: '🎙 你是指揮者！大家各畫各的，用嘴巴指揮所有畫家（不能說出圖案名稱）', all: '🎙 你是指揮者之一！大家一起用嘴巴指揮畫家（不能說出圖案名稱）' }[s.mode] || '🎙 你是指揮者！用嘴巴指揮畫家（不能說出圖案名稱）';
  if (role === 'p') {
    const eye = s.see ? '看得到自己畫的線（簡單模式）' : '看不到自己畫的線';
    return s.mode === 'race' ? `🖌 你是畫家！${eye}，聽指揮者的指令，跟大家比誰畫得最像` : `🖌 你是畫家！${eye}，聽指揮者的指令`;
  }
  if (s.mode === 'guess' && !spectator) return '🔎 你是猜題者：看畫家畫、聽指揮者說，打字猜這是什麼！';
  return '👀 你是觀眾：看畫家畫、聽指揮者說' + (s.mode === 'duo' ? '，等一下給他們打分數' : '');
}
function renderBanner() {
  const s = D.state; const b = $('bp-banner');
  const role = roleOf(s);
  const spectator = isSpectator(s);
  const paintingPhase = s.phase === 'intro' || s.phase === 'paint';
  b.classList.toggle('hidden', !paintingPhase);
  b.classList.toggle('drawer', role === 'c' || role === 'p');
  b.textContent = bannerText(s, role, spectator);
  const intro = $('bp-intro');
  if (s.phase === 'intro') {
    intro.classList.remove('hidden'); intro.replaceChildren();
    const title = role === 'c' ? '🎙 你是指揮者' : role === 'p' ? '🖌 你是畫家' : s.mode === 'guess' && !spectator ? '🔎 你是猜題者' : '👀 你是觀眾';
    intro.append(el('div', 'cd-intro-title', title), el('div', 'cd-intro-tip', `${namesOf(s.conductors)} 指揮 → ${namesOf(s.painters)} 畫`));
  } else intro.classList.add('hidden');
}

function renderTarget() {
  const s = D.state; if (!s) return;
  const box = $('bp-target');
  const role = roleOf(s);
  const on = (role === 'c' || (D.target && D.target.viewer)) && (s.phase === 'intro' || s.phase === 'paint') && !!D.target;
  box.classList.toggle('hidden', !on);
  if (!on) return;
  const always = !!D.target.always;
  const img = $('bp-targetimg');
  if (img.src !== D.target.image) img.src = D.target.image;
  const visible = always || Date.now() < D.peekUntil;
  $('bp-targetimg').parentElement.classList.toggle('hidden', !visible);
  $('bp-peek').classList.toggle('hidden', always);
  $('bp-finish').classList.toggle('hidden', role !== 'c');
  $('bp-targettip').classList.toggle('hidden', role !== 'c');
  $('bp-peek').textContent = visible ? '🙈 先藏起來' : `👁 再看一次（${s.peekSec} 秒）`;
}

function renderShow() {
  const s = D.state; const m = D.show;
  const showing = !!s && (s.phase === 'rate' || s.phase === 'result') && !!m;
  $('bp-ref').classList.toggle('hidden', !showing);
  if (showing) {
    if ($('bp-refimg').src !== m.image) $('bp-refimg').src = m.image;
    if (s.mode !== 'race') { board.clear(); replay(board, (m.drawings && m.drawings[0] && m.drawings[0].ops) || m.ops || []); }
    $('bp-blind').classList.add('hidden');
  }
  syncGrid();
}

/** race 的畫面：作畫時指揮者／旁觀者看每位畫家一格即時畫布；揭曉後匿名並排（結果階段顯示是誰畫的） */
function syncGrid() {
  const s = D.state; if (!s) return;
  const race = s.mode === 'race';
  const live = race && (s.phase === 'intro' || s.phase === 'paint') && roleOf(s) !== 'p';
  const gallery = race && (s.phase === 'rate' || s.phase === 'result') && !!D.show && !!D.show.drawings;
  const g = $('bp-grid');
  g.classList.toggle('hidden', !(live || gallery));
  $('bp-stage').classList.toggle('hidden', race && (live || gallery));
  if (live) {
    const sig = `live:${s.idx}:${s.painters.join(',')}`;
    if (D.gridKey === sig) return;
    D.gridKey = sig;
    g.replaceChildren(); D.boards = new Map();
    for (const pid of s.painters) {
      const cv = document.createElement('canvas');
      const b = new Board(cv);
      D.boards.set(pid, b);
      replay(b, D.ops.get(pid) || []);
      const fig = el('figure', 'bp-cell');
      fig.append(cv, el('figcaption', 'bp-key', nickOf(pid)));
      g.append(fig);
    }
  } else if (gallery) {
    const sig = `gal:${s.idx}:${s.phase}:${D.show.drawings.length}:${D.myKey}:${D.result ? 1 : 0}`;
    if (D.gridKey === sig) return;
    D.gridKey = sig;
    g.replaceChildren(); D.boards = new Map();
    for (const d of D.show.drawings) {
      const res = D.result && D.result.drawings ? D.result.drawings.find((x) => x.key === d.key) : null;
      const fig = el('figure', 'bp-cell' + (d.key === D.myKey ? ' me' : ''));
      fig.append(thumb(d.ops, 420), el('figcaption', 'bp-key', res ? `${d.key}：${res.nick}　+${fmt(res.pts)}` : `${d.key}${d.key === D.myKey ? '（你的畫）' : ''}`));
      g.append(fig);
    }
  } else D.gridKey = '';
}

const ROLE_ICON = { c: '🎙', p: '🖌', g: '🔎' };
function renderRoster() {
  const s = D.state; const box = $('bp-roster');
  box.replaceChildren();
  for (const p of s.players) {
    if (p.spectator) continue;
    const chip = el('span', 'cd-pchip' + (p.id === meId() ? ' me' : '') + (p.connected ? '' : ' off'));
    const icon = s.conductors.includes(p.id) ? ROLE_ICON.c : s.painters.includes(p.id) ? ROLE_ICON.p : s.mode === 'guess' ? (s.solved.includes(p.id) ? '✅' : ROLE_ICON.g) : '👀';
    chip.append(el('span', 'cd-pi', icon), p.nick);
    box.append(chip);
  }
}

function tick() {
  const s = D.state; const t = $('bp-timer');
  if (!s) return;
  if (s.endsAt && ['paint', 'rate'].includes(s.phase)) {
    const left = Math.max(0, Math.ceil((A.toLocal(s.endsAt) - Date.now()) / 1000));
    t.textContent = String(left);
    t.classList.toggle('low', left <= 10);
    if (s.phase === 'paint' && left <= 0) input.up({});
  } else { t.textContent = s.phase === 'intro' ? '準備' : '—'; t.classList.remove('low'); }
  if (roleOf(s) === 'c' || (D.target && D.target.viewer)) renderTarget();
  if (s.phase === 'result' && D.result && D.result.nextAt && A.isHost()) {
    const r = Math.max(0, Math.ceil((A.toLocal(D.result.nextAt) - Date.now()) / 1000));
    $('bp-nextin').textContent = r > 0 ? `${r} 秒後自動下一回合` : '';
  }
}

// ===================== 結果 =====================
function onResult(m) {
  D.result = m;
  A.show('bp');
  for (const id of ['bp-tools', 'bp-audience', 'bp-ratebox', 'bp-target', 'bp-banner']) $(id).classList.add('hidden');
  $('bp-gform').classList.add('hidden');
  $('bp-result').classList.remove('hidden');
  $('bp-round').textContent = `第 ${m.idx} / ${m.total} 回合`;
  $('bp-result-title').textContent = m.character ? `原圖：${m.title} — ${m.character}` : `原圖：${m.title}`;
  const gains = m.gains.map((g) => `${{ c: '🎙', p: '🖌', g: '🔎' }[g.role]}${g.nick} +${fmt(g.gain)}`).join('　');
  const head = m.mode === 'guess' ? `${m.rated}/${m.audience} 人猜對` : m.mode === 'race' ? (m.judge === 'conductor' ? '指揮者排名' : `投票結果（${m.rated} 人投票）`) : m.avg == null ? '沒有人評分，這組 0 分' : `平均 ${fmt(m.avg)} ★`;
  $('bp-result-gain').textContent = `${head}　${gains}`;
  $('bp-result-note').textContent = m.penalized ? `🚩 ${m.reports}/${m.audience} 位檢舉指揮者說出名稱，指揮者扣 1 分` : m.reports ? `（${m.reports} 人檢舉，未過半數）` : '';
  const rank = $('bp-rank'); rank.replaceChildren();
  m.ranking.forEach((r) => {
    const row = el('div', 'mrow' + (r.id === meId() ? ' me' : ''));
    row.append(el('span', 'rk', String(r.rank)), el('span', 'nm', r.nick), el('span', 'pt', fmt(r.score)), el('span', 'tt', ''));
    rank.append(row);
  });
  renderShow();
  renderGuess();
  applyNext();
}

function applyNext() {
  const host = A.isHost();
  const last = D.result && D.result.last;
  $('bp-next').classList.toggle('hidden', !host);
  $('bp-next').textContent = last ? '查看最終排行榜' : '下一回合';
  if (!host) $('bp-nextin').textContent = '等待房主…（也會自動換下一回合）';
}

function onFinal(m) {
  D.final = m;
  clearInterval(D.tick); D.tick = null;
  $('bp-final-sub').textContent = `共 ${m.total} 回合`;
  renderRanking({ podium: $('bp-podium'), table: $('bp-table') }, m.ranking.map((r) => ({ ...r, score: Math.round(r.score * 100) / 100 })), meId(), (r) => `指揮 ${r.conducted} 次・畫家 ${r.painted} 次`);
  A.show('bp-final');
  applyFinalButtons();
}
function applyFinalButtons() {
  const host = A.isHost();
  $('bp-final-lobby').classList.toggle('hidden', !host);
  $('bp-final-wait').textContent = host ? '' : '等待房主回到大廳…';
}

// ===================== 綁定一次性事件 =====================
function init(api) {
  A = api;
  build();
  $('bp-peek').addEventListener('click', () => {
    D.peekUntil = Date.now() < D.peekUntil ? 0 : Date.now() + ((D.state && D.state.peekSec) || 10) * 1000;
    renderTarget();
  });
  const finish = () => { if (confirm('結束作畫，進入下一階段？')) A.send({ t: 'finish' }); };
  $('bp-finish').addEventListener('click', finish);
  $('bp-finish2').addEventListener('click', finish);
  $('bp-gform').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('bp-ginput'); const text = inp.value.trim();
    if (text) A.send({ t: 'guess', text });
    inp.value = ''; inp.focus();
  });
  $('bp-report').addEventListener('click', () => { if (D.reported) return; D.reported = true; $('bp-report').disabled = true; A.send({ t: 'report' }); });
  $('bp-next').addEventListener('click', () => A.send({ t: 'next' }));
  $('bp-skip').addEventListener('click', () => { if (confirm('略過這一回合（不計分）？')) A.send({ t: 'skip' }); });
  $('bp-end').addEventListener('click', () => { if (confirm('結束遊戲並顯示最終排行榜？')) A.send({ t: 'end' }); });
  $('bp-lobby').addEventListener('click', () => { if (confirm('結束這場遊戲，回到房間大廳？')) A.toLobby(); });
  $('bp-quit').addEventListener('click', () => { if (confirm('離開房間？')) A.leave(); });
  $('bp-final-lobby').addEventListener('click', () => A.toLobby());
  $('bp-final-leave').addEventListener('click', () => A.leave());
}

export default {
  meta: { id: 'blindpaint', name: '盲畫指揮', icon: '🙈', desc: '指揮者看得到目標圖卻不能自己畫，畫家看得到畫布卻看不到自己的筆跡！四種模式：一指一畫／一指多畫比賽／打字猜圖／全員指揮。' },
  init,
  settings: {
    get el() { return $('set-blindpaint'); },
    fill: fillSettings,
    read: readSettings,
    startHint: () => null,
  },
  enter, exit, message, onHub,
};
