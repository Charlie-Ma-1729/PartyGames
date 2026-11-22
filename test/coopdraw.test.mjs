// 合力塗鴉：規則（工具卡／墨水／驗證）與伺服器遊戲流程的單元測試
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.DUBBING_DIR = mkdtempSync(path.join(tmpdir(), 'partygames-cd-'));
process.env.FFMPEG_PATH = 'ffmpeg-does-not-exist';
const { Room } = await import('../server/room.mjs');
const { norm, bank, CoopDrawGame } = await import('../server/games/coopdraw.mjs');
const rules = await import('../js/games/coopdraw/rules.js');
const { CARDS, PALETTE, INK_MAX, cardById, sanitizeOp, inkAt } = rules;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAST = { staleMs: 80, lobbyDropMs: 100, dropMs: 400, introMs: 30, turnEndMs: 60, guessCdMs: 0, pingCdMs: 0 };

function fakeConn() {
  return { sent: [], send(m) { this.sent.push(m.t === 'g' ? { ...m.m, _g: m.g } : m); }, close() { this.closed = true; }, last(t) { return [...this.sent].reverse().find((m) => m.t === t); }, all(t) { return this.sent.filter((m) => m.t === t); } };
}
const G = (room, conn, m) => room.handle(conn, { t: 'g', m });
/** 這條連線有沒有收到題目：只看合力塗鴉的遊戲訊息（大廳的遊戲說明、題庫分類名稱裡可能剛好有單字題的字，不算洩漏） */
const leaked = (conn, word) => conn.sent.some((m) => m._g === 'coopdraw' && m.t !== 'skipped' && (m.t === 'word' || m.t === 'card' || JSON.stringify(m).includes(word)));

/** n 位玩家的房間，選好合力塗鴉並開始，等進入作畫階段 */
async function play(n, settings = {}, timing = {}) {
  const room = new Room('TEST', { ...FAST, ...timing });
  const conns = []; const players = [];
  for (let i = 0; i < n; i++) {
    const c = fakeConn();
    const r = room.join(c, { nick: 'P' + (i + 1) });
    assert.ok(r.player, r.error && r.error.msg);
    conns.push(c); players.push(r.player);
  }
  room.handle(conns[0], { t: 'pick', game: 'coopdraw' });
  if (Object.keys(settings).length) room.handle(conns[0], { t: 'settings', settings });
  room.handle(conns[0], { t: 'start' });
  assert.equal(room.phase, 'game', '遊戲有開始');
  await sleep(80);
  const game = room.game;
  const t = game.turn;
  const connOf = (id) => conns[players.findIndex((p) => p.id === id)];
  return { room, conns, players, game, t, connOf, guesser: connOf(t.g), drawerIds: t.drawers };
}
/** 強制某位畫家拿某張卡（測試用，不然是隨機發的） */
const giveCard = (t, id, cardId, color = '#e63946') => { t.cards.set(id, { card: cardById(cardId), color }); };

// ===================== 規則 =====================
test('題庫：載入、有別名、答案正規化', () => {
  assert.ok(Object.keys(bank).length >= 5, '至少 5 個分類');
  const all = Object.values(bank).flat();
  assert.ok(all.length >= 600, `題目夠多（${all.length}）`);
  for (const lvl of ['easy', 'medium', 'hard']) assert.ok(all.filter((w) => w.lvl === lvl).length >= 100, `${lvl} 題數`);
  const bike = all.find((w) => w.word === '腳踏車');
  assert.ok(bike && bike.answers.includes(norm('單車')) && bike.answers.includes(norm('自行車')));
  assert.equal(norm(' 腳 踏車！ '), '腳踏車');
  assert.equal(norm('ＡＢＣ'), 'abc');
});

test('rules：座標夾限、壞資料被拒絕、顏色由卡決定', () => {
  const ruler = cardById('ruler');
  let r = sanitizeOp(ruler, null, { k: 'line', a: [-50, 9999], b: [300, 300], c: '#ff0000' }, 100);
  assert.deepEqual(r.op.a, [0, 600], '座標夾進畫布');
  assert.equal(r.op.c, PALETTE[0], '直線尺只能黑色，用戶端自己指定的顏色無效');
  assert.equal(sanitizeOp(ruler, null, { k: 'line', a: ['x', 1], b: [2, 3] }, 100).op, null, '壞座標被拒絕');
  assert.equal(sanitizeOp(ruler, null, { k: 'circle', p: [1, 1], r: 5 }, 100).op, null, '直線尺不能畫圓');
  assert.equal(sanitizeOp(ruler, null, { k: 'line', a: [0, 0], b: [1, 1] }, 100).op, null, '太短的線被拒絕');
  const compass = cardById('compass');
  r = sanitizeOp(compass, null, { k: 'circle', p: [400, 300], r: 9999, f: 1, ci: 3 }, 100);
  assert.equal(r.op.r, compass.maxR, '半徑有上限');
  assert.equal(r.op.f, 1);
  assert.equal(r.op.c, PALETTE[3], '圓規可以自己選色');
  const block = cardById('block');
  assert.equal(sanitizeOp(block, '#2a9d8f', { k: 'rect', a: [0, 0], b: [50, 50], ci: 5 }, 100).op.c, '#2a9d8f', '隨機色卡用伺服器發的顏色');
  const mirror = cardById('mirror');
  assert.equal(sanitizeOp(mirror, null, { k: 'path', s: 1, pts: [[10, 10], [20, 20]] }, 100).op.m, 1, '鏡像筆的線帶對稱旗標');
  assert.equal(sanitizeOp(cardById('eraser'), null, { k: 'path', s: 1, pts: [[10, 10], [20, 20]] }, 100).op.c, rules.BG, '橡皮擦 = 白色');
});

test('rules：墨水不足時自由手繪截斷、形狀整個拒絕、新的一筆要花墨水', () => {
  const pen = cardById('colorpen'); // perPx 0.2
  const pts = Array.from({ length: 60 }, (_, i) => [i * 10, 0]); // 590px → 118 墨水
  const r = sanitizeOp(pen, null, { k: 'path', s: 1, pts }, 100);
  assert.ok(r.op.pts.length < 60 && r.op.pts.length > 10, `被截斷（${r.op.pts.length} 點）`);
  assert.ok(r.cost <= 100 + 1e-9);
  assert.equal(sanitizeOp(pen, null, { k: 'path', s: 2, pts: [[1, 1]] }, 0.5).op, null, '沒墨水連開始一筆都不行');
  const same = sanitizeOp(pen, null, { k: 'path', s: 1, pts: [[5, 5], [6, 5]] }, 0.5, { s: 1, len: 0, last: [5, 5] });
  assert.ok(same.op, '同一筆的後續段落不用再付開筆費用');
  assert.equal(sanitizeOp(pen, null, { k: 'path', s: 1, pts: [[300, 300]] }, 50, { s: 1, len: 0, last: [5, 5] }).op.pts.length, 1, '接不上上一段 = 新的一筆（要付開筆費用）');
  assert.equal(sanitizeOp(pen, null, { k: 'path', s: 1, pts: [[300, 300]] }, 0.5, { s: 1, len: 0, last: [5, 5] }).op, null, '沒墨水時不能靠「單點段落」免費畫點');
  assert.equal(sanitizeOp(pen, null, { k: 'path', s: 1, pts: [[5, 5]] }, 50, { s: 1, len: 0, last: [5, 5] }).op, null, '接續段落只有一個點 = 什麼都沒畫');
  assert.equal(sanitizeOp(cardById('ruler'), null, { k: 'line', a: [0, 0], b: [800, 0] }, 50).op, null, '墨水不夠，整條直線被拒絕');
  const short = cardById('shortpen'); // maxLen 80
  const long = sanitizeOp(short, null, { k: 'path', s: 1, pts: [[0, 0], [50, 0], [100, 0], [150, 0]] }, 100);
  assert.equal(long.op.pts.length, 2, '短筆一筆最多約 80 像素');
  assert.ok(Math.abs(long.cost - (short.strokeBase + 50 * short.perPx)) < 1e-9, '開一筆要多花 strokeBase');
  const next = sanitizeOp(short, null, { k: 'path', s: 1, pts: [[50, 0], [100, 0]] }, 100, long.stroke);
  assert.equal(next.op, null, '同一筆累計長度已用完');
  const fresh = sanitizeOp(short, null, { k: 'path', s: 2, pts: [[100, 0], [150, 0]] }, 100, long.stroke);
  assert.ok(fresh.op, '換一筆就重新計算');
});

test('rules：點點筆比短筆省一點，但都比以前貴', () => {
  const short = cardById('shortpen'); const dots = cardById('dots');
  const perPxShort = short.perPx;
  const perPxDots = dots.perDot / dots.gap; // 拖著點時每像素的花費
  assert.ok(perPxDots < perPxShort && perPxDots >= perPxShort * 0.6, `點點筆（${perPxDots.toFixed(3)}/px）略優於短筆（${perPxShort}/px）`);
  assert.ok(short.perPx >= 0.15 && dots.perDot >= 2, '兩者都已經削弱');
  const r = sanitizeOp(dots, null, { k: 'dot', pts: Array.from({ length: 30 }, (_, i) => [i * 10, 5]) }, 100);
  assert.equal(r.op.pts.length, 20, '一個操作最多 20 點');
  assert.ok(sanitizeOp(dots, null, { k: 'dot', pts: Array.from({ length: 20 }, (_, i) => [i * 10, 5]) }, 10).op.pts.length <= 5, '墨水不夠就少畫幾點');
});

test('rules：所有自由畫線的筆刷墨水都很少（滿墨水只能畫幾百像素）', () => {
  const brushes = CARDS.filter((c) => c.kind === 'path' && !c.erase);
  assert.deepEqual(brushes.map((c) => c.id).sort(), ['blur', 'colorpen', 'fat', 'mirror', 'shortpen']);
  for (const c of brushes) {
    const px = (INK_MAX - (c.strokeBase ?? 1)) / c.perPx;
    assert.ok(px <= 320, `${c.id} 滿墨水可以畫 ${Math.round(px)} 像素，太多了`);
    const pts = Array.from({ length: 60 }, (_, i) => [i * 10, 50]);
    const r = sanitizeOp(c, null, { k: 'path', s: 1, pts }, INK_MAX);
    assert.ok(r.op.pts.length < 40, `${c.id} 一次最多畫 ${r.op.pts.length} 點`);
  }
});

test('rules：噴槍（噴點、花費、種子）與模糊筆刷（柔邊旗標）', () => {
  const spray = cardById('spray');
  const r = sanitizeOp(spray, null, { k: 'spray', pts: [[100, 100], [110, 100], [9999, -5]], sd: 12345, ci: 4 }, 100);
  assert.equal(r.op.k, 'spray');
  assert.equal(r.op.c, PALETTE[4]);
  assert.equal(r.op.sd, 12345);
  assert.deepEqual(r.op.pts[2], [800, 0], '座標夾限');
  assert.ok(Math.abs(r.cost - 3 * spray.perPt) < 1e-9);
  assert.equal(sanitizeOp(spray, null, { k: 'spray', pts: [[1, 1], [2, 2], [3, 3]] }, spray.perPt * 2.5).op.pts.length, 2, '墨水不夠就少噴幾點');
  assert.equal(sanitizeOp(spray, null, { k: 'spray', pts: [[1, 1]] }, 0.5).op, null);
  assert.equal(sanitizeOp(spray, null, { k: 'spray', pts: [[1, 1]], sd: 1.5 }, 50).op.sd, 0, '種子不是整數就歸零');
  assert.equal(sanitizeOp(cardById('ruler'), null, { k: 'spray', pts: [[1, 1]] }, 50).op, null, '別張卡不能噴');
  const blur = cardById('blur');
  const b = sanitizeOp(blur, null, { k: 'path', s: 1, pts: [[10, 10], [60, 10]], ci: 2 }, 100);
  assert.equal(b.op.bl, 1, '模糊筆刷的線帶柔邊旗標');
  assert.equal(b.op.c, PALETTE[2]);
  assert.equal(sanitizeOp(cardById('fat'), null, { k: 'path', s: 1, pts: [[10, 10], [60, 10]] }, 100).op.bl, undefined, '其他筆刷沒有');
});

test('rules：印章可以蓋所有形狀，不認得的形狀退回星星', () => {
  const stamp = cardById('stamp');
  for (const sh of rules.STAMPS) assert.equal(sanitizeOp(stamp, '#e63946', { k: 'stamp', p: [100, 100], sh }, 100).op.sh, sh);
  assert.equal(sanitizeOp(stamp, '#e63946', { k: 'stamp', p: [100, 100], sh: '亂來' }, 100).op.sh, 'star');
  assert.ok(rules.STAMPS.length >= 6 && rules.STAMPS.every((s) => rules.STAMP_LABEL[s]));
});

test('rules：墨水量依畫家人數調整——人少給多、人多給少，恢復時間差不多', () => {
  let prev = Infinity;
  for (let n = 1; n <= 19; n++) {
    const p = rules.inkParams(n);
    assert.ok(p.max <= prev, `${n} 位畫家的墨水不會比 ${n - 1} 位的多`);
    prev = p.max;
    assert.ok(Math.abs(p.max / p.regen - INK_MAX / rules.INK_REGEN) < 0.01, '不管人數，約 11 秒回滿');
  }
  assert.equal(rules.inkParams(5).max, INK_MAX, '5 位 = 基準');
  assert.ok(rules.inkParams(2).max > 140 && rules.inkParams(2).max <= 160);
  assert.ok(rules.inkParams(19).max >= 50 && rules.inkParams(19).max < 60);
  assert.equal(rules.inkParams(0).max, rules.inkParams(1).max, '壞資料不會當掉');
  assert.equal(inkAt({ v: 0, t: 0, max: 160, regen: 16 }, 5000), 80);
  assert.equal(inkAt({ v: 150, t: 0, max: 160, regen: 16 }, 5000), 160, '用自己的上限封頂');
});

test('rules：墨水會隨時間恢復，不會超過上限', () => {
  assert.equal(inkAt({ v: 0, t: 0 }, 1000), rules.INK_REGEN);
  assert.equal(inkAt({ v: 90, t: 0 }, 60000), INK_MAX);
  assert.equal(inkAt({ v: 0, t: 0 }, 1000 * 12), INK_MAX, '約 12 秒內回滿');
});

test('rules：每張卡的定義完整', () => {
  const ids = new Set(CARDS.map((c) => c.id));
  assert.equal(ids.size, CARDS.length, 'id 不重複');
  for (const c of CARDS) {
    assert.ok(c.name && c.icon && c.desc && c.kind, c.id);
    assert.ok(['black', 'random', 'pick', 'erase'].includes(c.color), c.id);
  }
});

// ===================== 遊戲流程 =====================
test('開始：3 人（1 猜 2 畫）；猜題者拿不到題目，畫家拿得到卡與題目；人少時不發輔助卡', async () => {
  const { room, conns, players, t, guesser, drawerIds, connOf } = await play(3);
  assert.equal(room.game.phase, 'draw');
  assert.equal(drawerIds.length, 2);
  assert.ok(!drawerIds.includes(t.g));
  assert.ok(!leaked(guesser, t.word), '猜題者收到了題目或工具卡');
  assert.equal(guesser.last('card'), undefined, '猜題者沒有工具卡');
  for (const id of drawerIds) {
    const c = connOf(id);
    assert.equal(c.last('word').word, t.word);
    const card = cardById(c.last('card').id);
    assert.ok(card && !card.support, '3 人局不發輔助卡');
  }
  const st = guesser.last('state');
  assert.equal(st.g.id, t.g);
  assert.equal(st.len, [...t.word].length, '猜題者只知道字數');
  assert.equal(st.players.length, players.length);
  assert.ok(conns.length === 3);
  room.destroy();
});

test('人多：≥4 位畫家一定有橡皮擦；19 位畫家（卡不夠）也能發完', async () => {
  const a = await play(6);
  const cards = [...a.t.cards.values()].map((x) => x.card.id);
  assert.equal(cards.length, 5);
  assert.ok(cards.includes('eraser'));
  a.room.destroy();
  const b = await play(20);
  assert.equal(b.t.cards.size, 19);
  b.room.destroy();
});

test('作畫：卡不符的操作被拒絕、符合的會廣播給所有人（含猜題者）、墨水回報給本人', async () => {
  const { room, t, guesser, drawerIds, connOf } = await play(3);
  const [d1, d2] = drawerIds;
  giveCard(t, d1, 'ruler');
  giveCard(t, d2, 'compass');
  Object.assign(t.ink.get(d1), { v: 100, t: Date.now(), max: 100, regen: 9 }); // 固定成基準墨水量，方便算花費（實際量依人數而定）
  const c1 = connOf(d1); const c2 = connOf(d2);
  G(room, c1, { t: 'ops', ops: [{ k: 'circle', p: [100, 100], r: 30 }] }); // 直線尺畫圓 ✗
  assert.equal(guesser.all('ops').length, 0);
  assert.equal(c1.last('ink').rej, 1);
  G(room, c1, { t: 'ops', ops: [{ k: 'line', a: [0, 10], b: [800, 10] }] }); // 800px：1.5 + 72 ≈ 73.5 墨水
  const o = guesser.last('ops');
  assert.equal(o.u, d1);
  assert.equal(o.ops[0].k, 'line');
  assert.ok(c2.last('ops'), '其他畫家也收到');
  const ink = c1.last('ink').v;
  assert.ok(ink < 30 && ink > 20, `墨水被扣掉（${ink}）`);
  assert.equal(t.ops.length, 1, '畫在紀錄裡');
  // 猜題者不能畫
  G(room, guesser, { t: 'ops', ops: [{ k: 'line', a: [10, 10], b: [210, 10] }] });
  assert.equal(t.ops.length, 1);
  // 墨水不夠：再畫一條長線被拒絕；時間過去後恢復
  G(room, c1, { t: 'ops', ops: [{ k: 'line', a: [0, 50], b: [800, 50] }] });
  assert.equal(t.ops.length, 1, '墨水不夠');
  t.ink.get(d1).t -= 12000;
  G(room, c1, { t: 'ops', ops: [{ k: 'line', a: [0, 50], b: [800, 50] }] });
  assert.equal(t.ops.length, 2, '12 秒後墨水恢復，可以再畫');
  room.destroy();
});

test('自由手繪的分段會合併成同一筆（紀錄不膨脹），但不連續就不合併', async () => {
  const { room, t, drawerIds, connOf } = await play(3);
  const d = drawerIds[0];
  giveCard(t, d, 'colorpen');
  const c = connOf(d);
  G(room, c, { t: 'ops', ops: [{ k: 'path', s: 1, pts: [[10, 10], [20, 10]] }] });
  G(room, c, { t: 'ops', ops: [{ k: 'path', s: 1, pts: [[20, 10], [30, 10]] }] });
  G(room, c, { t: 'ops', ops: [{ k: 'path', s: 1, pts: [[50, 50], [60, 50]] }] }); // 起點對不上
  assert.equal(t.ops.length, 2);
  assert.deepEqual(t.ops[0].pts, [[10, 10], [20, 10], [30, 10]]);
  room.destroy();
});

test('猜中：猜題者與畫家一起得分；之後不能再畫、不能再猜', async () => {
  const { room, t, game, guesser, drawerIds, connOf } = await play(3);
  G(room, guesser, { t: 'guess', text: '一定不是答案的字串' });
  assert.equal(guesser.last('guess').ok, false);
  assert.equal(game.phase, 'draw');
  G(room, connOf(drawerIds[0]), { t: 'guess', text: t.word }); // 畫家不能猜
  assert.equal(game.phase, 'draw');
  G(room, guesser, { t: 'guess', text: ` ${t.word} ` });
  assert.equal(game.phase, 'roundEnd');
  const e = guesser.last('roundEnd');
  assert.equal(e.solved, true);
  assert.equal(e.word, t.word);
  assert.ok(e.gain.g >= 100 && e.gain.d >= 50);
  const byId = Object.fromEntries(e.ranking.map((r) => [r.id, r]));
  assert.equal(byId[t.g].score, e.gain.g);
  for (const id of drawerIds) assert.equal(byId[id].score, e.gain.d);
  assert.equal(byId[t.g].guessed, 1);
  G(room, connOf(drawerIds[0]), { t: 'ops', ops: [{ k: 'line', a: [10, 10], b: [210, 10] }] });
  assert.equal(game.turn.ops.length, 0, '回合結束後不能再畫');
  room.destroy();
});

test('同義詞：題庫別名直接算對；畫家可以接受猜測，猜題者本人不行', async () => {
  const { room, t, game, guesser, drawerIds, connOf } = await play(3);
  const alias = [...t.answers].find((a) => a !== norm(t.word));
  if (alias) { // 這題有別名：直接猜別名就算對
    G(room, guesser, { t: 'guess', text: alias });
    assert.equal(game.phase, 'roundEnd');
    assert.equal(guesser.last('roundEnd').solved, true);
    room.destroy();
    return;
  }
  G(room, guesser, { t: 'guess', text: '同義詞啦' });
  const gid = guesser.last('guess').id;
  G(room, guesser, { t: 'accept', id: gid }); // 猜題者自己不能接受
  assert.equal(game.phase, 'draw');
  G(room, connOf(drawerIds[1]), { t: 'accept', id: gid });
  assert.equal(game.phase, 'roundEnd');
  const g = guesser.all('guess').at(-1);
  assert.equal(g.ok, true);
  assert.equal(g.by, game.seats.get(drawerIds[1]).nick);
  room.destroy();
});

test('指揮標記：只有畫家看得到', async () => {
  const { room, guesser, drawerIds, connOf } = await play(4);
  const [d1, d2] = drawerIds;
  G(room, connOf(d1), { t: 'ping', x: 9999, y: 100, e: '👉' });
  assert.equal(connOf(d2).last('ping').x, 800, '座標夾限');
  assert.equal(connOf(d1).last('ping').from, room.players.get(d1).nick, '自己也看得到');
  assert.equal(guesser.all('ping').length, 0, '猜題者看不到');
  G(room, guesser, { t: 'ping', x: 1, y: 1, e: '👉' });
  assert.equal(guesser.all('ping').length, 0);
  room.destroy();
});

test('時間到：沒人得分、揭曉答案；房主按下一回合、全部輪完出現總排行', async () => {
  const { room, game, conns, t } = await play(3, { duration: 45 });
  const idx = t.idx;
  G(room, conns[1], { t: 'skip' }); // 非房主沒用
  assert.equal(game.phase, 'draw');
  G(room, conns[0], { t: 'skip' }); // 房主略過 = 中斷
  assert.equal(game.phase, 'roundEnd');
  const e = conns[1].last('roundEnd');
  assert.equal(e.reason, 'abandoned');
  assert.equal(e.solved, false);
  assert.ok(e.ranking.every((r) => r.score === 0));
  G(room, conns[1], { t: 'next' }); // 非房主沒用
  assert.equal(game.phase, 'roundEnd');
  G(room, conns[0], { t: 'next' });
  await sleep(10);
  assert.equal(game.turn.idx, idx + 1);
  assert.notEqual(game.turn.g, t.g, '換人猜');
  for (let i = 0; i < 2; i++) {
    await sleep(60);
    G(room, conns[0], { t: 'skip' });
    G(room, conns[0], { t: 'next' });
  }
  await sleep(20);
  assert.equal(game.phase, 'final');
  const f = conns[2].last('final');
  assert.equal(f.ranking.length, 3);
  assert.equal(f.total, 3);
  room.destroy();
});

test('倒數結束會自動揭曉', async () => {
  const room = new Room('TEST', { ...FAST, turnEndMs: 5000 });
  const conns = [1, 2, 3].map((i) => { const c = fakeConn(); room.join(c, { nick: 'P' + i }); return c; });
  room.handle(conns[0], { t: 'pick', game: 'coopdraw' });
  room.settings.coopdraw = { ...room.getSettings(), duration: 1 }; // 測試用：1 秒
  room.handle(conns[0], { t: 'start' });
  await sleep(1300);
  assert.equal(room.game.phase, 'roundEnd');
  assert.equal(conns[1].last('roundEnd').reason, 'time');
  room.destroy();
});

test('重連：畫家拿回工具卡、題目、畫布與猜測；猜題者拿到畫布但沒有題目', async () => {
  const { room, t, guesser, drawerIds, connOf, players } = await play(3);
  const d = drawerIds[0];
  giveCard(t, d, 'ruler');
  G(room, connOf(d), { t: 'ops', ops: [{ k: 'line', a: [10, 10], b: [210, 10] }] });
  G(room, guesser, { t: 'guess', text: '亂猜一個' });
  // 畫家重連
  const c2 = fakeConn();
  const nick = players.find((p) => p.id === d).nick;
  room.join(c2, { playerId: d, nick });
  assert.equal(c2.last('word').word, t.word);
  assert.equal(c2.last('card').id, 'ruler');
  assert.equal(c2.last('canvas').ops.length, 1);
  assert.equal(c2.last('guess').text, '亂猜一個');
  assert.ok(c2.last('ink'));
  // 猜題者重連
  const g2 = fakeConn();
  room.join(g2, { playerId: t.g, nick: players.find((p) => p.id === t.g).nick });
  assert.equal(g2.last('canvas').ops.length, 1);
  assert.ok(!leaked(g2, t.word), '猜題者重連後仍看不到題目');
  // sync：要求重送畫布（有冷卻）
  const before = c2.all('canvas').length;
  G(room, c2, { t: 'sync' });
  assert.equal(c2.all('canvas').length, before + 1);
  G(room, c2, { t: 'sync' });
  assert.equal(c2.all('canvas').length, before + 1, '冷卻中不重送');
  room.destroy();
});

test('旁觀者看得到畫布與猜測，但拿不到題目、也不能畫', async () => {
  const room = new Room('TEST', { ...FAST });
  const conns = [1, 2, 3, 4].map((i) => { const c = fakeConn(); room.join(c, { nick: 'P' + i }); return c; });
  room.handle(conns[0], { t: 'pick', game: 'coopdraw' });
  room.handle(conns[3], { t: 'role', role: 'spectator' });
  room.handle(conns[0], { t: 'start' });
  await sleep(80);
  const t = room.game.turn;
  assert.equal(t.drawers.length + 1, 3, '旁觀者不參賽');
  const spec = conns[3];
  assert.ok(!leaked(spec, t.word), '旁觀者看不到題目');
  const d = t.drawers[0];
  giveCard(t, d, 'ruler');
  G(room, conns.find((c) => c.sent.some((m) => m.t === 'card' && room.players.get(d).conn === c)), { t: 'ops', ops: [{ k: 'line', a: [10, 10], b: [210, 10] }] });
  assert.equal(spec.last('ops').ops.length, 1, '旁觀者看得到畫');
  G(room, spec, { t: 'ops', ops: [{ k: 'line', a: [10, 100], b: [210, 100] }] });
  assert.equal(t.ops.length, 1, '旁觀者不能畫');
  room.destroy();
});

test('猜題者離線太久：回合中斷、不計分', async () => {
  const { room, game, t, connOf } = await play(3);
  room.disconnect(connOf(t.g));
  await sleep(120); // 超過 staleMs（80ms）、還沒到 dropMs（400ms）；room.tick 由伺服器每秒呼叫，測試直接呼叫
  room.tick();
  assert.equal(game.phase, 'roundEnd');
  assert.equal(game.lastRoundEnd.reason, 'abandoned');
  room.destroy();
});

test('人數不足 3 人：房主不能開始；中途有人離開剩 2 人就直接結算', async () => {
  const room = new Room('TEST', { ...FAST });
  const a = fakeConn(); const b = fakeConn();
  room.join(a, { nick: 'A' }); room.join(b, { nick: 'B' });
  room.handle(a, { t: 'pick', game: 'coopdraw' });
  room.handle(a, { t: 'start' });
  assert.equal(a.last('error').code, 'MIN');
  const c = fakeConn(); room.join(c, { nick: 'C' });
  room.handle(a, { t: 'start' });
  await sleep(60);
  assert.equal(room.phase, 'game');
  room.handle(c, { t: 'leave' });
  assert.equal(room.game.phase, 'final');
  room.destroy();
});

test('設定夾限：回合數、時間、難度、分類', () => {
  const room = new Room('TEST', { ...FAST });
  const a = fakeConn(); room.join(a, { nick: 'A' });
  room.handle(a, { t: 'pick', game: 'coopdraw' });
  room.handle(a, { t: 'settings', settings: { duration: 9999, rounds: 99, difficulty: 'x', category: '不存在' } });
  const s = a.last('hub').settings;
  assert.equal(s.duration, 180);
  assert.equal(s.rounds, 3);
  assert.equal(s.difficulty, 'easy');
  for (const d of ['easy', 'all', 'hard', 'any']) {
    room.handle(a, { t: 'settings', settings: { difficulty: d } });
    assert.equal(a.last('hub').settings.difficulty, d);
  }
  assert.equal(s.category, '__concrete__', '預設是簡單的「動物與物品」');
  room.handle(a, { t: 'settings', settings: { difficulty: 'all', category: Object.keys(bank)[0] } });
  assert.equal(a.last('hub').settings.difficulty, 'all');
});

test('難度：簡單只出 easy、中等＋困難不出 easy、全部包含三級；不同分類的重複題只留一份', () => {
  const pool = (difficulty, category = '__all__') => new CoopDrawGame({}, { category, difficulty }).poolWords();
  const set = (l) => new Set(l.map((w) => w.lvl));
  assert.deepEqual([...set(pool('easy'))], ['easy']);
  assert.deepEqual([...set(pool('all'))].sort(), ['easy', 'medium']);
  assert.deepEqual([...set(pool('hard'))].sort(), ['hard', 'medium']);
  assert.deepEqual([...set(pool('any'))].sort(), ['easy', 'hard', 'medium']);
  const any = pool('any');
  assert.equal(new Set(any.map((w) => w.word)).size, any.length, '沒有重複題');
  assert.ok(any.length > pool('all').length && pool('all').length > pool('easy').length);
  const cat = Object.keys(bank)[0];
  assert.ok(pool('any', cat).every((w) => bank[cat].includes(w)), '指定分類只出該分類');
  const info = CoopDrawGame.info().categories;
  assert.ok(info.every((c) => c.easy + c.medium + c.hard === bank[c.name].length));
  assert.ok(info.reduce((n, c) => n + c.hard, 0) >= 100, '有足夠的困難題');
});

test('伺服器：每回合的墨水量依畫家人數決定，工具卡訊息與實際墨水一致', async () => {
  const a = await play(3);
  const b = await play(7);
  const c = await play(20);
  for (const g of [a, b, c]) {
    const n = g.t.drawers.length;
    const expect = rules.inkParams(n);
    for (const id of g.t.drawers) {
      const card = g.connOf(id).last('card');
      assert.equal(card.inkMax, expect.max);
      assert.equal(card.regen, expect.regen);
      assert.equal(g.t.ink.get(id).max, expect.max);
      assert.equal(g.connOf(id).last('ink').v, expect.max, '開始時是滿的');
    }
  }
  assert.ok(a.t.ink.values().next().value.max > b.t.ink.values().next().value.max);
  assert.ok(b.t.ink.values().next().value.max > c.t.ink.values().next().value.max);
  // 人少時真的可以多畫：2 位畫家時一條 800px 的直線之後還剩很多墨水
  const d = a.t.drawers[0];
  giveCard(a.t, d, 'ruler');
  G(a.room, a.connOf(d), { t: 'ops', ops: [{ k: 'line', a: [0, 10], b: [800, 10] }] });
  assert.ok(a.connOf(d).last('ink').v > 80, '人少時墨水比較多');
  // 墨水封頂用自己的上限，不是固定 100
  a.t.ink.get(d).t -= 60000;
  G(a.room, a.connOf(d), { t: 'ops', ops: [{ k: 'line', a: [0, 20], b: [10, 20] }] });
  assert.ok(a.connOf(d).last('ink').v > 100, '回滿後可以超過基準的 100');
  for (const g of [a, b, c]) g.room.destroy();
});
