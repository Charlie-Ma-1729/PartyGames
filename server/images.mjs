// 圖庫（盲畫指揮、記憶重畫的目標圖）：讀 data/images/index.json（由 scripts/fetch-images.mjs 產生）。
// 圖片不走靜態路由（避免提前被下載），由遊戲經 WebSocket 以 data URL 只傳給有權限的人。
// 環境變數 IMAGES_DIR 可換資料夾（測試用）。
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './bank.mjs';
import { shuffle } from './protocol.mjs';

export const imageDir = () => process.env.IMAGES_DIR || path.join(ROOT, 'data', 'images');

/** [{ id, title, alias, character, kind, file, w, h, difficulty(1簡化 2一般 3複雜), source }] */
export let images = [];
const cache = new Map();

export function loadImages() {
  cache.clear();
  const dir = imageDir();
  const file = path.join(dir, 'index.json');
  let list = [];
  try {
    if (existsSync(file)) {
      const j = JSON.parse(readFileSync(file, 'utf8'));
      list = (j.images || []).filter((i) => i && i.id && i.file && existsSync(path.join(dir, i.file)));
    }
  } catch (e) { console.error('讀取圖庫失敗', e.message); }
  images = list;
  return images.length;
}
loadImages();
process.on('SIGHUP', () => { try { loadImages(); } catch (e) { console.error(e); } });

/** 難度設定 → 會抽哪些難度等級 */
export const LEVELS = { easy: [1], normal: [2], hard: [3], mixed: [1, 2, 3] };

export const imageById = (id) => images.find((i) => i.id === id) || null;

/** 這個難度設定有幾張圖 */
export const poolSize = (level) => images.filter((i) => (LEVELS[level] || LEVELS.mixed).includes(i.difficulty)).length;

/**
 * 抽 n 張圖（不重複；盡量來自不同作品）。exclude = 已經用過的 id。
 * 圖不夠就少給（呼叫端要處理）。
 */
export function pickImages(n, level = 'mixed', exclude = []) {
  const lv = LEVELS[level] || LEVELS.mixed;
  const skip = new Set(exclude);
  const pool = shuffle(images.filter((i) => lv.includes(i.difficulty) && !skip.has(i.id)));
  const out = []; const works = new Set(); const rest = [];
  for (const i of pool) { if (out.length < n && !works.has(i.title)) { works.add(i.title); out.push(i); } else rest.push(i); }
  for (const i of rest) { if (out.length >= n) break; out.push(i); }
  return out;
}

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
/** 讀圖並轉成 data URL（有快取）。找不到回傳 null */
export function dataUrl(img) {
  if (!img) return null;
  if (cache.has(img.id)) return cache.get(img.id);
  try {
    const f = path.join(imageDir(), img.file);
    const url = `data:${MIME[path.extname(f).toLowerCase()] || 'image/jpeg'};base64,${readFileSync(f).toString('base64')}`;
    if (cache.size > 300) cache.clear();
    cache.set(img.id, url);
    return url;
  } catch { return null; }
}

export const imageInfo = () => ({ total: images.length, easy: poolSize('easy'), normal: poolSize('normal'), hard: poolSize('hard') });
