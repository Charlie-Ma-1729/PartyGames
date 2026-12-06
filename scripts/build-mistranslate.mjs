#!/usr/bin/env node
// 建「亂翻台詞」題庫：把 data/seeds-mistranslate/*.txt 的每一句台詞預先連續翻譯很多次（中→外語→…→中），存成 data/mistranslate.json。
// 執行遊戲時完全不呼叫翻譯（避免延遲與成本）。
//
//   node scripts/build-mistranslate.mjs [--hops 5,8,10,12,15,20] [--tries 6] [--delay 1000] [--cache-only]
//
// 翻譯來源：Google 翻譯的無金鑰網頁端點（非官方、僅供離線建庫，有限速）。結果快取在 data/cache/mistranslate-cache.json，重跑不會重翻。
// 遇到 429（限速）會一直等到恢復（最多約 20 分鐘），仍不行才中止並把已完成的部分存起來，之後重跑會從快取接續。
//
// 每句只翻「一條」長鏈 zh-TW → L1 → L2 → … → L(最大跳數-1)，各跳數共用前綴：h 跳版本 = 前 h-1 個中間語言 + 一次翻回中文。
// 所以 20 跳也只比 5 跳多翻 15 次，不必每個跳數各翻一遍。
// 篩選（見 scripts/mt-metrics.mjs）：最後的中文跟原句太像（二連組 Dice ≥0.5 或最長共同子序列 ≥0.6）、不是中文、太長、
// 洩漏答案（含作品／人名）、或與同一句已收的其他跳數結果太像，就換一條語言路徑重翻（最多 --tries 次），仍不合格就略過該跳數。
// 跳數 ≤10 才會擋「毫無關聯」（跳數很多本來就會漂很遠）。路徑一定含低資源語言以增加漂移。
// 審題：node scripts/audit-mistranslate.mjs（可加 --prune 把現有題庫中不合格的變體剔除）。
//
// 種子格式：台詞|作品名（真人題放人名）|別名;別名|年份|類型（真人題放領域）|角色（真人題放身分）|kind（空＝作品，person＝現實人物名言）|series（系列，空＝作品名；遊戲每個系列一場最多 2 題）
// 每處理 20 句會存一次檔：已處理的用新結果，還沒處理的沿用舊題庫，所以建置途中題庫隨時可玩。
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bigramDice } from '../server/fuzzy.mjs';
import { flagsFor, givesAway, leaksAnswer, variantsTooClose } from './mt-metrics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEEDS = path.join(ROOT, 'data', 'seeds-mistranslate');
const OUT = path.join(ROOT, 'data', 'mistranslate.json');
const CACHE = path.join(ROOT, 'data', 'cache', 'mistranslate-cache.json');
const arg = (name, d) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : d; };
const HOPS = [...new Set(String(arg('hops', '5,8,10,12,15,20')).split(',').map(Number).filter((n) => n >= 2 && n <= 20))].sort((a, b) => a - b);
const TRIES = Number(arg('tries', 6));
const DELAY = Number(arg('delay', 1000));
const CACHE_ONLY = process.argv.includes('--cache-only'); // 只用快取、不連網、不寫回快取：先拼出一份部分題庫
const MAX_HOP = Math.max(...HOPS);
const FAR_FROM = 10; // 超過這個跳數就不再用「毫無關聯」擋

// 中間語言：STRONG 翻譯穩定、WEAK 是低資源語言（翻譯品質差，漂移大）。每條路徑第一站一定是 WEAK，其餘每站 55% 機率 WEAK。
const STRONG = ['en', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'it', 'pt', 'th', 'vi', 'id', 'tr', 'ar'];
const WEAK = ['cy', 'mt', 'sw', 'zu', 'yo', 'ig', 'am', 'ne', 'haw', 'sm', 'la', 'eo', 'ku', 'mi', 'jw', 'su', 'gd', 'ht', 'lb', 'yi', 'uz', 'kk', 'mn', 'si', 'my', 'km', 'lo', 'ha', 'sn', 'st', 'xh'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 可重現的亂數（依字串）----
function rng(seedStr) {
  let h = 2166136261;
  for (const ch of seedStr) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return () => { h = (Math.imul(h, 1664525) + 1013904223) >>> 0; return h / 4294967296; };
}
/** 一條長路徑：MAX_HOP-1 個不重複的中間語言 */
function pathFor(text, attempt) {
  const rand = rng(`${text}#${attempt}#v3`);
  const langs = []; const used = new Set();
  while (langs.length < MAX_HOP - 1) {
    const src = langs.length === 0 || rand() < 0.55 ? WEAK : STRONG;
    const l = src[Math.floor(rand() * src.length)];
    if (!used.has(l)) { used.add(l); langs.push(l); }
  }
  return langs;
}

// ---- 翻譯（含快取、限速等待）----
class RateLimited extends Error {}
mkdirSync(path.dirname(CACHE), { recursive: true });
const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
let calls = 0;
const saveCache = () => { if (!CACHE_ONLY) writeFileSync(CACHE, JSON.stringify(cache)); };
async function translate(text, from, to) {
  const key = `${from}>${to}>${text}`;
  if (cache[key]) return cache[key];
  if (CACHE_ONLY) throw new Error('cache-only');
  let limited = 0;
  for (let i = 0; i < 6;) {
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${from}&tl=${to}&dt=t&q=${encodeURIComponent(text)}`;
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
      if (res.status === 429) {
        if (++limited > 20) throw new RateLimited('持續被限速（429），先中止；稍後重跑會從快取接續');
        if (limited === 1) process.stdout.write('\n（被限速，等待恢復…）');
        await sleep(60000); continue;
      }
      if (res.status >= 500) { i++; await sleep(2000 * i); continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const out = (j[0] || []).map((x) => x[0]).join('').trim();
      if (!out) throw new Error('空的翻譯結果');
      cache[key] = out;
      calls++;
      if (calls % 25 === 0) saveCache();
      await sleep(DELAY);
      return out;
    } catch (e) { if (e instanceof RateLimited || i >= 5) throw e; i++; await sleep(1000 * i); }
  }
  throw new Error('翻譯失敗');
}

/** 為一句台詞產出各跳數的變體 */
async function variantsFor(line, names) {
  const variants = {}; const taken = [];
  const remaining = new Set(HOPS);
  for (let attempt = 0; attempt < TRIES && remaining.size; attempt++) {
    const mids = pathFor(line, attempt);
    const need = Math.max(...remaining) - 1; // 要翻到第幾個中間語言
    const inter = []; let cur = line; let from = 'zh-TW';
    try {
      for (let i = 0; i < need; i++) {
        cur = await translate(cur, from, mids[i]); inter.push({ lang: mids[i], text: cur }); from = mids[i];
        const h = i + 2; // 這個中間語言之後直接翻回中文＝h 跳
        if (!remaining.has(h)) continue;
        const fin = await translate(cur, from, 'zh-TW');
        if (flagsFor(line, fin, { allowFar: h > FAR_FROM }).length || leaksAnswer(line, fin, names)) continue;
        if (taken.some((t) => variantsTooClose(t, fin))) continue;
        variants[h] = { chain: [...inter, { lang: 'zh-TW', text: fin }], dice: Math.round(bigramDice(line, fin) * 100) / 100, attempts: attempt + 1 };
        taken.push(fin); remaining.delete(h);
      }
    } catch (e) { if (e instanceof RateLimited) throw e; /* 其他錯誤：換路徑 */ }
  }
  return variants;
}

// ---- 讀種子 ----
const seeds = [];
for (const f of readdirSync(SEEDS).filter((x) => x.endsWith('.txt')).sort()) {
  for (const raw of readFileSync(path.join(SEEDS, f), 'utf8').split(/\r?\n/)) {
    const s = raw.trim();
    if (!s || s.startsWith('#')) continue;
    const [line, work, alias, year, genre, character, kind, series] = s.split('|').map((x) => (x || '').trim());
    if (!line || !work) { console.warn(`略過格式不對的行：${s}`); continue; }
    if (givesAway(line, [work, ...(alias ? alias.split(';') : []), ...(kind === 'person' ? [] : [character])])) { console.warn(`略過：台詞本身就含作品／角色／人名，會直接洩題：${line}`); continue; }
    seeds.push({ line, work, aliases: alias ? alias.split(';').map((x) => x.trim()).filter(Boolean) : [], year: Number(year) || null, genre: genre || null, character: character || null, ...(kind === 'person' ? { kind: 'person' } : {}), ...(series ? { series } : {}) });
  }
}
console.log(`種子 ${seeds.length} 句，跳數 ${HOPS.join('/')}，每句最多重試 ${TRIES} 條路徑${CACHE_ONLY ? '（只用快取）' : ''}`);

// 舊題庫（只留這次要的跳數），還沒處理到的句子先沿用
const prev = new Map();
try { for (const l of JSON.parse(readFileSync(OUT, 'utf8')).lines || []) prev.set(l.line, l); } catch { /* 沒有舊題庫 */ }
const idOf = (i) => `m${String(i + 1).padStart(3, '0')}`;
const done = new Map(); // line → 新結果
const snapshot = () => {
  const lines = [];
  seeds.forEach((s, i) => {
    const fresh = done.get(s.line);
    if (fresh) { if (Object.keys(fresh).length) lines.push({ id: idOf(i), ...s, variants: fresh }); return; }
    const old = prev.get(s.line);
    if (old) {
      const variants = Object.fromEntries(Object.entries(old.variants || {}).filter(([h]) => HOPS.includes(Number(h))));
      if (Object.keys(variants).length) lines.push({ id: idOf(i), ...s, variants });
    }
  });
  return { generated: new Date().toISOString(), hops: HOPS, lines };
};
const save = () => { const b = snapshot(); writeFileSync(OUT, JSON.stringify(b, null, 1)); return b; };

const stat = Object.fromEntries(HOPS.map((h) => [h, 0]));
let i = 0; let aborted = false;
for (const s of seeds) {
  i++;
  try {
    const variants = await variantsFor(s.line, [s.work, ...s.aliases, s.kind === 'person' ? null : s.character]);
    done.set(s.line, variants);
    for (const h of Object.keys(variants)) stat[h]++;
    if (!Object.keys(variants).length && !CACHE_ONLY) console.warn(`\n整句略過（所有跳數都不合格）：${s.line}`);
  } catch (e) { console.warn(`\n中止於第 ${i} 句：${e.message}`); aborted = true; break; }
  process.stdout.write(`\r${i}/${seeds.length} `);
  if (i % 20 === 0) { saveCache(); save(); }
}
saveCache();
const out = save();
console.log(`\n${aborted ? '（中止，已存部分結果）' : '完成'}：${out.lines.length} 句 → ${OUT}`);
console.log('各跳數可用題數（本次處理到的）：', stat);
