// 模糊比對小工具（猜題用）：正規化、編輯距離、字元二連組相似度。純函式，不碰檔案與網路。

/** 全形轉半形、轉小寫、去掉空白與標點符號 */
export const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

/** Levenshtein 編輯距離（以字元為單位，支援中日文與表情符號） */
export function editDistance(a, b) {
  const x = [...a]; const y = [...b];
  if (!x.length) return y.length;
  if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length];
}

/** 字元二連組（bigram）Dice 係數，0～1。兩字串正規化後比較；太短（<2 字）的字串拿整個字元當單位 */
export function bigramDice(a, b) {
  const x = norm(a); const y = norm(b);
  if (!x && !y) return 1;
  if (!x || !y) return 0;
  if (x === y) return 1;
  const grams = (s) => {
    const cs = [...s];
    if (cs.length < 2) return cs;
    const out = [];
    for (let i = 0; i < cs.length - 1; i++) out.push(cs[i] + cs[i + 1]);
    return out;
  };
  const gx = grams(x); const gy = grams(y);
  const count = new Map();
  for (const g of gx) count.set(g, (count.get(g) || 0) + 1);
  let hit = 0;
  for (const g of gy) {
    const n = count.get(g) || 0;
    if (n > 0) { hit++; count.set(g, n - 1); }
  }
  return (2 * hit) / (gx.length + gy.length);
}

/**
 * 猜測是否符合任何一個答案（含別名）。
 * 規則：正規化後完全相同 → 對；否則答案至少 4 個字時，允許編輯距離 ≤ maxRatio×長度（預設 0.2，也就是 4～9 字容許錯 1 字）。
 * 太短的答案（≤3 字）不容許錯字，避免「貓」「狗」被亂湊到。
 */
export function matches(guess, answers, { maxRatio = 0.2 } = {}) {
  const g = norm(guess);
  if (!g) return false;
  for (const raw of answers || []) {
    const a = norm(raw);
    if (!a) continue;
    if (g === a) return true;
    const len = [...a].length;
    if (len >= 4) {
      const allow = Math.max(1, Math.floor(len * maxRatio));
      if (Math.abs([...g].length - len) <= allow && editDistance(g, a) <= allow) return true;
    }
  }
  return false;
}
