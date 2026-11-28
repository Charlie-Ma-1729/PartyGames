// 盲畫指揮：計分、目標圖保密、畫家看不到自己的筆跡、評分與檢舉
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const dir = mkdtempSync(path.join(tmpdir(), 'partygames-bp-'));
const fixture = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `img${n}`, title: `作品${n}`, alias: [], character: null, kind: 'character', file: `img${n}.png`, w: 1, h: 1, difficulty: 2, source: 'test' }));
for (const f of fixture) writeFileSync(path.join(dir, f.file), Buffer.concat([PNG, Buffer.from(f.id)])); // 加上 id 讓每張的內容不同
writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ images: fixture }));
process.env.CARTOONS_DIR = path.join(tmpdir(), 'partygames-no-cartoons'); // 不要載入真實的卡通圖
process.env.ICONS_DIR = path.join(tmpdir(), 'partygames-no-icons'); // 不要載入真實的簡單卡通
process.env.IMAGES_DIR = dir;
process.env.DUBBING_DIR = mkdtempSync(path.join(tmpdir(), 'partygames-bp-d-'));
process.env.FFMPEG_PATH = 'ffmpeg-does-not-exist';

const { Room } = await import('../server/room.mjs');
const { scoreTurn, PENALTY } = await import('../server/games/blindpaint.mjs');
const images = await import('../server/images.mjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SLOW = { staleMs: 5000, lobbyDropMs: 100, dropMs: 400, introMs: 20, paintMs: 60000, rateMs: 60000, turnEndMs: 120 };
const G = (room, conn, m) => room.handle(conn, { t: 'g', m });
function fakeConn() {
  return { sent: [], send(m) { this.sent.push(m.t === 'g' ? { ...m.m, _g: m.g } : m); }, close() { this.closed = true; }, last(t) { return [...this.sent].reverse().find((m) => m.t === t); }, all(t) { return this.sent.filter((m) => m.t === t); } };
}
const rooms = [];
after(() => rooms.forEach((r) => r.destroy()));

async function play(n, settings = {}, spectators = 0) {
  const room = new Room('TEST', { ...SLOW });
  rooms.push(room);
  const conns = []; const players = [];
  for (let i = 0; i < n + spectators; i++) {
    const c = fakeConn();
    const r = room.join(c, { nick: ['Alice', 'Bob', 'Cara', 'Dave', 'Erin', 'Fay', 'Gus'][i] });
    assert.ok(r.player, r.error && r.error.msg);
    conns.push(c); players.push(r.player);
  }
  room.handle(conns[0], { t: 'pick', game: 'blindpaint' });
  for (let i = n; i < n + spectators; i++) room.handle(conns[i], { t: 'role', role: 'spectator' });
  room.handle(conns[0], { t: 'settings', settings: { level: 'mixed', ...settings } });
  room.handle(conns[0], { t: 'start' });
  await sleep(60);
  const game = room.game;
  const connOf = (id) => conns[players.findIndex((p) => p.id === id)];
  const t = game.turn;
  return { room, conns, players, game, t, connOf, cond: connOf(t.conductors[0]), painter: connOf(t.painters[0]), audience: t.audience.map(connOf) };
}
const stroke = (x) => [{ k: 'path', s: 1, pts: [[x, 10], [x + 30, 40]], ci: 1, w: 8 }];
const isTarget = (c, url) => c.sent.some((m) => m._g === 'blindpaint' && JSON.stringify(m).includes(url.slice(40)));

test('計分：平均星數各得一份；被過半檢舉指揮者扣 1 分（下限 0）', () => {
  assert.deepEqual(scoreTurn({ avg: 4.5, penalized: false }), { conductor: 4.5, painter: 4.5 });
  assert.deepEqual(scoreTurn({ avg: 4.5, penalized: true }), { conductor: 4.5 - PENALTY, painter: 4.5 });
  assert.deepEqual(scoreTurn({ avg: 0.5, penalized: true }), { conductor: 0, painter: 0.5 });
  assert.deepEqual(scoreTurn({ avg: null, penalized: true }), { conductor: 0, painter: 0 });
  assert.equal(PENALTY, 1);
});

test('人數不足 3 人不能開始', async () => {
  const room = new Room('TEST', { ...SLOW });
  rooms.push(room);
  const cs = [fakeConn(), fakeConn()];
  cs.forEach((c, i) => room.join(c, { nick: 'P' + i }));
  room.handle(cs[0], { t: 'pick', game: 'blindpaint' });
  room.handle(cs[0], { t: 'start' });
  assert.equal(room.phase, 'lobby');
});

test('目標圖只傳給指揮者，揭曉前其他人（含畫家）都拿不到', async () => {
  const { conns, game, cond, t } = await play(4);
  const url = t.url;
  assert.ok(url.startsWith('data:image/png'));
  assert.ok(isTarget(cond, url), '指揮者有收到');
  for (const c of conns.filter((x) => x !== cond)) assert.equal(isTarget(c, url), false, '其他人沒有收到目標圖');
  assert.equal(cond.last('target').image, url);
  assert.equal(game.phase, 'paint');
});

test('畫家的筆畫轉發給其他人、但不轉發給畫家自己；只有畫家能畫', async () => {
  const { room, conns, game, cond, painter, audience, t } = await play(4);
  G(room, cond, { t: 'ops', ops: stroke(50) });
  assert.equal(t.canvases.get(t.painters[0]).ops.length, 0, '指揮者不能畫');
  G(room, painter, { t: 'ops', ops: stroke(100) });
  assert.equal(t.canvases.get(t.painters[0]).ops.length, 1);
  assert.equal(painter.all('ops').length, 0, '畫家看不到自己的筆跡（伺服器根本不傳給他）');
  assert.equal(cond.all('ops').length, 1, '指揮者看得到畫布');
  for (const a of audience) assert.equal(a.all('ops').length, 1);
  assert.ok(conns.length === 4 && game.phase === 'paint');
});

test('畫家重連也拿不到自己的畫布；觀眾重連拿得到', async () => {
  const { room, game, painter, audience, t, players } = await play(4);
  G(room, painter, { t: 'ops', ops: stroke(100) });
  const fresh = fakeConn();
  const pm = room.players.get(t.painters[0]);
  pm.conn = fresh;
  game.snapshot(fresh, pm);
  assert.deepEqual(fresh.last('canvas').ops, []);
  const am = room.players.get(t.audience[0]);
  const fresh2 = fakeConn();
  am.conn = fresh2;
  game.snapshot(fresh2, am);
  assert.equal(fresh2.last('canvas').ops.length, 1);
  assert.ok(players && audience);
});

test('簡單模式（sight=see）：state.see 為真；畫家重連只拿回自己的筆跡；預設與夾限', async () => {
  const { BlindPaintGame: BP } = await import('../server/games/blindpaint.mjs');
  assert.equal(BP.defaults.sight, 'blind');
  assert.equal(BP.clean({ sight: 'see' }).sight, 'see');
  assert.equal(BP.clean({ sight: 'x' }).sight, 'blind');
  const { room, game, painter, cond, t } = await play(4, { sight: 'see' });
  assert.equal(painter.last('state').see, true);
  G(room, painter, { t: 'ops', ops: stroke(100) });
  assert.equal(painter.all('ops').length, 0, '本機自己畫，伺服器不回傳');
  const fresh = fakeConn();
  const pm = room.players.get(t.painters[0]);
  pm.conn = fresh;
  game.snapshot(fresh, pm);
  const own = fresh.all('canvas').filter((m) => m.pid === t.painters[0]);
  assert.equal(own.length, 1);
  assert.equal(own[0].ops.length, 1);
  assert.ok(cond);
});

test('預設（blind）：state.see 為 false', async () => {
  const { painter } = await play(4);
  assert.equal(painter.last('state').see, false);
});

test('揭曉：原圖與畫作傳給所有人；評分不能自己這組、1～5 範圍；全員評完計分', async () => {
  const { room, conns, game, cond, painter, audience, t } = await play(4);
  G(room, painter, { t: 'ops', ops: stroke(100) });
  G(room, cond, { t: 'finish' });
  assert.equal(game.phase, 'rate');
  for (const c of conns) { const s = c.last('showoff'); assert.equal(s.image, t.url, '揭曉才傳給所有人'); assert.equal(s.ops.length, 1); }
  G(room, cond, { t: 'rate', stars: 5 });
  G(room, painter, { t: 'rate', stars: 5 });
  assert.equal(t.ballot.count, 0, '這組自己不能評');
  G(room, audience[0], { t: 'rate', stars: 9 });
  G(room, audience[0], { t: 'rate', stars: 0 });
  assert.equal(t.ballot.count, 0, '星數要在 1～5');
  G(room, audience[0], { t: 'rate', stars: 4 });
  assert.equal(game.phase, 'rate');
  G(room, audience[1], { t: 'rate', stars: 3 });
  assert.equal(game.phase, 'result');
  const r = conns[0].last('result');
  assert.equal(r.avg, 3.5);
  assert.deepEqual(r.gain, { conductor: 3.5, painter: 3.5 });
  assert.equal(game.seats.get(t.conductors[0]).score, 3.5);
  assert.equal(game.seats.get(t.painters[0]).score, 3.5);
});

test('檢舉：觀眾才能檢舉、不能重複；過半數才扣指揮者 1 分', async () => {
  const { room, conns, game, cond, painter, audience, t } = await play(5); // 觀眾 3 人，過半 = 2
  G(room, cond, { t: 'report' });
  G(room, painter, { t: 'report' });
  assert.equal(t.reports.size, 0, '指揮者與畫家不能檢舉');
  G(room, audience[0], { t: 'report' });
  G(room, audience[0], { t: 'report' });
  assert.equal(t.reports.size, 1, '不能重複');
  G(room, cond, { t: 'finish' });
  for (const a of audience) G(room, a, { t: 'rate', stars: 4 });
  assert.equal(conns[0].last('result').penalized, false, '1/3 未過半');
  assert.equal(game.seats.get(t.conductors[0]).score, 4);

  const b = await play(5);
  b.audience.slice(0, 2).forEach((a) => G(b.room, a, { t: 'report' }));
  G(b.room, b.cond, { t: 'finish' });
  b.audience.forEach((a) => G(b.room, a, { t: 'rate', stars: 4 }));
  assert.equal(b.conns[0].last('result').penalized, true, '2/3 過半');
  assert.equal(b.game.seats.get(b.t.conductors[0]).score, 3, '指揮者 4 − 1');
  assert.equal(b.game.seats.get(b.t.painters[0]).score, 4, '畫家不受影響');
});

test('每人輪流當一次指揮者，畫家是下一位；跑完到最終排行', async () => {
  const { room, conns, game, players } = await play(3, {});
  const cond = []; const paint = [];
  for (let i = 0; i < 3; i++) {
    const t = game.turn;
    cond.push(t.conductors[0]); paint.push(t.painters[0]);
    assert.notEqual(t.conductors[0], t.painters[0]);
    const ci = players.findIndex((p) => p.id === t.conductors[0]);
    G(room, conns[ci], { t: 'finish' });
    const a = conns[players.findIndex((p) => p.id === t.audience[0])];
    G(room, a, { t: 'rate', stars: 5 });
    assert.equal(game.phase, 'result');
    await sleep(200);
  }
  assert.equal(new Set(cond).size, 3, '每人當一次指揮者');
  assert.equal(game.phase, 'final');
  assert.equal(conns[0].last('final').ranking.length, 3);
  assert.ok(paint.every((p, i) => p !== cond[i]));
});

test('圖庫是空的：不能開始', async () => {
  const empty = mkdtempSync(path.join(tmpdir(), 'partygames-bp-e-'));
  process.env.IMAGES_DIR = empty;
  images.loadImages();
  try {
    const room = new Room('TEST', { ...SLOW });
    rooms.push(room);
    const cs = [fakeConn(), fakeConn(), fakeConn()];
    cs.forEach((c, i) => room.join(c, { nick: 'P' + i }));
    room.handle(cs[0], { t: 'pick', game: 'blindpaint' });
    room.handle(cs[0], { t: 'start' });
    assert.equal(room.phase, 'lobby');
    assert.equal(cs[0].last('error').code, 'NO_IMAGES');
  } finally { process.env.IMAGES_DIR = dir; images.loadImages(); }
});

// ===================== 四種模式與新設定 =====================
const { BlindPaintGame, scoreRace, guessPoints, rankPoints } = await import('../server/games/blindpaint.mjs');
const canvasOps = (t, id) => t.canvases.get(id).ops;

test('設定夾限：模式、評分方式、指揮者看圖、旁觀者看圖', () => {
  const c = BlindPaintGame.clean({ mode: 'race', judge: 'conductor', targetShow: 'always', specSee: 'yes' });
  assert.deepEqual([c.mode, c.judge, c.targetShow, c.specSee], ['race', 'conductor', 'always', 'yes']);
  const d = BlindPaintGame.clean({ mode: 'x', judge: 'x', targetShow: 'x', specSee: 'x' });
  assert.deepEqual([d.mode, d.judge, d.targetShow, d.specSee], ['duo', 'vote', 'peek', 'no']);
  assert.deepEqual(BlindPaintGame.clean({}, c).mode, 'race', '沒傳的欄位沿用舊值');
});

test('純函式計分：猜題越快越高、race 平均與排名分數', () => {
  assert.equal(guessPoints(0), 3);
  assert.equal(guessPoints(1), 1);
  assert.equal(guessPoints(0.5), 2);
  assert.equal(rankPoints(4, 0), 4);
  assert.equal(rankPoints(4, 3), 1);
  assert.deepEqual(scoreRace({ a: 2, b: 0 }, { penalized: false }), { conductor: 1, painters: { a: 2, b: 0 }, mean: 1 });
  assert.equal(scoreRace({ a: 1 }, { penalized: true }).conductor, 0);
});

test('模式②（race）：其餘全部都是畫家；筆跡只給指揮者與旁觀者；畫家互相看不到', async () => {
  const { room, conns, game, cond, t, connOf } = await play(4, { mode: 'race' });
  assert.equal(t.painters.length, 3);
  assert.equal(t.conductors.length, 1);
  const painters = t.painters.map(connOf);
  G(room, painters[0], { t: 'ops', ops: stroke(100) });
  G(room, painters[1], { t: 'ops', ops: stroke(200) });
  assert.equal(canvasOps(t, t.painters[0]).length, 1);
  assert.equal(canvasOps(t, t.painters[1]).length, 1);
  for (const p of painters) assert.equal(p.all('ops').length, 0, '畫家們誰的筆跡都收不到');
  const got = cond.all('ops');
  assert.equal(got.length, 2);
  assert.deepEqual(got.map((m) => m.pid).sort(), [t.painters[0], t.painters[1]].sort(), '指揮者收到的筆跡帶 pid');
  G(room, painters[0], { t: 'finish' });
  assert.equal(game.phase, 'paint', '畫家不能替大家結束');
  G(room, cond, { t: 'finish' });
  assert.equal(game.phase, 'rate');
  assert.equal(t.keys.size, 3);
  assert.ok(conns.every((c) => c.last('showoff').drawings.length === 3));
  assert.ok(!JSON.stringify(conns[0].last('showoff')).includes(t.painters[0]), '揭曉時畫作是匿名代號，不含畫家 id');
});

test('模式②（race，投票）：畫家互投最像、不能投自己、投完結算；指揮者得平均', async () => {
  const { room, conns, game, cond, t, connOf } = await play(4, { mode: 'race', judge: 'vote' });
  G(room, cond, { t: 'finish' });
  const [a, b, c] = t.painters;
  const keyOf = (id) => [...t.keys].find(([, v]) => v === id)[0];
  G(room, connOf(a), { t: 'vote', key: keyOf(a) });
  assert.equal(t.ballot.count, 0, '不能投自己');
  G(room, connOf(a), { t: 'vote', key: keyOf(b) });
  G(room, connOf(b), { t: 'vote', key: keyOf(c) });
  G(room, connOf(c), { t: 'vote', key: keyOf(b) });
  assert.equal(game.phase, 'result');
  const r = conns[0].last('result');
  const pts = Object.fromEntries(r.drawings.map((d) => [d.id, d.pts]));
  assert.deepEqual(pts, { [a]: 0, [b]: 2, [c]: 1 });
  assert.equal(game.seats.get(b).score, 2);
  assert.equal(game.seats.get(t.conductors[0]).score, 1, '指揮者 = 平均 (0+2+1)/3');
});

test('模式②（race，指揮者排名）：必須完整排名；名次分數 n..1', async () => {
  const { room, conns, game, cond, t } = await play(4, { mode: 'race', judge: 'conductor' });
  G(room, cond, { t: 'finish' });
  assert.equal(game.phase, 'rate');
  const keys = [...t.keys.keys()].sort();
  G(room, cond, { t: 'rank', order: keys.slice(0, 2) });
  G(room, cond, { t: 'rank', order: ['A', 'A', 'B'] });
  assert.equal(game.phase, 'rate', '不完整或重複的排名無效');
  G(room, cond, { t: 'rank', order: keys });
  assert.equal(game.phase, 'result');
  keys.forEach((k, i) => assert.equal(game.seats.get(t.keys.get(k)).score, 3 - i));
  assert.equal(game.seats.get(t.conductors[0]).score, 2);
  assert.equal(conns[0].last('result').mode, 'race');
});

test('模式③（guess）：猜題者打字猜；猜對得分、錯的公開、全部猜對提前結束；答案不外洩', async () => {
  const { room, conns, game, cond, painter, t, connOf } = await play(4, { mode: 'guess' });
  const [g1, g2] = t.audience;
  assert.equal(t.audience.length, 2);
  G(room, painter, { t: 'guess', text: t.img.title });
  G(room, cond, { t: 'guess', text: t.img.title });
  assert.equal(t.solved.size, 0, '指揮者與畫家不能猜');
  G(room, connOf(g1), { t: 'guess', text: '完全不對的答案' });
  assert.equal(conns[0].last('guesslog').ok, false);
  assert.equal(conns[0].last('guesslog').text, '完全不對的答案');
  await sleep(320);
  G(room, connOf(g1), { t: 'guess', text: t.img.title });
  assert.ok(t.solved.has(g1));
  assert.equal(conns[0].last('guesslog').ok, true);
  assert.equal(conns[0].last('guesslog').text, undefined, '猜對的訊息不含答案');
  assert.equal(game.phase, 'paint');
  G(room, connOf(g2), { t: 'guess', text: t.img.title });
  assert.equal(game.phase, 'result', '全部猜對就提前結束');
  const r = conns[0].last('result');
  assert.equal(r.mode, 'guess');
  assert.equal(r.rated, 2);
  assert.ok(game.seats.get(g1).score >= 1 && game.seats.get(g1).score <= 3);
  assert.equal(game.seats.get(t.conductors[0]).score, game.seats.get(t.painters[0]).score);
  assert.ok(game.seats.get(t.conductors[0]).score > 0);
});

test('模式④（all）：所有非畫家都是指揮者、都收到目標圖；指揮者打星，大家得平均', async () => {
  const { room, conns, game, t, connOf } = await play(4, { mode: 'all' });
  assert.equal(t.painters.length, 1);
  assert.equal(t.conductors.length, 3);
  for (const id of t.conductors) assert.ok(isTarget(connOf(id), t.url), '每位指揮者都看得到');
  assert.equal(isTarget(connOf(t.painters[0]), t.url), false, '畫家看不到');
  G(room, connOf(t.painters[0]), { t: 'ops', ops: stroke(100) });
  G(room, connOf(t.conductors[0]), { t: 'report' });
  assert.equal(t.reports.size, 0, 'all 模式沒有檢舉');
  G(room, connOf(t.conductors[0]), { t: 'finish' });
  assert.equal(game.phase, 'rate');
  t.conductors.forEach((id, i) => G(room, connOf(id), { t: 'rate', stars: [5, 4, 3][i] }));
  assert.equal(game.phase, 'result');
  assert.equal(conns[0].last('result').avg, 4);
  for (const id of [...t.conductors, ...t.painters]) assert.equal(game.seats.get(id).score, 4);
});

test('指揮者看圖：預設限時偷看，設定 always 就一直看得到', async () => {
  const a = await play(3, {});
  assert.equal(a.cond.last('target').always, false);
  assert.ok(a.cond.last('target').peekMs > 0);
  const b = await play(3, { targetShow: 'always' });
  assert.equal(b.cond.last('target').always, true);
  assert.equal(b.game._stateMsg().keep, true);
});

test('旁觀者看得到題目圖片：預設看不到，設定 yes 才能看；畫家與猜題者永遠看不到', async () => {
  const off = await play(3, {}, 1);
  assert.equal(isTarget(off.conns[3], off.t.url), false);
  const on = await play(3, { specSee: 'yes' }, 1);
  assert.ok(isTarget(on.conns[3], on.t.url), '旁觀者收到');
  assert.equal(on.conns[3].last('target').viewer, true);
  assert.equal(isTarget(on.painter, on.t.url), false, '畫家仍看不到');
  const g = await play(4, { mode: 'guess', specSee: 'yes' }, 1);
  for (const id of g.t.audience) assert.equal(isTarget(g.connOf(id), g.t.url), false, '猜題者看不到');
  assert.ok(isTarget(g.conns[4], g.t.url), '猜題模式的旁觀者可以看');
  const d = await play(4, { mode: 'duo', specSee: 'yes' });
  for (const id of d.t.audience) assert.ok(isTarget(d.connOf(id), d.t.url), '模式①的觀眾也算旁觀者');
});
