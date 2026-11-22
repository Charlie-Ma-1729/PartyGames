// 共用基礎：模糊比對、投票統計、自由筆畫驗證
import test from 'node:test';
import assert from 'node:assert/strict';
import { norm, editDistance, bigramDice, matches } from '../server/fuzzy.mjs';
import { Ballot, isMajority } from '../server/games/votes.mjs';
import { sanitizeStroke, sanitizeBatch, logOp, newStroke, COLORS, WIDTHS } from '../js/games/common/strokes.js';

test('fuzzy：正規化與編輯距離', () => {
  assert.equal(norm(' 你 好，Ｗorld！ '), '你好world');
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('', '貓'), 1);
  assert.equal(editDistance('進擊的巨人', '進擊的巨人'), 0);
});

test('fuzzy：bigramDice 相似度', () => {
  assert.equal(bigramDice('我是你爸爸', '我是你爸爸！'), 1);
  assert.ok(bigramDice('我是你爸爸', '我是你的爸爸') > 0.5);
  assert.ok(bigramDice('我是你爸爸', '天氣真好呢') < 0.15);
  assert.equal(bigramDice('', ''), 1);
  assert.equal(bigramDice('a', ''), 0);
});

test('fuzzy：matches 含別名、短詞不容錯字、長詞容許 1 字', () => {
  assert.ok(matches('腳踏車', ['腳踏車', '單車']));
  assert.ok(matches('單車', ['腳踏車', '單車']));
  assert.ok(!matches('貓咪', ['貓']), '短答案不能亂湊');
  assert.ok(!matches('狗', ['貓']));
  assert.ok(matches('進擊的巨', ['進擊的巨人']), '5 字容許 1 字誤差');
  assert.ok(matches('Spirited Awy', ['Spirited Away']), '英文錯一個字母');
  assert.ok(!matches('進擊', ['進擊的巨人']));
  assert.ok(!matches('', ['貓']));
});

test('votes：一人一票、不能投自己、排除名單、統計與過半', () => {
  const b = new Ballot({ voters: ['a', 'b', 'c'], targets: ['a', 'b', 'c'] });
  assert.equal(b.cast('a', 'a'), false, '不能投自己');
  assert.equal(b.cast('a', 'b'), true);
  assert.equal(b.cast('a', 'c'), false, '不能重複投');
  assert.equal(b.cast('x', 'b'), false, '沒資格');
  assert.equal(b.cast('b', 'zzz'), false, '對象不存在');
  assert.equal(b.cast('c', 'b'), true);
  assert.deepEqual([...b.tally()], [['a', 0], ['b', 2], ['c', 0]]);
  assert.deepEqual(b.leaders(), ['b']);
  assert.equal(b.done, false);
  b.drop('b');
  assert.equal(b.total, 2);
  assert.equal(b.count, 2);
  assert.ok(isMajority(2, 3) && !isMajority(1, 2) && !isMajority(0, 0));
});

test('votes：星等範圍與平均', () => {
  const b = new Ballot({ voters: ['a', 'b', 'c'], min: 1, max: 5 });
  assert.equal(b.cast('a', 0), false);
  assert.equal(b.cast('a', 6), false);
  assert.equal(b.cast('a', 'x'), false);
  assert.equal(b.cast('a', 4), true);
  assert.equal(b.cast('b', 5), true);
  assert.equal(b.average(), 4.5);
  assert.equal(new Ballot({ voters: ['a'], min: 1, max: 5 }).average(), null);
});

test('strokes：座標夾限、顏色由伺服器決定、壞資料被拒', () => {
  let r = sanitizeStroke({ k: 'path', s: 1, pts: [[-5, 9999], [10, 10]], ci: 2, w: 8 });
  assert.deepEqual(r.op.pts[0], [0, 600]);
  assert.equal(r.op.c, COLORS[2]);
  r = sanitizeStroke({ k: 'path', s: 1, pts: [[1, 1]], ci: 2, c: '#ff0000' }, { color: '#2a9d8f' });
  assert.equal(r.op.c, '#2a9d8f', '指定顏色時忽略用戶端');
  assert.equal(sanitizeStroke({ k: 'path', s: 1, pts: [['x', 1]] }).op, null);
  assert.equal(sanitizeStroke({ k: 'circle' }).op, null);
  assert.equal(sanitizeStroke(null).op, null);
  assert.ok(WIDTHS.includes(sanitizeStroke({ k: 'path', s: 1, pts: [[1, 1]], w: 999 }).op.w), '粗細只能是預設值');
  const big = Array.from({ length: 200 }, (_, i) => [i, i]);
  assert.equal(sanitizeStroke({ k: 'path', s: 1, pts: big }).op.pts.length, 60, '一段最多 60 點');
});

test('strokes：clear 只有允許時才收', () => {
  assert.equal(sanitizeStroke({ k: 'clear' }).op, null);
  assert.deepEqual(sanitizeStroke({ k: 'clear' }, { allowClear: true }).op, { k: 'clear' });
});

test('strokes：continuous 模式只准一條接得上的線', () => {
  const opt = { continuous: true, color: '#111111' };
  let st = newStroke();
  let r = sanitizeStroke({ k: 'path', s: 1, pts: [[10, 10], [20, 20]] }, opt, st);
  assert.ok(r.op); st = r.stroke;
  r = sanitizeStroke({ k: 'path', s: 1, pts: [[20, 20], [30, 30]] }, opt, st);
  assert.ok(r.op, '接得上的段落可以'); st = r.stroke;
  assert.equal(sanitizeStroke({ k: 'path', s: 1, pts: [[300, 300], [310, 310]] }, opt, st).op, null, '接不上 = 另一條線');
  assert.equal(sanitizeStroke({ k: 'path', s: 2, pts: [[30, 30], [40, 40]] }, opt, st).op, null, '換筆畫編號 = 另一條線');
});

test('strokes：sanitizeBatch 與 logOp 合併同一筆、clear 清空、上限', () => {
  const { ops, rejected } = sanitizeBatch([
    { k: 'path', s: 1, pts: [[1, 1], [2, 2]] },
    { k: 'path', s: 1, pts: [[2, 2], [3, 3]] },
    { bad: true },
  ]);
  assert.equal(ops.length, 2);
  assert.equal(rejected, 1);
  const log = [];
  for (const op of ops) assert.ok(logOp(log, op));
  assert.equal(log.length, 1, '接得上的同一筆合併');
  assert.equal(log[0].pts.length, 3);
  logOp(log, { k: 'clear' });
  assert.equal(log.length, 0);
  const small = [];
  assert.ok(logOp(small, { k: 'path', s: 1, pts: [[1, 1]], c: '#111', w: 4 }, 1));
  assert.equal(logOp(small, { k: 'path', s: 2, pts: [[9, 9]], c: '#111', w: 4 }, 1), false, '超過上限丟掉');
});
