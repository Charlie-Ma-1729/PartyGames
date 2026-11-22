// 配音大師的「YouTube 片段」表示法（純函式，伺服器與瀏覽器共用）。
// 一個片段就是一個字串 `yt:<11 碼影片 ID>:<起點>-<終點>`（秒，最多一位小數），
// 所以設定、關卡、評分、結算都沿用原本「影片路徑」的欄位，不用另外開一套資料結構。
export const CLIP_MIN = 1; // 秒
export const CLIP_MAX = 120;
const REF_RE = /^yt:([\w-]{11}):(\d{1,5}(?:\.\d)?)-(\d{1,5}(?:\.\d)?)$/;
const ID_RE = /^[\w-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be']);

const r1 = (n) => Math.round(Number(n) * 10) / 10;

/** 檢查並整理起迄秒數；不合法回傳 null */
export function normRange(start, end) {
  const s = r1(start); const e = r1(end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e > 99999) return null;
  const d = r1(e - s);
  return d >= CLIP_MIN && d <= CLIP_MAX ? { start: s, end: e, duration: d } : null;
}

export function makeClipRef(ytId, start, end) {
  const r = normRange(start, end);
  return typeof ytId === 'string' && ID_RE.test(ytId) && r ? `yt:${ytId}:${r.start}-${r.end}` : null;
}

/** @returns {{ytId:string,start:number,end:number,duration:number}|null} */
export function parseClipRef(ref) {
  const m = typeof ref === 'string' ? REF_RE.exec(ref) : null;
  if (!m) return null;
  const r = normRange(m[2], m[3]);
  return r ? { ytId: m[1], ...r } : null;
}
export const isClipRef = (ref) => parseClipRef(ref) !== null;

/** 「1h2m3s」「75s」「75」→ 秒 */
function parseTParam(v) {
  if (!v) return 0;
  if (/^\d+(\.\d+)?$/.test(v)) return Number(v);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/.exec(v);
  return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
}

/** 從貼上的網址（watch／youtu.be／shorts／embed／live）或純 ID 取出影片 ID；網址帶的 t=／start= 當作建議起點 */
export function extractYtId(input) {
  const s = typeof input === 'string' ? input.trim() : '';
  if (ID_RE.test(s)) return { ytId: s, start: 0 };
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  if (!HOSTS.has(u.hostname.toLowerCase())) return null;
  let id = null;
  if (u.hostname.toLowerCase() === 'youtu.be') id = u.pathname.split('/')[1];
  else if (u.pathname === '/watch') id = u.searchParams.get('v');
  else { const m = /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(u.pathname); id = m && m[1]; }
  if (!id || !ID_RE.test(id)) return null;
  return { ytId: id, start: parseTParam(u.searchParams.get('t') || u.searchParams.get('start') || '') };
}

/** 75.5 → "1:15.5"（整數秒不帶小數） */
export function fmtSec(sec) {
  const n = Math.max(0, r1(sec));
  const m = Math.floor(n / 60);
  const s = r1(n - m * 60);
  return `${m}:${(s < 10 ? '0' : '') + s}`;
}

/** 使用者輸入的時間：「75」「75.5」「1:15」「1:15.5」→ 秒；看不懂回傳 null */
export function parseTime(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const m = /^(?:(\d{1,3}):)?(\d{1,5}(?:\.\d+)?)$/.exec(t);
  return m ? r1(Number(m[1] || 0) * 60 + Number(m[2])) : null;
}
