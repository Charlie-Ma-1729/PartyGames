// 假畫家／盲畫指揮／記憶重畫共用的畫布部件：自由筆輸入（FreeInput）、整批重播（replay）、筆畫工具列（toolbar）。
// 繪圖本身用合力塗鴉的 Board（它認得 path 操作）；驗證規則在 strokes.js（伺服器共用）。
import { Board } from '../coopdraw/canvas.js';
import { W, H, COLORS, WIDTHS, MAX_PTS_PER_OP } from './strokes.js';

export { Board };

const FLUSH_MS = 70; // 每隔多久把新的點打包送出（伺服器每條連線每秒最多收 60 則訊息）

let tmpBoard = null;
/** 把一串操作畫成縮圖 canvas（寬 width，4:3）。共用一塊暫存的大畫布，避免每張縮圖都佔一份高解析度記憶體 */
export function thumb(ops, width = 480) {
  if (!tmpBoard) tmpBoard = new Board(document.createElement('canvas'));
  tmpBoard.clear();
  replay(tmpBoard, ops);
  const c = document.createElement('canvas');
  c.width = width; c.height = Math.round((width * H) / W);
  c.getContext('2d').drawImage(tmpBoard.cv, 0, 0, c.width, c.height);
  return c;
}

/** 把一串操作畫到 board 上（遇到 clear 就清空） */
export function replay(board, ops) {
  for (const op of ops || []) { if (op.k === 'clear') board.clear(); else board.drawOp(op); }
}

/**
 * 在 el（疊在畫布上的透明 canvas 或 div）上接 pointer 事件，產生 path 操作。host：
 *   canDraw()  現在能不能畫        color() 目前顏色（#hex 字串，要自己的顏色時用；用 ci 時回傳 null）   ci() 目前顏色索引
 *   width()    目前粗細            send(ops[]) 送出操作
 *   board      自己的畫布（null = 不畫出自己的筆跡，盲畫畫家用）
 *   onStart()/onEnd()  開始／結束一筆（可省略）    onMove(p)  游標位置（盲畫「簡單模式」顯示游標用，可省略）
 */
export class FreeInput {
  constructor(el, host) {
    this.el = el; this.h = host;
    this.cur = null;
    this.strokeId = 0;
    this.timer = null;
    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', (e) => this.up(e, true));
  }

  reset() { this.strokeId = 0; this.cancel(); }

  point(e) {
    const r = this.el.getBoundingClientRect();
    return [Math.round(Math.max(0, Math.min(W, ((e.clientX - r.left) / r.width) * W))), Math.round(Math.max(0, Math.min(H, ((e.clientY - r.top) / r.height) * H)))];
  }

  cancel() { clearInterval(this.timer); this.timer = null; this.cur = null; }

  _op(pts) {
    const h = this.h;
    const col = h.color ? h.color() : null;
    const op = { k: 'path', s: this.cur.s, pts, w: this.cur.w };
    if (col) op.c = col; else op.ci = h.ci ? h.ci() : 0;
    return op;
  }

  _draw(pts) {
    const h = this.h;
    if (!h.board) return;
    const op = this._op(pts);
    if (!op.c) op.c = COLORS[op.ci] || COLORS[0]; // 本機預覽：沒有指定顏色時用索引換算
    h.board.drawOp(op);
  }

  down(e) {
    const h = this.h;
    if (e.button > 0) return;
    const p = this.point(e);
    if (h.onMove) h.onMove(p);
    if (!h.canDraw()) return;
    e.preventDefault();
    try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const w = WIDTHS.includes(h.width()) ? h.width() : WIDTHS[1];
    this.cur = { s: ++this.strokeId, pts: [p], last: p, fresh: true, w };
    this._draw([p]);
    if (h.onStart) h.onStart();
    this.timer = setInterval(() => this.flush(), FLUSH_MS);
  }

  move(e) {
    const h = this.h;
    const c = this.cur;
    if (!c) { if (h.onMove) h.onMove(this.point(e)); return; }
    const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ev of evs.length ? evs : [e]) {
      const p = this.point(ev);
      if (h.onMove) h.onMove(p);
      if (Math.hypot(p[0] - c.last[0], p[1] - c.last[1]) < 2) continue;
      this._draw([c.last, p]);
      c.pts.push(p);
      c.last = p;
    }
  }

  up(e, cancelled = false) {
    if (!this.cur) return;
    this.flush(true);
    this.cancel();
    if (this.h.onEnd) this.h.onEnd(cancelled);
  }

  flush() {
    const c = this.cur;
    if (!c) return;
    if (!c.fresh && c.pts.length < 2) return;
    const ops = [];
    for (let i = 0; i < c.pts.length; i += MAX_PTS_PER_OP - 1) { // 每段 ≤ 60 點；段與段重疊一個點
      const part = c.pts.slice(i, i + MAX_PTS_PER_OP);
      if (part.length < 2 && i > 0) continue; // 最後只剩重疊的那一點：不用送
      ops.push(this._op(part));
    }
    c.pts = [c.pts[c.pts.length - 1]];
    c.fresh = false;
    if (ops.length) this.h.send(ops);
  }
}

/** 顏色／粗細工具列。state = { ci, w }（會被直接修改）；opts.colors = 要顯示哪些顏色索引（預設全部）、opts.clear = 顯示「清除」按鈕 */
export function toolbar(box, state, opts = {}) {
  box.replaceChildren();
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const row = mk('div', 'fd-palette');
  (opts.colors || COLORS.map((_, i) => i)).forEach((i) => {
    const b = mk('button', 'fd-sw' + (state.ci === i ? ' on' : ''));
    b.type = 'button'; b.style.background = COLORS[i]; b.setAttribute('aria-label', i === COLORS.length - 1 ? '橡皮擦' : `顏色 ${i + 1}`);
    if (i === COLORS.length - 1) b.textContent = '🧽';
    b.addEventListener('click', () => { state.ci = i; toolbar(box, state, opts); });
    row.append(b);
  });
  const sizes = mk('div', 'fd-sizes');
  WIDTHS.forEach((w) => {
    const b = mk('button', 'fd-size' + (state.w === w ? ' on' : ''));
    b.type = 'button'; b.setAttribute('aria-label', `粗細 ${w}`);
    const dot = mk('i'); dot.style.width = dot.style.height = `${Math.max(4, w * 0.7)}px`;
    b.append(dot);
    b.addEventListener('click', () => { state.w = w; toolbar(box, state, opts); });
    sizes.append(b);
  });
  box.append(row, sizes);
  if (opts.clear) {
    const b = mk('button', 'ghost fd-clear', '🗑 全部清掉');
    b.type = 'button';
    b.addEventListener('click', () => opts.clear());
    box.append(b);
  }
}
