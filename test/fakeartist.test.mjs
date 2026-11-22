// 假畫家：計分、身分保密、輪流畫、投票與猜題流程
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.DUBBING_DIR = mkdtempSync(path.join(tmpdir(), 'partygames-fa-'));
process.env.FFMPEG_PATH = 'ffmpeg-does-not-exist';
const { Room } = await import('../server/room.mjs');
const { scoreRound, SCORE } = await import('../server/games/fakeartist.mjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 階段都拉長，由測試手動推進（up / ready / vote）
const SLOW = { staleMs: 5000, lobbyDropMs: 100, dropMs: 400, introMs: 20, turnEndMs: 150, drawMs: 60000, discussMs: 60000, voteMs: 60000, guessMs: 60000 };

function fakeConn() {
  return { sent: [], send(m) { this.sent.push(m.t === 'g' ? { ...m.m, _g: m.g } : m); }, close() { this.closed = true; }, last(t) { return [...this.sent].reverse().find((m) => m.t === t); }, all(t) { return this.sent.filter((m) => m.t === t); } };
}
const G = (room, conn, m) => room.handle(conn, { t: 'g', m });
const rooms = [];
after(() => rooms.forEach((r) => r.destroy())); // 清掉計時器，測試程序才會結束

async function play(n, settings = {}, timing = {}) {
  const room = new Room('TEST', { ...SLOW, ...timing });
  rooms.push(room);
  const conns = []; const players = [];
  for (let i = 0; i < n; i++) {
    const c = fakeConn();
    const r = room.join(c, { nick: 'P' + (i + 1) });
    assert.ok(r.player, r.error && r.error.msg);
    conns.push(c); players.push(r.player);
  }
  room.handle(conns[0], { t: 'pick', game: 'fakeartist' });
  room.handle(conns[0], { t: 'settings', settings: { laps: 1, ...settings } });
  room.handle(conns[0], { t: 'start' });
  const connOf = (id) => conns[players.findIndex((p) => p.id === id)];
  return { room, conns, players, connOf, game: room.game };
}

/** 讓每位畫家依序畫一條線並放手，直到進入討論 */
async function drawAll(ctx) {
  const { room, connOf } = ctx;
  await sleep(60); // 等 intro
  let guard = 0;
  while (room.game.phase === 'draw' && guard++ < 30) {
    const id = room.game.round.drawer;
    const c = connOf(id);
    const x = 100 + guard * 10;
    G(room, c, { t: 'ops', ops: [{ k: 'path', s: 1, pts: [[x, 50], [x + 20, 80]] }] });
    G(room, c, { t: 'up' });
  }
}
const toVote = async (ctx) => {
  await drawAll(ctx);
  assert.equal(ctx.room.game.phase, 'discuss');
  for (const c of ctx.conns) G(ctx.room, c, { t: 'ready' });
  assert.equal(ctx.room.game.phase, 'vote');
};
const fakerId = (ctx) => ctx.room.game.round.faker;

test('計分：抓到猜錯、抓到猜中、沒被抓', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(scoreRound({ faker: 'a', players: ids, caught: true, guessed: false }), { a: 0, b: SCORE.catch, c: SCORE.catch, d: SCORE.catch });
  assert.deepEqual(scoreRound({ faker: 'a', players: ids, caught: true, guessed: true }), { a: SCORE.guessRight, b: 0, c: 0, d: 0 });
  assert.deepEqual(scoreRound({ faker: 'a', players: ids, caught: false, guessed: false }), { a: SCORE.escape, b: 0, c: 0, d: 0 });
  assert.deepEqual([SCORE.catch, SCORE.guessRight, SCORE.escape], [2, 2, 3]);
});

test('人數不足 4 人不能開始', async () => {
  const { room, conns } = await play(3);
  assert.equal(room.phase, 'lobby');
  assert.ok(conns[0].last('error'));
});

test('題目只傳給真畫家，假畫家拿不到', async () => {
  const ctx = await play(4);
  const { room, conns, connOf, game } = ctx;
  assert.equal(room.phase, 'game');
  await sleep(40);
  const word = game.round.word;
  const faker = connOf(fakerId(ctx));
  const fakeRole = faker.last('role');
  assert.equal(fakeRole.faker, true);
  assert.equal(fakeRole.word, null);
  assert.ok(fakeRole.cat);
  const leak = (c) => c.sent.some((m) => m._g === 'fakeartist' && JSON.stringify(m).includes(word));
  assert.equal(leak(faker), false, '假畫家的連線沒有任何含題目的訊息');
  for (const c of conns.filter((x) => x !== faker)) assert.equal(c.last('role').word, word);
  // 狀態廣播不含誰是假畫家
  for (const c of conns) assert.ok(!JSON.stringify(c.last('state')).includes('faker'));
});

test('作畫：只有輪到的人能畫、顏色由伺服器發、一條連續線', async () => {
  const ctx = await play(4);
  const { room, connOf, game, conns } = ctx;
  await sleep(60);
  assert.equal(game.phase, 'draw');
  const drawer = game.round.drawer;
  const other = conns.find((c) => c !== connOf(drawer));
  const before = game.round.ops.length;
  G(room, other, { t: 'ops', ops: [{ k: 'path', s: 1, pts: [[1, 1], [5, 5]] }] });
  assert.equal(game.round.ops.length, before, '沒輪到的人畫不進去');
  const c = connOf(drawer);
  G(room, c, { t: 'ops', ops: [{ k: 'path', s: 1, pts: [[10, 10], [20, 20]], ci: 3, c: '#ff0000' }] });
  assert.equal(game.round.ops.length, 1);
  assert.equal(game.round.ops[0].c, game.round.colors.get(drawer), '用伺服器指定的顏色');
  G(room, c, { t: 'ops', ops: [{ k: 'path', s: 1, pts: [[20, 20], [30, 30]] }] });
  assert.equal(game.round.ops.length, 1, '接得上的合併成同一筆');
  assert.equal(game.round.ops[0].pts.length, 3);
  G(room, c, { t: 'ops', ops: [{ k: 'path', s: 2, pts: [[300, 300], [310, 310]] }] });
  assert.equal(game.round.ops[0].pts.length, 3, '另起一條線被拒絕');
  assert.equal(game.round.ops.length, 1);
  assert.ok(conns.every((x) => x.all('ops').length >= 1 || x === c));
  G(room, c, { t: 'up' });
  assert.notEqual(game.round.drawer, drawer, '放手後換下一位');
});

test('抓到假畫家且猜錯：其他人各 +2；猜中：假畫家 +2', async () => {
  for (const right of [false, true]) {
    const ctx = await play(4, { rounds: 1 });
    const { room, connOf, game, players, conns } = ctx;
    await toVote(ctx);
    const f = fakerId(ctx);
    for (const c of conns) { const me = players[conns.indexOf(c)]; G(room, c, { t: 'vote', target: me.id === f ? players.find((p) => p.id !== f).id : f }); }
    assert.equal(game.phase, 'guess', '全員投完就結算');
    G(room, connOf(game.round.faker), { t: 'guess', text: right ? game.round.word : '完全不對的答案' });
    assert.equal(game.phase, 'reveal');
    const score = (id) => game.seats.get(id).score;
    if (right) { assert.equal(score(f), 2); for (const p of players.filter((p) => p.id !== f)) assert.equal(score(p.id), 0); } else { assert.equal(score(f), 0); for (const p of players.filter((p) => p.id !== f)) assert.equal(score(p.id), 2); }
    const rv = conns[0].last('reveal');
    assert.equal(rv.caught, true);
    assert.equal(rv.guessed, right);
    assert.equal(rv.word, game.round.word);
    assert.ok(rv.ops.length >= 4, '揭曉帶回放資料');
  }
});

test('沒過半數指認、或指認錯人：假畫家 +3', async () => {
  const ctx = await play(4, { rounds: 1 });
  const { room, game, players, conns } = ctx;
  await toVote(ctx);
  const f = fakerId(ctx);
  const others = players.filter((p) => p.id !== f);
  // 3 人指認同一個「無辜的人」→ 過半但抓錯
  const victim = others[0];
  conns.forEach((c, i) => { const me = players[i]; G(room, c, { t: 'vote', target: me.id === victim.id ? f : victim.id }); });
  assert.equal(game.phase, 'reveal');
  assert.equal(game.seats.get(f).score, 3);
  const rv = conns[0].last('reveal');
  assert.equal(rv.caught, false);
  assert.equal(rv.accused.id, victim.id);

  const ctx2 = await play(4, { rounds: 1 });
  await toVote(ctx2);
  const f2 = fakerId(ctx2);
  // 票數分散：每人投不同人，沒有過半
  const ids = ctx2.players.map((p) => p.id);
  ctx2.conns.forEach((c, i) => G(ctx2.room, c, { t: 'vote', target: ids[(i + 1) % 4] }));
  assert.equal(ctx2.room.game.phase, 'reveal');
  assert.equal(ctx2.room.game.seats.get(f2).score, 3, '分散投票 = 假畫家贏');
});

test('投票限制：不能投自己、不能重複投、非選民不能投', async () => {
  const ctx = await play(4, { rounds: 1 });
  const { room, game, players, conns } = ctx;
  await toVote(ctx);
  G(room, conns[0], { t: 'vote', target: players[0].id });
  assert.equal(game.round.ballot.count, 0, '不能投自己');
  G(room, conns[0], { t: 'vote', target: players[1].id });
  G(room, conns[0], { t: 'vote', target: players[2].id });
  assert.equal(game.round.ballot.count, 1, '只算第一票');
  G(room, conns[1], { t: 'vote', target: 'nobody' });
  assert.equal(game.round.ballot.count, 1);
});

test('只有被抓到的假畫家能猜題；每人當一次假畫家並跑完到最終排行', async () => {
  const ctx = await play(4, {}, { turnEndMs: 60 });
  const { room, game, players, conns, connOf } = ctx;
  const fakers = [];
  for (let r = 0; r < 4; r++) {
    await toVote(ctx);
    const f = fakerId(ctx);
    fakers.push(f);
    G(room, connOf(players.find((p) => p.id !== f).id), { t: 'guess', text: game.round.word });
    assert.equal(game.phase, 'vote', '不是假畫家／還沒被抓，猜題無效');
    conns.forEach((c, i) => G(room, c, { t: 'vote', target: players[(i + 1) % 4].id }));
    assert.equal(game.phase, 'reveal');
    await sleep(r < 3 ? 140 : 140);
  }
  assert.equal(new Set(fakers).size, 4, '每人當一次假畫家');
  assert.equal(game.phase, 'final');
  assert.equal(conns[0].last('final').ranking.length, 4);
});

test('重連補發：假畫家重連後仍收不到題目，真畫家收得到', async () => {
  const ctx = await play(4);
  const { room, game, players, connOf } = ctx;
  await sleep(40);
  const f = fakerId(ctx);
  const real = players.find((p) => p.id !== f);
  for (const [id, expectWord] of [[f, false], [real.id, true]]) {
    const fresh = fakeConn();
    const member = room.players.get(id);
    member.conn = fresh; // 重連 = 成員換了一條新連線
    game.snapshot(fresh, member);
    const role = fresh.last('role');
    assert.equal(!!role.word, expectWord);
    assert.ok(fresh.last('canvas'));
  }
  assert.ok(connOf);
});

test('有人離開剩不到 4 人：直接結束', async () => {
  const ctx = await play(4);
  const { room, players, game } = ctx;
  await sleep(40);
  room._remove(players[3].id);
  assert.equal(game.phase, 'final');
});

test('房主可以跳過討論直接投票；其他人不行', async () => {
  const ctx = await play(4);
  await drawAll(ctx);
  assert.equal(ctx.room.game.phase, 'discuss');
  G(ctx.room, ctx.conns[1], { t: 'skipdiscuss' });
  assert.equal(ctx.room.game.phase, 'discuss', '非房主無效');
  G(ctx.room, ctx.conns[0], { t: 'skipdiscuss' });
  assert.equal(ctx.room.game.phase, 'vote');
});
