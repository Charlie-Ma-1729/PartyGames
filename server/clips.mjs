// 配音大師的 YouTube 片段庫：不存影片，只存「哪支影片、從幾秒到幾秒」。
// 資料放在 <DUBBING_DIR>/clips.json（要進 git 備份的話它不在被忽略的 videos/ 底下）。
// API：GET /api/dubbing/clips（誰都能看）、POST /api/dubbing/clips（房間成員新增）、POST /api/dubbing/clips/delete（房主刪除）
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DUB_BASE } from './media.mjs';
import { cleanId, normCode } from './protocol.mjs';
import { extractYtId, makeClipRef, parseClipRef } from '../js/games/dubbing/clipref.js';

const FILE = path.join(DUB_BASE, 'clips.json');
const MAX_CLIPS = 1000;
const MAX_TAGS = 5;
const TAG_LEN = 12;
const TITLE_LEN = 80;

/** @type {Map<string, {ref:string,title:string,tags:string[],addedAt:number}>|null} */
let lib = null;

function load() {
  if (lib) return lib;
  lib = new Map();
  try {
    const j = JSON.parse(readFileSync(FILE, 'utf8'));
    for (const c of Array.isArray(j.clips) ? j.clips : []) {
      if (c && parseClipRef(c.ref)) lib.set(c.ref, { ref: c.ref, title: cleanTitle(c.title), tags: cleanTags(c.tags), addedAt: Number(c.addedAt) || 0 });
    }
  } catch { /* 沒有檔案或壞掉：當作空的片段庫 */ }
  return lib;
}

function save() {
  const tmp = `${FILE}.part`;
  writeFileSync(tmp, JSON.stringify({ clips: [...load().values()] }, null, 2));
  renameSync(tmp, FILE);
}

/** 測試用：丟掉記憶體快取，下次重新讀檔 */
export function resetClipLibrary() { lib = null; }

const cleanTitle = (v) => (typeof v === 'string' ? [...v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim()].slice(0, TITLE_LEN).join('') : '');
export function cleanTags(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,，、\s]+/) : [];
  const out = [];
  for (const t of list) {
    const s = typeof t === 'string' ? [...t.replace(/[\u0000-\u001f\u007f<>#]/g, '').trim()].slice(0, TAG_LEN).join('') : '';
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

const view = (c) => ({ ...c, ...parseClipRef(c.ref) });
export const listClips = () => [...load().values()].map(view);
export const hasClip = (ref) => load().has(ref);

/** 關卡名稱：片段庫裡有標題就用標題 */
export function clipTitle(ref) {
  const c = load().get(ref);
  return c && c.title ? c.title : 'YouTube 片段';
}

/**
 * 問 YouTube 這支影片能不能嵌入：200 可以；401 不能嵌入；404 不存在或私人。
 * 網路本身不通（伺服器沒對外）時不擋，只是沒有驗證。
 * @returns {Promise<{ok:boolean,title?:string,reason?:string,unverified?:boolean}>}
 */
export async function checkEmbeddable(ytId) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ytId}`)}`, { signal: AbortSignal.timeout(5000) });
    if (r.status === 200) { const j = await r.json().catch(() => ({})); return { ok: true, title: cleanTitle(j.title) }; }
    if (r.status === 401 || r.status === 403) return { ok: false, reason: '這支影片不允許嵌入（原作者關閉了），換一支吧' };
    if (r.status === 404) return { ok: false, reason: '找不到這支影片（可能已刪除或是私人影片）' };
    return { ok: true, unverified: true };
  } catch { return { ok: true, unverified: true }; }
}

/**
 * 新增片段。回傳 {clip} 或 {error, code}
 * @param {{url?:string,ytId?:string,start:number,end:number,title?:string,tags?:any}} input
 * @param {{check?:(id:string)=>Promise<any>}} [opt] check 可替換（測試不要真的連網）
 */
export async function addClip(input, { check = checkEmbeddable } = {}) {
  const found = extractYtId(String(input.url || input.ytId || ''));
  if (!found) return { code: 400, error: '看不懂這個 YouTube 網址' };
  const ref = makeClipRef(found.ytId, input.start, input.end);
  if (!ref) return { code: 400, error: '起訖時間不合理（片段長度要 1～120 秒，終點要大於起點）' };
  const L = load();
  if (L.has(ref)) return { code: 409, error: '片段庫已經有這個片段了' };
  if (L.size >= MAX_CLIPS) return { code: 409, error: `片段庫已滿（最多 ${MAX_CLIPS} 個）` };
  const chk = await check(found.ytId);
  if (!chk.ok) return { code: 422, error: chk.reason || '這支影片無法使用' };
  const clip = { ref, title: cleanTitle(input.title) || chk.title || 'YouTube 片段', tags: cleanTags(input.tags), addedAt: Date.now() };
  L.set(ref, clip);
  try { save(); } catch (e) { L.delete(ref); return { code: 500, error: `無法儲存片段庫：${e.message}` }; }
  return { clip: view(clip), unverified: !!chk.unverified };
}

export function removeClip(ref) {
  const L = load();
  if (!L.delete(ref)) return false;
  try { save(); } catch { /* 記憶體已刪，存檔失敗下次重啟會復活，可接受 */ }
  return true;
}

// ===== HTTP =====
const json = (res, code, obj) => res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(obj));

function readJson(req, limit = 8 * 1024) {
  return new Promise((resolve) => {
    let size = 0; const parts = []; let done = false;
    const end = (v) => { if (!done) { done = true; resolve(v); } };
    req.on('data', (c) => { size += c.length; if (size > limit) { end(null); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { end(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch { end(null); } });
    req.on('error', () => end(null));
  });
}

/** 驗證「這個人真的在這個房間裡」。回傳 {room, member} 或 null */
function whoIs(rooms, body) {
  const room = rooms.get(normCode(body && body.room));
  const pid = cleanId(body && body.pid);
  const member = room && pid ? room.players.get(pid) : null;
  return member ? { room, member } : null;
}

/** 處理 /api/dubbing/clips*。已處理回傳 true */
export function handleClipsHttp(req, res, url, rooms) {
  const p = url.pathname;
  if (p === '/api/dubbing/clips' && (req.method === 'GET' || req.method === 'HEAD')) { json(res, 200, { success: true, clips: listClips() }); return true; }
  if (p === '/api/dubbing/clips' && req.method === 'POST') {
    readJson(req).then(async (b) => {
      if (!b) return json(res, 400, { success: false, message: '資料格式錯誤' });
      if (!whoIs(rooms, b)) return json(res, 403, { success: false, message: '要先加入房間才能新增片段' });
      const r = await addClip(b);
      if (r.error) json(res, r.code, { success: false, message: r.error }); else json(res, 200, { success: true, clip: r.clip, unverified: r.unverified });
    });
    return true;
  }
  if (p === '/api/dubbing/clips/delete' && req.method === 'POST') {
    readJson(req).then((b) => {
      const w = b && whoIs(rooms, b);
      if (!w) return json(res, 403, { success: false, message: '要先加入房間才能刪除片段' });
      if (w.room.hostId !== w.member.id) return json(res, 403, { success: false, message: '只有房主可以刪除片段' });
      json(res, 200, { success: removeClip(String(b.ref || '')) });
    });
    return true;
  }
  return false;
}
