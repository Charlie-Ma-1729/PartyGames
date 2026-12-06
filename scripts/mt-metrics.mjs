// 亂翻台詞的相似度指標與「夠不夠亂」判定（build-mistranslate 與 audit-mistranslate 共用）。
import { bigramDice } from '../server/fuzzy.mjs';

export const LIMITS = { maxDice: 0.5, maxLcs: 0.6, minDice: 0.06, maxVariantDice: 0.8 };

/** 去掉空白與標點，只留文字本體 */
export const strip = (s) => String(s).replace(/[\s\p{P}\p{S}]/gu, '');

/** 最長共同子序列長度 ÷ 較長字串長度（對詞序保留、換同義詞較敏感） */
export function lcsRatio(a, b) {
  const x = [...strip(a)]; const y = [...strip(b)];
  if (!x.length || !y.length) return 0;
  let prev = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) cur[j] = x[i - 1] === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[y.length] / Math.max(x.length, y.length);
}

/** 共用字元比例（不看順序），用來判斷「完全不相干」 */
export function charOverlap(a, b) {
  const x = [...strip(a)]; const y = new Map();
  for (const c of strip(b)) y.set(c, (y.get(c) || 0) + 1);
  let hit = 0;
  for (const c of x) { const n = y.get(c) || 0; if (n > 0) { hit++; y.set(c, n - 1); } }
  return x.length ? hit / x.length : 0;
}

export const hasCJK = (s) => (s.match(/[一-鿿]/g) || []).length >= Math.max(2, [...s].length * 0.4);

/** 回傳問題標籤陣列；空陣列代表合格 */
/** opts.allowFar：跳數很多時漂得再遠也算正常，不再用「毫無關聯」擋 */
export function flagsFor(line, out, opts = {}) {
  const flags = [];
  const dice = bigramDice(line, out);
  const lcs = lcsRatio(line, out);
  if (!hasCJK(out)) flags.push('非中文');
  if (strip(line) === strip(out)) flags.push('完全相同');
  else if (dice >= LIMITS.maxDice || lcs >= LIMITS.maxLcs) flags.push('太像原句');
  if (!opts.allowFar && dice < LIMITS.minDice && charOverlap(line, out) < 0.15) flags.push('毫無關聯');
  if ([...out].length > [...line].length * 3 + 6) flags.push('過長');
  return flags;
}

/** 同一句的兩個跳數版本太像（等於沒多一次亂翻） */
export const variantsTooClose = (a, b) => strip(a) === strip(b) || bigramDice(a, b) >= LIMITS.maxVariantDice;

/** 洩題：翻譯結果出現了作品名／別名／人名（至少 2 字），而原句本來沒有 */
export function leaksAnswer(line, out, names) {
  const o = strip(out).toLowerCase(); const l = strip(line).toLowerCase();
  return (names || []).some((n) => { const k = strip(n).toLowerCase(); return [...k].length >= 2 && o.includes(k) && !l.includes(k); });
}

/** 題目自帶答案：原句本身就含作品名／別名／角色名／人名（至少 2 字），不用翻譯就猜得出來 */
export function givesAway(line, names) {
  const l = strip(line).toLowerCase();
  return (names || []).some((n) => { const k = strip(n || '').toLowerCase(); return [...k].length >= 2 && l.includes(k); });
}
