// 玩家回報有問題的歌曲：回報後暫停出題，清單存 data/song-reports.json 供事後人工審查
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';

/** { [題目 id]: { ytId, title, work, cat, video, count, first, last } } */
let reports = {};
let file = null; // 只有直接執行 server.mjs 時才設定，測試不會寫到檔案

export function loadReports(f) {
  file = f;
  try { reports = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}; } catch (e) {
    console.error('讀取回報清單失敗', e.message);
    file = null; // 檔案壞掉時不要覆寫它
  }
  return Object.keys(reports).length;
}

function save() {
  if (!file) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file + '.tmp', JSON.stringify(reports, null, 1));
    renameSync(file + '.tmp', file);
  } catch (e) { console.error('寫入回報清單失敗', e.message); }
}

/** 暫停出題中？換過影片（ytId 不同）就自動恢復出題。審完要恢復原影片：停掉伺服器、刪掉該筆、再啟動 */
export const isReported = (q) => reports[q.id]?.ytId === q.ytId;

export function addReport(q, cat) {
  const now = new Date().toISOString();
  const old = isReported(q) ? reports[q.id] : null;
  const a = q.answer || {};
  reports[q.id] = { ytId: q.ytId, title: a.title, work: a.work, cat, video: q.video, count: (old?.count || 0) + 1, first: old?.first || now, last: now };
  save();
}

/** { [id]: ytId }：給單人模式過濾用 */
export const reportedMap = () => Object.fromEntries(Object.entries(reports).map(([id, r]) => [id, r.ytId]));

export const resetReports = () => { reports = {}; file = null; };

// 公開的 HTTP 回報端點沒有身分驗證：限制總量，避免有人把整個題庫灌成停用
const recent = [];
export function allowHttpReport(now = Date.now()) {
  while (recent.length && now - recent[0] > 10 * 60 * 1000) recent.shift();
  if (recent.length >= 30) return false;
  recent.push(now);
  return true;
}
