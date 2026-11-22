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

async function play(n, settings = {}) {
  const room = new Room('TEST', { ...SLOW });
  rooms.push(room);
  const conns = []; const players = [];
  for (let i = 0; i < n; i++) {
    const c = fakeConn();
    const r = room.join(c, { nick: ['Alice', 'Bob', 'Cara', 'Dave', 'Erin'][i] });
    assert.ok(r.player, r.error && r.error.msg);
    conns.push(c); players.push(r.player);
  }
  room.handle(conns[0], { t: 'pick', game: 'blindpaint' });
  room.handle(conns[0], { t: 'settings', settings: { level: 'mixed', ...settings } });
  room.handle(conns[0], { t: 'start' });
  await sleep(60);
  const game = room.game;
  const connOf = (id) => conns[players.findIndex((p) => p.id === id)];
  const t = game.turn;
  return { room, conns, players, game, t, connOf, cond: connOf(t.conductor), painter: connOf(t.painter), audience: t.audience.map(connOf) };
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
  assert.equal(t.ops.length, 0, '指揮者不能畫');
  G(room, painter, { t: 'ops', ops: stroke(100) });
  assert.equal(t.ops.length, 1);
  assert.equal(painter.all('ops').length, 0, '畫家看不到自己的筆跡（伺服器根本不傳給他）');
  assert.equal(cond.all('ops').length, 1, '指揮者看得到畫布');
  for (const a of audience) assert.equal(a.all('ops').length, 1);
  assert.ok(conns.length === 4 && game.phase === 'paint');
});

test('畫家重連也拿不到自己的畫布；觀眾重連拿得到', async () => {
  const { room, game, painter, audience, t, players } = await play(4);
  G(room, painter, { t: 'ops', ops: stroke(100) });
  const fresh = fakeConn();
  const pm = room.players.get(t.painter);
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
  assert.equal(game.seats.get(t.conductor).score, 3.5);
  assert.equal(game.seats.get(t.painter).score, 3.5);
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
  assert.equal(game.seats.get(t.conductor).score, 4);

  const b = await play(5);
  b.audience.slice(0, 2).forEach((a) => G(b.room, a, { t: 'report' }));
  G(b.room, b.cond, { t: 'finish' });
  b.audience.forEach((a) => G(b.room, a, { t: 'rate', stars: 4 }));
  assert.equal(b.conns[0].last('result').penalized, true, '2/3 過半');
  assert.equal(b.game.seats.get(b.t.conductor).score, 3, '指揮者 4 − 1');
  assert.equal(b.game.seats.get(b.t.painter).score, 4, '畫家不受影響');
});

test('每人輪流當一次指揮者，畫家是下一位；跑完到最終排行', async () => {
  const { room, conns, game, players } = await play(3, {});
  const cond = []; const paint = [];
  for (let i = 0; i < 3; i++) {
    const t = game.turn;
    cond.push(t.conductor); paint.push(t.painter);
    assert.notEqual(t.conductor, t.painter);
    const ci = players.findIndex((p) => p.id === t.conductor);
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
