// 亂翻台詞：計分、提示階梯、選項、模糊比對作答、揭曉翻譯鏈與保密
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// 測試題庫：10 句、5 個作品（每個作品 2 句）、各有 2、3 跳版本
const WORKS = [['星際大戰', '科幻', 1977, '歐比王', ['Star Wars']], ['鐵達尼號', '愛情', 1997, '傑克', []], ['航海王', '動畫', 1999, '魯夫', ['海賊王', 'ONE PIECE']], ['魔戒', '奇幻', 2001, '甘道夫', []], ['玩具總動員', '動畫', 1995, '巴斯光年', []], ['冰雪奇緣', '動畫', 2013, '艾莎', []], ['教父', '劇情', 1972, null, []], ['阿凡達', '科幻', 2009, null, []]];
const lines = WORKS.flatMap(([work, genre, year, character, aliases], i) => [0, 1].map((k) => ({
  id: `m${i}${k}`, line: `原句${work}${k}`, work, aliases, year, genre, character,
  variants: { 2: { chain: [{ lang: 'en', text: `English ${i}${k}` }, { lang: 'zh-TW', text: `亂翻結果${i}${k}二跳` }] }, 3: { chain: [{ lang: 'en', text: `English ${i}${k}` }, { lang: 'ja', text: `日本語${i}${k}` }, { lang: 'zh-TW', text: `亂翻結果${i}${k}三跳` }] } },
})));
const dir = mkdtempSync(path.join(tmpdir(), 'partygames-mt-'));
writeFileSync(path.join(dir, 'mistranslate.json'), JSON.stringify({ lines }));
process.env.MISTRANSLATE_FILE = path.join(dir, 'mistranslate.json');
process.env.DUBBING_DIR = mkdtempSync(path.join(tmpdir(), 'partygames-mt-d-'));
process.env.FFMPEG_PATH = 'ffmpeg-does-not-exist';

const { Room } = await import('../server/room.mjs');
const mt = await import('../server/games/mistranslate.mjs');
const { scoreAnswer, SCORE, buildChoices, HINT_AT } = mt;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SLOW = { staleMs: 5000, lobbyDropMs: 100, dropMs: 400, answerMs: 60000, hintMs: 60000, turnEndMs: 120 };
const G = (room, conn, m) => room.handle(conn, { t: 'g', m });
function fakeConn() {
  return { sent: [], send(m) { this.sent.push(m.t === 'g' ? { ...m.m, _g: m.g } : m); }, close() { this.closed = true; }, last(t) { return [...this.sent].reverse().find((m) => m.t === t); }, all(t) { return this.sent.filter((m) => m.t === t); } };
}
const rooms = [];
after(() => rooms.forEach((r) => r.destroy()));

function play(n, settings = {}, timing = {}) {
  const room = new Room('TEST', { ...SLOW, ...timing });
  rooms.push(room);
  const conns = []; const players = [];
  for (let i = 0; i < n; i++) {
    const c = fakeConn();
    const r = room.join(c, { nick: ['Alice', 'Bob', 'Cara'][i] });
    assert.ok(r.player, r.error && r.error.msg);
    conns.push(c); players.push(r.player);
  }
  room.handle(conns[0], { t: 'pick', game: 'mistranslate' });
  room.handle(conns[0], { t: 'settings', settings: { rounds: 3, hops: 2, ...settings } });
  room.handle(conns[0], { t: 'start' });
  return { room, conns, players, game: room.game };
}
const correctIdx = (game) => game.q.choices.indexOf(game.q.line.work);

test('題庫：載入、各跳數題數、作品清單', () => {
  assert.equal(mt.bank.length, 16);
  const info = mt.MistranslateGame.info();
  assert.equal(info.lines, 16);
  assert.equal(info.hops['2'], 16);
  assert.equal(info.works.length, 8);
  assert.ok(info.works.find((w) => w.name === '航海王').aliases.includes('ONE PIECE'));
});

test('計分：基礎＋速度加成−提示扣分，最少 10 分', () => {
  assert.equal(scoreAnswer({ elapsedMs: 0, windowMs: 30000, hints: 0 }), SCORE.base + SCORE.speed);
  assert.equal(scoreAnswer({ elapsedMs: 30000, windowMs: 30000, hints: 0 }), SCORE.base);
  assert.equal(scoreAnswer({ elapsedMs: 15000, windowMs: 30000, hints: 0 }), SCORE.base + SCORE.speed / 2);
  assert.equal(scoreAnswer({ elapsedMs: 0, windowMs: 30000, hints: 2 }), SCORE.base + SCORE.speed - 2 * SCORE.hintCost);
  assert.equal(scoreAnswer({ elapsedMs: 30000, windowMs: 30000, hints: 9 }), SCORE.min);
  assert.deepEqual(HINT_AT.length, 3);
});

test('8 選 1：恰 8 個不重複選項、含正確答案', () => {
  for (const l of mt.bank.slice(0, 6)) {
    const c = buildChoices(l);
    assert.equal(c.length, 8);
    assert.equal(new Set(c).size, 8);
    assert.ok(c.includes(l.work));
  }
});

test('出題：只顯示最後的亂翻結果；原句、作品名、中間翻譯在揭曉前不外洩', async () => {
  const { room, conns, game } = play(2, { mode: 'typing' });
  assert.equal(room.phase, 'game');
  const q = conns[0].last('q');
  assert.ok(/亂翻結果\d\d二跳/.test(q.text));
  assert.equal(q.choices, null, '打字模式沒有選項');
  const json = JSON.stringify(conns[0].sent.filter((m) => m._g === 'mistranslate'));
  assert.ok(!json.includes(game.q.line.line), '沒有原句');
  assert.ok(!json.includes(game.q.line.work), '沒有作品名');
  assert.ok(!json.includes('English'), '沒有中間翻譯');
  assert.ok(game.q.endsAt > Date.now());
});

test('8 選 1 作答：答對得分、答錯 0 分、只能答一次；全員答完就揭曉', async () => {
  const { room, conns, game, players } = play(2);
  const q = game.q;
  const good = correctIdx(game);
  const bad = (good + 1) % 8;
  G(room, conns[0], { t: 'ans', choice: good });
  const r0 = conns[0].last('result');
  assert.equal(r0.ok, true);
  assert.ok(r0.gain >= SCORE.base && r0.gain <= SCORE.base + SCORE.speed);
  G(room, conns[0], { t: 'ans', choice: bad });
  assert.equal(game.seats.get(players[0].id).score, r0.gain, '不能重複作答');
  assert.equal(game.phase, 'ask');
  G(room, conns[1], { t: 'ans', choice: bad });
  assert.equal(conns[1].last('result').ok, false);
  assert.equal(game.phase, 'reveal', '全員作答完就揭曉');
  const rv = conns[0].last('reveal');
  assert.equal(rv.work, q.line.work);
  assert.equal(rv.line, q.line.line);
  assert.equal(rv.chain[0].text, q.line.line, '翻譯鏈第一個是原句');
  assert.equal(rv.chain.length, 3);
  assert.equal(rv.chain[2].lang, 'zh-TW');
  assert.equal(rv.results.find((x) => x.id === players[1].id).ok, false);
  assert.equal(game.seats.get(players[1].id).score, 0);
});

test('打字作答：別名與模糊比對可得分；答錯最多 3 次', async () => {
  const { room, conns, game, players } = play(2, { mode: 'typing' });
  const work = game.q.line.work;
  G(room, conns[0], { t: 'ans', text: '完全不對' });
  assert.equal(conns[0].last('wrong').left, 2);
  G(room, conns[0], { t: 'ans', text: '還是不對' });
  G(room, conns[0], { t: 'ans', text: work });
  assert.equal(conns[0].last('result').ok, true, '第三次猜中仍算對');
  G(room, conns[1], { t: 'ans', text: 'a' });
  G(room, conns[1], { t: 'ans', text: 'b' });
  G(room, conns[1], { t: 'ans', text: 'c' });
  assert.equal(conns[1].last('result').ok, false, '三次都錯');
  G(room, conns[1], { t: 'ans', text: work });
  assert.equal(game.seats.get(players[1].id).score, 0, '次數用完不能再答');
  assert.equal(game.phase, 'reveal');
});

test('別名：用別名或加了空白標點也算對', async () => {
  for (let i = 0; i < 40; i++) {
    const { room, conns, game } = play(1, { mode: 'typing' });
    if (game.q.line.work !== '航海王') { room.destroy(); continue; }
    G(room, conns[0], { t: 'ans', text: ' one piece！ ' });
    assert.equal(conns[0].last('result').ok, true);
    return;
  }
  // 抽不到航海王的題目（機率極低）也不算失敗
});

test('提示：依序公開 類型 → 年份 → 角色，全房間同步；作答時已公開的提示會扣分', async () => {
  const { room, conns, game } = play(2, {}, { hintMs: 40 });
  assert.equal(game.q.hints.length, 0);
  const until = async (n) => { for (let i = 0; i < 100 && game.q.hints.length < n; i++) await sleep(10); };
  await until(1);
  assert.equal(conns[0].last('hint').kind, 'genre');
  assert.ok(conns[1].last('hint').text.startsWith('類型：') || conns[1].last('hint').text.includes('個字'));
  await until(2);
  assert.equal(conns[0].all('hint')[1].kind, 'year');
  await until(3);
  assert.deepEqual(conns[0].all('hint').map((h) => h.kind), ['genre', 'year', 'character']);
  G(room, conns[0], { t: 'ans', choice: correctIdx(game) });
  const r = conns[0].last('result');
  assert.equal(r.hints, 3);
  assert.ok(r.gain <= SCORE.base + SCORE.speed - 3 * SCORE.hintCost);
  assert.ok(r.gain >= SCORE.min);
});

test('時間到自動揭曉；沒作答的人 0 分；重連補發題目與自己的結果', async () => {
  const { room, conns, game, players } = play(2, {}, { answerMs: 80, hintMs: 5000 });
  G(room, conns[0], { t: 'ans', choice: correctIdx(game) });
  const member = room.players.get(players[0].id);
  const fresh = fakeConn(); member.conn = fresh; game.snapshot(fresh, member);
  assert.ok(fresh.last('q'));
  assert.equal(fresh.last('result').ok, true);
  await sleep(150);
  assert.equal(game.phase, 'reveal');
  const rv = conns[1].last('reveal');
  assert.equal(rv.results.find((x) => x.id === players[1].id).answered, false);
  assert.equal(game.seats.get(players[1].id).score, 0);
});

test('單人也能玩：跑完全部題數到最終排行', async () => {
  const { room, conns, game } = play(1, { rounds: 3 }, { turnEndMs: 60 });
  for (let i = 0; i < 3; i++) {
    G(room, conns[0], { t: 'ans', choice: correctIdx(game) });
    assert.equal(game.phase, 'reveal');
    await sleep(120);
  }
  assert.equal(game.phase, 'final');
  const f = conns[0].last('final');
  assert.equal(f.ranking.length, 1);
  assert.ok(f.ranking[0].score >= 3 * SCORE.min);
  assert.equal(f.ranking[0].correct, 3);
});

test('難度＝翻譯跳數：3 跳顯示 3 跳版本；題庫沒有該跳數時不能開始', async () => {
  const { conns } = play(1, { hops: 3 });
  assert.ok(/三跳/.test(conns[0].last('q').text));
  assert.equal(conns[0].last('q').hops, 3);
  const room = new Room('TEST', { ...SLOW });
  rooms.push(room);
  const c = fakeConn(); room.join(c, { nick: 'X' });
  room.handle(c, { t: 'pick', game: 'mistranslate' });
  room.handle(c, { t: 'settings', settings: { hops: 5 } });
  room.handle(c, { t: 'start' });
  assert.equal(room.phase, 'lobby');
  assert.equal(c.last('error').code, 'EMPTY');
});
