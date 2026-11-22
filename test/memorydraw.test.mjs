// 記憶重畫：計分、畫布保密（投票前不轉發）、匿名並排、投票限制與流程
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// 測試用圖庫：6 張 1x1 PNG，來自 3 個作品
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const dir = mkdtempSync(path.join(tmpdir(), 'partygames-md-'));
const fixture = ['A', 'B', 'C'].flatMap((w, i) => [1, 2].map((d) => ({ id: `${w}${d}`, title: `作品${w}`, alias: [], character: `角色${w}${d}`, kind: 'character', file: `${w}${d}.png`, w: 1, h: 1, difficulty: d, source: 'test' })));
for (const f of fixture) writeFileSync(path.join(dir, f.file), PNG);
writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ images: fixture }));
process.env.CARTOONS_DIR = path.join(tmpdir(), 'partygames-no-cartoons'); // 不要載入真實的卡通圖
process.env.ICONS_DIR = path.join(tmpdir(), 'partygames-no-icons'); // 不要載入真實的簡單卡通
process.env.IMAGES_DIR = dir;
process.env.DUBBING_DIR = mkdtempSync(path.join(tmpdir(), 'partygames-md-d-'));
process.env.FFMPEG_PATH = 'ffmpeg-does-not-exist';

const { Room } = await import('../server/room.mjs');
const { scoreVotes, POINTS } = await import('../server/games/memorydraw.mjs');
const images = await import('../server/images.mjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SLOW = { staleMs: 5000, lobbyDropMs: 100, dropMs: 400, showMs: 20, drawMs: 60000, graceMs: 10, voteMs: 60000, turnEndMs: 120 };
const G = (room, conn, m) => room.handle(conn, { t: 'g', m });
function fakeConn() {
  return { sent: [], send(m) { this.sent.push(m.t === 'g' ? { ...m.m, _g: m.g } : m); }, close() { this.closed = true; }, last(t) { return [...this.sent].reverse().find((m) => m.t === t); }, all(t) { return this.sent.filter((m) => m.t === t); } };
}
const rooms = [];
after(() => rooms.forEach((r) => r.destroy()));

async function play(n, settings = {}, timing = {}) {
  const room = new Room('TEST', { ...SLOW, ...timing });
  rooms.push(room);
  const conns = []; const players = [];
  const names = ['Alice', 'Bob', 'Cara', 'Dave', 'Erin'];
  for (let i = 0; i < n; i++) {
    const c = fakeConn();
    const r = room.join(c, { nick: names[i] });
    assert.ok(r.player, r.error && r.error.msg);
    conns.push(c); players.push(r.player);
  }
  room.handle(conns[0], { t: 'pick', game: 'memorydraw' });
  room.handle(conns[0], { t: 'settings', settings: { rounds: 2, ...settings } });
  room.handle(conns[0], { t: 'start' });
  await sleep(60); // show → draw
  return { room, conns, players, game: room.game };
}
const stroke = (x) => [{ k: 'path', s: 1, pts: [[x, 10], [x + 30, 40]], ci: 1, w: 8 }];

test('計分：最像最高票 +3（平票皆是）、其餘每票 +1 上限 2、最爆笑 +1', () => {
  assert.deepEqual(scoreVotes({ a: 3, b: 1, c: 0 }, { a: 0, b: 2, c: 0 }), { a: 3, b: 2, c: 0 });
  assert.deepEqual(scoreVotes({ a: 2, b: 2, c: 1 }, {}), { a: 3, b: 3, c: 1 }, '平票皆 +3');
  assert.equal(scoreVotes({ a: 5, b: 4 }, {}).b, POINTS.perVoteCap, '其餘每票 +1 上限 2');
  assert.deepEqual(scoreVotes({ a: 0, b: 0 }, { a: 0, b: 0 }), { a: 0, b: 0 }, '沒人得票沒人得分');
  assert.deepEqual(scoreVotes(new Map([['a', 1]]), new Map([['a', 1], ['b', 1]])), { a: 4, b: 1 }, '可吃兩個獎，爆笑平票皆 +1');
});

test('圖庫：依難度抽圖、盡量來自不同作品、不重複', () => {
  assert.equal(images.images.length, 6);
  const mixed = images.pickImages(3, 'mixed');
  assert.equal(new Set(mixed.map((i) => i.title)).size, 3, '先湊不同作品');
  assert.equal(new Set(mixed.map((i) => i.id)).size, 3);
  assert.ok(images.pickImages(10, 'easy').every((i) => i.difficulty === 1));
  assert.equal(images.pickImages(10, 'hard').length, 0, '沒有難度 3 的圖');
  assert.ok(images.dataUrl(images.images[0]).startsWith('data:image/png;base64,'));
});

test('開始：所有人看到原圖；畫的時候別人的畫布不會被轉發', async () => {
  const { room, conns, game } = await play(3);
  assert.equal(room.phase, 'game');
  for (const c of conns) assert.ok(c.last('show').image.startsWith('data:image/'), '大家都收到原圖');
  assert.equal(game.phase, 'draw');
  G(room, conns[0], { t: 'ops', ops: stroke(100) });
  G(room, conns[1], { t: 'ops', ops: stroke(200) });
  assert.equal(game.seats.get(room.players.keys().next().value).ops.length, 1);
  for (const c of conns) assert.equal(c.all('ops').length, 0, '投票前沒有人收到任何筆畫');
  for (const c of conns) assert.equal(c.last('gallery'), undefined);
});

test('全員按「畫好了」提早進入投票；匿名並排不含作者資訊；畫完後不能再畫', async () => {
  const { room, conns, players, game } = await play(3);
  G(room, conns[0], { t: 'ops', ops: stroke(100) });
  G(room, conns[1], { t: 'ops', ops: stroke(200) });
  for (const c of conns) G(room, c, { t: 'done' });
  assert.equal(game.phase, 'vote');
  const gal = conns[2].last('gallery');
  assert.equal(gal.items.length, 3);
  assert.deepEqual(gal.items.map((i) => i.key).sort(), ['A', 'B', 'C']);
  const json = JSON.stringify(gal);
  for (const p of players) { assert.ok(!json.includes(p.id), '不含作者 id'); }
  for (const nick of ['Alice', 'Bob', 'Cara']) assert.ok(!json.includes(nick), '不含暱稱');
  assert.equal(gal.items.filter((i) => i.ops.length).length, 2, '有畫的兩張帶筆畫，空白的一張是空的');
  G(room, conns[0], { t: 'ops', ops: stroke(300) });
  assert.equal(game.seats.get(players[0].id).ops.length, 1, '已經進入投票，畫不進去');
});

test('投票：最像必選且不能投自己、爆笑可略過、不能重複；全員投完揭曉並計分', async () => {
  const { room, conns, players, game } = await play(3, { rounds: 1 });
  for (const c of conns) G(room, c, { t: 'done' });
  const r = game.round;
  const keyOf = (i) => r.keyOf.get(players[i].id);
  G(room, conns[0], { t: 'vote', best: keyOf(0) });
  assert.equal(r.best.count, 0, '不能投自己');
  G(room, conns[0], { t: 'vote', best: 'Z' });
  assert.equal(r.best.count, 0, '不存在的代號');
  G(room, conns[0], { t: 'vote', funny: keyOf(1) });
  assert.equal(r.best.count, 0, '最像是必選');
  G(room, conns[0], { t: 'vote', best: keyOf(1), funny: keyOf(0) });
  assert.equal(r.best.count, 1);
  assert.equal(r.funny.count, 0, '爆笑也不能投自己');
  G(room, conns[0], { t: 'vote', best: keyOf(2) });
  assert.equal(r.best.votes.get(players[0].id), players[1].id, '只算第一次');
  G(room, conns[1], { t: 'vote', best: keyOf(2), funny: keyOf(0) });
  G(room, conns[2], { t: 'vote', best: keyOf(1) });
  assert.equal(game.phase, 'reveal');
  const rv = conns[0].last('reveal');
  const by = Object.fromEntries(rv.items.map((i) => [i.nick, i]));
  assert.equal(by.Bob.best, 2); assert.equal(by.Bob.gain, 3, 'Bob 最像 +3');
  assert.equal(by.Cara.best, 1); assert.equal(by.Cara.gain, 1, 'Cara 一票 +1');
  assert.equal(by.Alice.funny, 1); assert.equal(by.Alice.gain, 1, 'Alice 最爆笑 +1');
  assert.equal(game.seats.get(players[1].id).score, 3);
  assert.equal(rv.title.startsWith('作品'), true);
});

test('跑完全部回合到最終排行；每回合換不同的圖', async () => {
  const { room, conns, game } = await play(2, { rounds: 2 });
  const seen = [];
  for (let i = 0; i < 2; i++) {
    seen.push(game.round.img.id);
    for (const c of conns) G(room, c, { t: 'done' });
    const r = game.round;
    const ids = [...r.keyOf.keys()];
    G(room, conns[0], { t: 'vote', best: r.keyOf.get(ids.find((id) => id !== room.players.keys().next().value)) });
    G(room, conns[1], { t: 'vote', best: r.keyOf.get(room.players.keys().next().value) });
    assert.equal(game.phase, 'reveal');
    await sleep(200);
  }
  assert.equal(new Set(seen).size, 2);
  assert.equal(game.phase, 'final');
  assert.equal(conns[0].last('final').ranking.length, 2);
});

test('投票階段重連：補發匿名並排與自己的投票', async () => {
  const { room, conns, players, game } = await play(3, { rounds: 1 });
  for (const c of conns) G(room, c, { t: 'done' });
  const r = game.round;
  G(room, conns[0], { t: 'vote', best: r.keyOf.get(players[1].id) });
  const member = room.players.get(players[0].id);
  const fresh = fakeConn();
  member.conn = fresh;
  game.snapshot(fresh, member);
  assert.equal(fresh.last('gallery').items.length, 3);
  assert.equal(fresh.last('myvote').best, r.keyOf.get(players[1].id));
});

test('圖庫是空的：不能開始', async () => {
  const empty = mkdtempSync(path.join(tmpdir(), 'partygames-md-e-'));
  mkdirSync(empty, { recursive: true });
  process.env.IMAGES_DIR = empty;
  images.loadImages();
  try {
    const { room, conns } = await play(2);
    assert.equal(room.phase, 'lobby');
    assert.equal(conns[0].last('error').code, 'NO_IMAGES');
  } finally {
    process.env.IMAGES_DIR = dir;
    images.loadImages();
  }
});
