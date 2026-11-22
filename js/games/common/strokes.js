// 自由筆畫的共用規則（伺服器與用戶端共用，純函式、不碰 DOM）。
// 假畫家、盲畫指揮、記憶重畫三款遊戲用同一套筆畫格式：沿用合力塗鴉的 path 操作，讓 coopdraw 的 Board 可以直接畫。
//   path  { k:'path', s:筆畫編號, pts:[[x,y]…≤60], c:顏色, w:粗細 }     一筆畫會分成很多段，s 相同的段屬於同一筆
//   clear { k:'clear' }                                                    清空整張畫布（只有「允許清除」的遊戲才收）
import { W, H, BG, PALETTE } from '../coopdraw/rules.js';

export { W, H, BG, PALETTE };
/** 玩家可選的顏色：調色盤 + 白色（橡皮擦） */
export const COLORS = [...PALETTE, BG];
export const WIDTHS = [4, 8, 16, 28];
export const MAX_PTS_PER_OP = 60;
export const MAX_OPS_PER_MSG = 12; // 每則訊息最多幾個操作（用戶端→伺服器的訊息上限 16KB）

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function pt(p) {
  if (!Array.isArray(p)) return null;
  const x = Number(p[0]); const y = Number(p[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [Math.round(clamp(x, 0, W)), Math.round(clamp(y, 0, H))];
}

export const newStroke = () => ({ s: null, last: null });

/**
 * 驗證一個筆畫操作。
 *   raw      用戶端送來的操作
 *   opt      { color?: 伺服器指定的顏色（有的話忽略用戶端的 ci）, allowClear?: 允許 clear, continuous?: 只准一條連續線（假畫家） }
 *   stroke   這位玩家目前的筆畫狀態 {s, last}（會被更新後回傳）
 * 回傳 { op, stroke }；op = null 表示拒絕。
 * continuous 模式下：第一段決定了筆畫編號，之後的段落必須同編號且接著上一段結束的點；接不上就拒絕（不是開新的一筆）。
 */
export function sanitizeStroke(raw, opt = {}, stroke = newStroke()) {
  const none = { op: null, stroke };
  if (!raw || typeof raw !== 'object') return none;
  if (raw.k === 'clear') return opt.allowClear ? { op: { k: 'clear' }, stroke: newStroke() } : none;
  if (raw.k !== 'path' || !Array.isArray(raw.pts) || !raw.pts.length) return none;
  const s = Number.isInteger(raw.s) ? clamp(raw.s, 0, 1e9) : 0;
  const pts = [];
  for (const p0 of raw.pts.slice(0, MAX_PTS_PER_OP)) {
    const p = pt(p0);
    if (!p) break;
    pts.push(p);
  }
  if (!pts.length) return none;
  const first = pts[0];
  const joins = stroke.s === s && stroke.last && stroke.last[0] === first[0] && stroke.last[1] === first[1];
  if (opt.continuous && stroke.s != null && !joins) return none;
  if (!joins && pts.length < 1) return none;
  if (joins && pts.length < 2) return none; // 後續段落至少要延伸一點
  let c;
  if (opt.color) c = opt.color;
  else { const i = Number(raw.ci); c = COLORS[Number.isInteger(i) && i >= 0 && i < COLORS.length ? i : 0]; }
  const w = WIDTHS.includes(raw.w) ? raw.w : opt.width && WIDTHS.includes(opt.width) ? opt.width : WIDTHS[1];
  return { op: { k: 'path', s, pts, c, w }, stroke: { s, last: pts[pts.length - 1] } };
}

/** 一批操作 → 依序驗證（最多 MAX_OPS_PER_MSG 個）；回傳 { ops, stroke, rejected } */
export function sanitizeBatch(rawOps, opt = {}, stroke = newStroke()) {
  const ops = [];
  let rejected = 0;
  let st = stroke;
  for (const raw of (Array.isArray(rawOps) ? rawOps : []).slice(0, MAX_OPS_PER_MSG)) {
    const r = sanitizeStroke(raw, opt, st);
    if (!r.op) { rejected++; continue; }
    ops.push(r.op); st = r.stroke;
  }
  return { ops, stroke: st, rejected };
}

/** 把操作紀錄記到一個陣列（同一筆畫、接得上的 path 段落合併，省空間；clear 會清空陣列）。cap 是上限，超過就丟掉新操作並回傳 false */
export function logOp(list, op, cap = 4000) {
  if (op.k === 'clear') { list.length = 0; return true; }
  const prev = list[list.length - 1];
  if (prev && prev.k === 'path' && prev.s === op.s && prev.c === op.c && prev.pts.length < 3000) {
    const last = prev.pts[prev.pts.length - 1];
    if (last[0] === op.pts[0][0] && last[1] === op.pts[0][1]) { prev.pts.push(...op.pts.slice(1)); return true; }
  }
  if (list.length >= cap) return false;
  list.push({ ...op, pts: op.pts.slice() });
  return true;
}
