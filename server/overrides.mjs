// 人工調整（後台設定）：目前只有「難易度」。存在 data/admin-overrides.json（會進 git，換機器也不會掉）。
// 鍵格式 `<類型>:<編號>`：song:<題目編號>、draw:<題目詞>、image:<圖片編號>、mistranslate:<台詞編號>。
// 各題庫載入時用 getOverride 把它套上去；後台改動時即時寫檔。
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const overridesFile = () => process.env.ADMIN_OVERRIDES_FILE || path.join(ROOT, 'data', 'admin-overrides.json');

/** @type {Record<string, {difficulty?: number}>|null} */
let data = null;

function load() {
  if (data) return data;
  data = {};
  try {
    const f = overridesFile();
    if (existsSync(f)) {
      const j = JSON.parse(readFileSync(f, 'utf8'));
      for (const [k, v] of Object.entries(j.overrides || {})) if (v && [1, 2, 3].includes(v.difficulty)) data[k] = { difficulty: v.difficulty };
    }
  } catch (e) { console.error('讀取人工調整失敗（忽略）', e.message); }
  return data;
}

/** 測試用／SIGHUP：丟掉快取，下次重新讀檔 */
export function reloadOverrides() { data = null; }
export const getOverride = (key) => load()[key] || null;
export const allOverrides = () => load();

/** 設定（或用 null 清除）某一項的難度（1～3）。回傳實際生效的值；非法值丟錯 */
export function setDifficulty(key, difficulty) {
  if (typeof key !== 'string' || !/^[a-z]+:.{1,120}$/.test(key)) throw new Error('壞的鍵');
  const d = load();
  if (difficulty === null) delete d[key];
  else if ([1, 2, 3].includes(difficulty)) d[key] = { difficulty };
  else throw new Error('難度只能是 1、2、3');
  const f = overridesFile();
  mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.tmp`;
  writeFileSync(tmp, JSON.stringify({ overrides: d }, null, 1));
  renameSync(tmp, f);
  return difficulty;
}
