// 共用投票元件（純 DOM）：星等列（1～5 顆）與「點一張／點一個人」的挑選列。
import { el } from './view.js';

/**
 * 星等列。onPick(n) 在點選時呼叫；回傳 { root, set(n), lock(bool) }。
 * 用法：const s = starRow((n) => send(n)); box.append(s.root);
 */
export function starRow(onPick, { max = 5 } = {}) {
  const root = el('div', 'vt-stars');
  const btns = [];
  let value = 0; let locked = false;
  const paint = () => btns.forEach((b, i) => { b.classList.toggle('on', i < value); b.disabled = locked; });
  for (let n = 1; n <= max; n++) {
    const b = el('button', 'vt-star', '★');
    b.type = 'button'; b.setAttribute('aria-label', `${n} 顆星`);
    b.addEventListener('click', () => { if (locked) return; value = n; paint(); onPick(n); });
    btns.push(b); root.append(b);
  }
  paint();
  return {
    root,
    set(n) { value = n; paint(); },
    lock(v) { locked = !!v; paint(); },
  };
}

/**
 * 「點選一個」列表：items = [{ id, label, sub?, disabled? }]。onPick(id)；回傳 { root, set(id), lock(bool) }。
 * 用來投「最像的一張」「你覺得誰是假畫家」。
 */
export function pickRow(items, onPick, { cls = '' } = {}) {
  const root = el('div', 'vt-pick ' + cls);
  const btns = new Map();
  let value = null; let locked = false;
  const paint = () => items.forEach((it) => {
    const b = btns.get(it.id);
    b.classList.toggle('on', it.id === value);
    b.disabled = locked || !!it.disabled;
  });
  for (const it of items) {
    const b = el('button', 'vt-opt');
    b.type = 'button';
    b.append(el('span', 'vt-label', it.label));
    if (it.sub) b.append(el('small', null, it.sub));
    b.addEventListener('click', () => { if (locked || it.disabled) return; value = it.id; paint(); onPick(it.id); });
    btns.set(it.id, b); root.append(b);
  }
  paint();
  return {
    root,
    set(id) { value = id; paint(); },
    lock(v) { locked = !!v; paint(); },
  };
}
