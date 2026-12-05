// 歌曲回報：回報後暫停出題、換影片後恢復、HTTP 端點有總量限制
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addReport, addNameReport, isReported, reportedMap, resetReports, allowHttpReport } from '../server/reports.mjs';
import { bank, browseBank } from '../server/bank.mjs';

test('回報後暫停出題、搜尋不到；換影片後自動恢復', () => {
  resetReports();
  const q = bank.anime[0];
  const total = () => browseBank({ cats: ['anime'] }).total;
  const before = total();
  addReport(q, 'anime');
  assert.equal(isReported(q), true);
  assert.equal(reportedMap()[q.id], q.ytId);
  assert.equal(total(), before - 1);
  assert.equal(isReported({ ...q, ytId: 'xxxxxxxxxxx' }), false);
  resetReports();
});

test('譯名回報只記錄，歌曲照常出題', () => {
  resetReports();
  const q = bank.anime[0];
  addNameReport(q, 'anime');
  assert.equal(isReported(q), false);
  assert.deepEqual(reportedMap(), {});
  resetReports();
});

test('HTTP 回報有總量限制，十分鐘後恢復', () => {
  for (let i = 0; i < 30; i++) assert.equal(allowHttpReport(1000), true);
  assert.equal(allowHttpReport(1000), false);
  assert.equal(allowHttpReport(1000 + 11 * 60 * 1000), true);
});
