// 亂翻台詞：人物名言（猜誰說的）、題目來源設定、同系列限量抽題
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const v = (i) => ({ 2: { chain: [{ lang: 'en', text: `E${i}` }, { lang: 'zh-TW', text: `亂翻${i}` }] } });
const lines = [];
// 魔戒系列：4 句、4 個不同的作品名，同一個 series
['魔戒首部曲', '魔戒二部曲', '魔戒三部曲', '哈比人'].forEach((w, i) => lines.push({ id: `L${i}`, line: `魔戒台詞${i}`, work: w, series: '魔戒', aliases: [], year: 2001, genre: '奇幻', character: null, variants: v(i) }));
// 其他作品：各一句，湊足 9 個作品
for (let i = 0; i < 6; i++) lines.push({ id: `W${i}`, line: `作品台詞${i}`, work: `作品${i}`, aliases: [], year: 2000 + i, genre: '劇情', character: `角色${i}`, variants: v(10 + i) });
// 人物名言：9 位
for (let i = 0; i < 9; i++) lines.push({ id: `P${i}`, line: `名言${i}`, work: `人物${i}`, kind: 'person', aliases: [`別名${i}`], year: 1900 + i, genre: '哲學', character: `身分${i}`, variants: v(20 + i) });

const dir = mkdtempSync(path.join(tmpdir(), 'partygames-mtk-'));
writeFileSync(path.join(dir, 'mistranslate.json'), JSON.stringify({ lines }));
process.env.MISTRANSLATE_FILE = path.join(dir, 'mistranslate.json');
process.env.DUBBING_DIR = mkdtempSync(path.join(tmpdir(), 'partygames-mtk-d-'));
process.env.FFMPEG_PATH = 'ffmpeg-does-not-exist';

const { Room } = await import('../server/room.mjs');
const mt = await import('../server/games/mistranslate.mjs');

const SLOW = { staleMs: 5000, lobbyDropMs: 100, dropMs: 400, answerMs: 60000, hintMs: 60000, turnEndMs: 120 };
const fakeConn = () => ({ sent: [], send(m) { this.sent.push(m.t === 'g' ? { ...m.m, _g: m.g } : m); }, close() {}, last(t) { return [...this.sent].reverse().find((m) => m.t === t); } });
const rooms = [];
after(() => rooms.forEach((r) => r.destroy()));
function play(settings) {
  const room = new Room('TEST', { ...SLOW }); rooms.push(room);
  const c = fakeConn(); room.join(c, { nick: 'Alice' });
  room.handle(c, { t: 'pick', game: 'mistranslate' });
  room.handle(c, { t: 'settings', settings: { rounds: 3, hops: 2, ...settings } });
  room.handle(c, { t: 'start' });
  return { room, c, game: room.game };
}

test('同系列限量：魔戒 4 句只會抽到 2 句；題數不夠才用被擋下的補滿', () => {
  const pool = mt.bank.filter((l) => l.variants['2']);
  for (let i = 0; i < 30; i++) {
    const deck = mt.pickDeck(pool, 10);
    assert.equal(deck.filter((l) => l.series === '魔戒').length, 2);
  }
  assert.equal(mt.pickDeck(pool, pool.length).length, pool.length, '要全部題目時仍會補滿');
  assert.equal(new Set(mt.pickDeck(pool, pool.length).map((l) => l.id)).size, pool.length, '不重複');
});

test('選項只會是同一種：人物題全是人名、作品題不會混入人名', () => {
  const names = new Set(mt.bank.filter((l) => mt.kindOf(l) === 'person').map((l) => l.work));
  for (const l of mt.bank) {
    const c = mt.buildChoices(l);
    assert.equal(c.length, 8);
    assert.ok(c.includes(l.work));
    const personChoices = c.filter((x) => names.has(x)).length;
    assert.equal(personChoices, mt.kindOf(l) === 'person' ? 8 : 0);
  }
});

test('題目來源：只要人物名言時，題目、提示、揭曉都是人物', async () => {
  const { room, c, game } = play({ source: 'person', mode: 'choice' });
  assert.ok(game.deck.every((l) => mt.kindOf(l) === 'person'));
  assert.equal(c.last('q').kind, 'person');
  assert.ok(game._hintList()[0].text.startsWith('領域：'));
  assert.ok(game._hintList()[2].text.startsWith('身分：'));
  room.handle(c, { t: 'g', m: { t: 'ans', choice: game.q.choices.indexOf(game.q.line.work) } });
  assert.equal(c.last('result').ok, true);
  assert.equal(c.last('reveal').kind, 'person');
});

test('題目來源：只要作品台詞；預設 all 兩種都會出現；設定值不合法時回到預設', () => {
  const { game } = play({ source: 'work', rounds: 30 });
  assert.ok(game.deck.every((l) => mt.kindOf(l) === 'work'));
  assert.equal(mt.MistranslateGame.clean({ source: 'bogus' }).source, 'all');
  assert.equal(mt.MistranslateGame.clean({}).source, 'all');
  const all = play({ rounds: 30 }).game.deck;
  assert.ok(all.some((l) => mt.kindOf(l) === 'person') && all.some((l) => mt.kindOf(l) === 'work'));
});

test('info：回報各種類題數，且答案清單帶 kind', () => {
  const info = mt.MistranslateGame.info();
  assert.deepEqual(info.kinds, { work: 10, person: 9 });
  assert.equal(info.works.find((w) => w.name === '人物0').kind, 'person');
});
