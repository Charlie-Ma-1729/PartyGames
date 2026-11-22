// 盲畫指揮用戶端：指揮者看目標圖並用嘴巴指揮、畫家看不到自己的筆跡、觀眾看即時畫布 → 並排揭曉打星星。房間／連線由 js/hub/client.js 處理。
import { $, el, renderRanking } from '../../hub/view.js';
import { starRow } from '../../hub/vote.js';
import { Board, FreeInput, replay, toolbar } from '../common/draw.js';
import { W, H } from '../common/strokes.js';

let A = null;
let board = null;
let input = null;
let stars = null;

const D = { state: null, idx: 0, target: null, targetAt: 0, peekUntil: 0, show: null, result: null, final: null, tick: null, tool: { ci: 0, w: 16 }, myRate: 0, reported: false };

const SETTINGS_HTML = `
  <h2>盲畫指揮規則 <span id="bp-lockhint" class="note"></span></h2>
  <div class="grid">
    <label>輪幾輪（每輪每人當一次指揮者）<select id="bp-rounds"><option value="1">1 輪</option><option value="2">2 輪</option><option value="3">3 輪</option></select></label>
    <label>圖片難度<select id="bp-level"><option value="icons">簡單卡通（海綿寶寶、凱蒂貓…）</option><option value="easy">簡化剪影（動漫角色）</option><option value="normal">普通（角色圖）</option><option value="hard">困難（作品海報）</option><option value="mixed">全部混合</option></select></label>
    <label>畫家游標<select id="bp-cursor"><option value="show">簡單：看得到游標</option><option value="hide">困難：連游標也看不到</option></select></label>
    <label>作畫時間<select id="bp-paint">${[60, 90, 120, 150].map((n) => `<option value="${n}">${n} 秒</option>`).join('')}</select></label>
    <label>指揮者先看圖<select id="bp-peek">${[5, 10, 15, 20].map((n) => `<option value="${n}">${n} 秒</option>`).join('')}</select></label>
  </div>
  <p id="bp-imginfo" class="note"></p>
  <p class="note cd-how">玩法：每回合一位「指揮者」看得到目標圖，下一位玩家是「畫家」：畫家看得到畫布，但<b>看不到自己畫出的線</b>。指揮者只能用語音說形狀、方向、位置，<b>不能說出圖案名稱</b>（說了觀眾可以按檢舉，過半數檢舉指揮者扣 1 分）。時間到並排揭曉，其他人給 1～5 星，平均星數就是指揮者和畫家各自得到的分數。需要大家開語音或面對面玩。至少 3 人。</p>`;

const SCREENS_HTML = `
<main id="screen-bp" class="screen cd bp">
  <header class="cd-top"><span id="bp-round" class="cd-chip">第 1 / 1 回合</span><span id="bp-timer" class="cd-timer">--</span><span id="bp-score" class="cd-chip">0 分</span></header>
  <p id="bp-roles" class="cd-roles"></p>
  <div id="bp-banner" class="cd-wordbar"></div>
  <div class="bp-wrap">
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
    <p class="tip">🎙 只能說形狀、方向、位置；不能說出圖案名稱（例如「這是一隻貓」）！</p>
  </section>
  <section id="bp-tools" class="cd-panel hidden"><div id="bp-toolbar"></div><div class="row"><button id="bp-finish2" class="ghost" type="button">✅ 我畫完了</button></div></section>
  <section id="bp-audience" class="cd-panel hidden">
    <button id="bp-report" class="ghost" type="button">🚩 檢舉：指揮者說出了圖案名稱</button>
    <p id="bp-reportn" class="tip"></p>
  </section>
  <section id="bp-ratebox" class="cd-panel hidden">
    <h3>⭐ 這幅畫跟原圖像不像？（給指揮者＋畫家這組評分）</h3>
    <div id="bp-stars" class="row"></div>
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
const roleOf = (s) => (!s || !s.conductor ? 'none' : s.conductor === meId() ? 'c' : s.painter === meId() ? 'p' : 'a');
const nickOf = (id) => { const p = D.state && D.state.players.find((x) => x.id === id); return p ? p.nick : '？'; };
const canDraw = () => !!D.state && D.state.phase === 'paint' && roleOf(D.state) === 'p';
const fmt = (n) => (n == null ? '—' : String(Math.round(n * 100) / 100));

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
    board: null, // 畫家看不到自己的筆跡
    send: (ops) => A.send({ t: 'ops', ops }),
    onMove: (p) => moveCursor(p),
  });
  stars = starRow((n) => { D.myRate = n; A.send({ t: 'rate', stars: n }); stars.lock(true); });
  $('bp-stars').append(stars.root);
  drawToolbar();
}
const drawToolbar = () => toolbar($('bp-toolbar'), D.tool, { clear: () => { if (canDraw()) A.send({ t: 'ops', ops: [{ k: 'clear' }] }); } });

function moveCursor(p) {
  const c = $('bp-cur');
  const show = D.state && D.state.cursor === 'show' && roleOf(D.state) === 'p' && D.state.phase === 'paint';
  c.classList.toggle('hidden', !show);
  if (!show) return;
  c.style.left = `${(p[0] / W) * 100}%`;
  c.style.top = `${(p[1] / H) * 100}%`;
}

// ===================== 設定面板 =====================
function fillSettings(s, ctx) {
  $('bp-rounds').value = String(s.rounds);
  $('bp-level').value = s.level;
  $('bp-cursor').value = s.cursor;
  $('bp-paint').value = String(s.paintSec);
  $('bp-peek').value = String(s.peekSec);
  for (const id of ['bp-rounds', 'bp-level', 'bp-cursor', 'bp-paint', 'bp-peek']) $(id).disabled = !ctx.host;
  const im = (ctx.info && ctx.info.images) || { total: 0 };
  $('bp-imginfo').textContent = im.total ? `圖庫共 ${im.total} 張（簡單卡通 ${im.icons}／簡化 ${im.easy}／普通 ${im.normal}／困難 ${im.hard}）` : '⚠ 圖庫是空的：請在伺服器執行 node scripts/fetch-images.mjs';
}
const readSettings = () => ({ rounds: Number($('bp-rounds').value), level: $('bp-level').value, cursor: $('bp-cursor').value, paintSec: Number($('bp-paint').value), peekSec: Number($('bp-peek').value) });

// ===================== 進入／離開 =====================
function resetTurn(idx) {
  D.idx = idx; D.target = null; D.show = null; D.result = null; D.myRate = 0; D.reported = false; D.peekUntil = 0;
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
function message(m) {
  switch (m.t) {
    case 'state': return onState(m);
    case 'canvas': if (m.idx !== D.idx) resetTurn(m.idx); board.clear(); board.drawOps(m.ops || []); return;
    case 'target': if (m.idx !== D.idx) resetTurn(m.idx); D.target = m; D.peekUntil = Date.now() + (m.peekMs || 10000); renderTarget(); return;
    case 'ops': replay(board, m.ops); return;
    case 'showoff': D.show = m; renderShow(); return;
    case 'myrate': D.myRate = m.stars; if (stars) { stars.set(m.stars); stars.lock(true); } return;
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
  $('bp-round').textContent = `第 ${m.idx} / ${m.total} 回合`;
  const me = m.players.find((p) => p.id === meId());
  $('bp-score').textContent = `${fmt(me ? me.score : 0)} 分`;
  const spectator = !!(me && me.spectator);
  $('bp-roles').replaceChildren();
  if (m.conductor) $('bp-roles').append('🎙 指揮者：', el('b', null, nickOf(m.conductor)), '　🖌 畫家：', el('b', null, nickOf(m.painter)));
  const paintingPhase = m.phase === 'intro' || m.phase === 'paint';
  $('bp-tools').classList.toggle('hidden', !(role === 'p' && paintingPhase));
  $('bp-blind').classList.toggle('hidden', !(role === 'p' && paintingPhase));
  $('bp-audience').classList.toggle('hidden', !(role === 'a' && !spectator && (m.phase === 'paint' || m.phase === 'rate')));
  $('bp-report').disabled = D.reported;
  $('bp-reportn').textContent = `已有 ${m.reports} 人檢舉（超過一半 = ${Math.floor(m.audience / 2) + 1} 人才會扣分）`;
  $('bp-ratebox').classList.toggle('hidden', !(m.phase === 'rate' && role === 'a' && !spectator));
  $('bp-ratewait').textContent = D.myRate ? `已評分 ✅ 等待其他人…（${m.rated}/${m.raters}）` : `${m.rated}/${m.raters} 人已評分`;
  $('bp-result').classList.toggle('hidden', m.phase !== 'result');
  if (m.phase !== 'result') D.result = null;
  $('bp-over').classList.toggle('mine', role === 'p' && m.phase === 'paint');
  $('bp-over').classList.toggle('nocursor', m.cursor === 'hide');
  if (!(role === 'p' && m.phase === 'paint')) $('bp-cur').classList.add('hidden');
  renderBanner();
  renderTarget();
  renderShow();
  renderRoster();
  tick();
}

function renderBanner() {
  const s = D.state; const b = $('bp-banner');
  const role = roleOf(s);
  const paintingPhase = s.phase === 'intro' || s.phase === 'paint';
  b.classList.toggle('hidden', !paintingPhase);
  b.classList.toggle('drawer', role === 'c' || role === 'p');
  b.textContent = role === 'c' ? '🎙 你是指揮者！用嘴巴指揮畫家（不能說出圖案名稱）' : role === 'p' ? '🖌 你是畫家！看不到自己畫的線，聽指揮者的指令' : '👀 你是觀眾：看畫家畫、聽指揮者說，等一下給他們打分數';
  const intro = $('bp-intro');
  if (s.phase === 'intro') {
    intro.classList.remove('hidden'); intro.replaceChildren();
    intro.append(el('div', 'cd-intro-title', role === 'c' ? '🎙 你是指揮者' : role === 'p' ? '🖌 你是畫家' : '👀 你是觀眾'), el('div', 'cd-intro-tip', `${nickOf(s.conductor)} 指揮 → ${nickOf(s.painter)} 畫`));
  } else intro.classList.add('hidden');
}

function renderTarget() {
  const s = D.state; if (!s) return;
  const box = $('bp-target');
  const on = roleOf(s) === 'c' && (s.phase === 'intro' || s.phase === 'paint') && !!D.target;
  box.classList.toggle('hidden', !on);
  if (!on) return;
  const img = $('bp-targetimg');
  if (img.src !== D.target.image) img.src = D.target.image;
  const visible = Date.now() < D.peekUntil;
  $('bp-targetimg').parentElement.classList.toggle('hidden', !visible);
  $('bp-peek').textContent = visible ? '🙈 先藏起來' : '👁 再看一次（10 秒）';
}

function renderShow() {
  const s = D.state; const m = D.show;
  const showing = !!s && (s.phase === 'rate' || s.phase === 'result') && !!m;
  $('bp-ref').classList.toggle('hidden', !showing);
  if (showing) {
    if ($('bp-refimg').src !== m.image) $('bp-refimg').src = m.image;
    board.clear(); replay(board, m.ops);
    $('bp-blind').classList.add('hidden');
  }
}

function renderRoster() {
  const s = D.state; const box = $('bp-roster');
  box.replaceChildren();
  for (const p of s.players) {
    if (p.spectator) continue;
    const chip = el('span', 'cd-pchip' + (p.id === meId() ? ' me' : '') + (p.connected ? '' : ' off'));
    chip.append(el('span', 'cd-pi', p.id === s.conductor ? '🎙' : p.id === s.painter ? '🖌' : '👀'), p.nick);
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
  if (roleOf(s) === 'c') renderTarget();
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
  $('bp-result').classList.remove('hidden');
  $('bp-round').textContent = `第 ${m.idx} / ${m.total} 回合`;
  $('bp-result-title').textContent = m.character ? `原圖：${m.title} — ${m.character}` : `原圖：${m.title}`;
  $('bp-result-gain').textContent = m.avg == null ? '沒有人評分，這組 0 分' : `平均 ${fmt(m.avg)} ★　${m.conductor.nick} +${fmt(m.gain.conductor)}　${m.painter.nick} +${fmt(m.gain.painter)}`;
  $('bp-result-note').textContent = m.penalized ? `🚩 ${m.reports}/${m.audience} 位觀眾檢舉指揮者說出名稱，指揮者扣 1 分` : m.reports ? `（${m.reports} 人檢舉，未過半數）` : '';
  const rank = $('bp-rank'); rank.replaceChildren();
  m.ranking.forEach((r) => {
    const row = el('div', 'mrow' + (r.id === meId() ? ' me' : ''));
    row.append(el('span', 'rk', String(r.rank)), el('span', 'nm', r.nick), el('span', 'pt', fmt(r.score)), el('span', 'tt', ''));
    rank.append(row);
  });
  renderShow();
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
    D.peekUntil = Date.now() < D.peekUntil ? 0 : Date.now() + 10000;
    renderTarget();
  });
  const finish = () => { if (confirm('結束作畫，進入評分？')) A.send({ t: 'finish' }); };
  $('bp-finish').addEventListener('click', finish);
  $('bp-finish2').addEventListener('click', finish);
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
  meta: { id: 'blindpaint', name: '盲畫指揮', icon: '🙈', desc: '指揮者看得到目標圖卻不能自己畫，畫家看得到畫布卻看不到自己的筆跡！靠嘴巴指揮，畫完並排揭曉打星星。' },
  init,
  settings: {
    get el() { return $('set-blindpaint'); },
    fill: fillSettings,
    read: readSettings,
    startHint: () => null,
  },
  enter, exit, message, onHub,
};
