#!/usr/bin/env node
// 建「亂翻台詞」題庫：把 data/seeds-mistranslate/*.txt 的每一句台詞預先連續翻譯幾次（中→外語→…→中），存成 data/mistranslate.json。
// 執行遊戲時完全不呼叫翻譯（避免延遲與成本）。
//
//   node scripts/build-mistranslate.mjs [--hops 2,3,4,5] [--tries 6] [--delay 250]
//
// 翻譯來源：Google 翻譯的無金鑰網頁端點（非官方、僅供離線建庫，有限速；失敗會重試並退避）。結果快取在 data/cache/mistranslate-cache.json，重跑不會重翻。
// 篩選：最後的中文跟原句的字元二連組 Dice 相似度太高（≥0.8，等於沒變）或太低（<0.12，看不出關聯），或不是中文、太長，就換一條語言路徑重翻（最多 --tries 次），仍不合格就略過該跳數。
//
// 語言路徑 h 跳：zh-TW → L1 → … → L(h-1) → zh-TW（共 h 次翻譯）。中間語言由台詞文字決定的亂數挑選，所以重跑結果一致。
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bigramDice } from '../server/fuzzy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEEDS = path.join(ROOT, 'data', 'seeds-mistranslate');
const OUT = path.join(ROOT, 'data', 'mistranslate.json');
const CACHE = path.join(ROOT, 'data', 'cache', 'mistranslate-cache.json');
const arg = (name, d) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : d; };
const HOPS = String(arg('hops', '2,3,4,5')).split(',').map(Number).filter((n) => n >= 2 && n <= 8);
const TRIES = Number(arg('tries', 6));
const DELAY = Number(arg('delay', 250));
const TOO_SIMILAR = 0.8;
const TOO_FAR = 0.12;

// 中間語言：差異夠大、翻譯品質穩定
const POOL = ['en', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'it', 'pt', 'th', 'vi', 'id', 'tr', 'ar'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 可重現的亂數（依字串）----
function rng(seedStr) {
  let h = 2166136261;
  for (const ch of seedStr) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return () => { h = (Math.imul(h, 1664525) + 1013904223) >>> 0; return h / 4294967296; };
}
function pathFor(text, hops, attempt) {
  const rand = rng(`${text}#${hops}#${attempt}`);
  const langs = [];
  const bag = POOL.slice();
  while (langs.length < hops - 1) langs.push(bag.splice(Math.floor(rand() * bag.length), 1)[0]);
  return langs; // 中間語言（長度 hops-1）
}

// ---- 翻譯（含快取、重試）----
mkdirSync(path.dirname(CACHE), { recursive: true });
const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
let calls = 0;
async function translate(text, from, to) {
  const key = `${from}>${to}>${text}`;
  if (cache[key]) return cache[key];
  for (let i = 0; i < 5; i++) {
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${from}&tl=${to}&dt=t&q=${encodeURIComponent(text)}`;
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
      if (res.status === 429 || res.status >= 500) { await sleep(2000 * (i + 1)); continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const out = (j[0] || []).map((x) => x[0]).join('').trim();
      if (!out) throw new Error('空的翻譯結果');
      cache[key] = out;
      calls++;
      if (calls % 25 === 0) writeFileSync(CACHE, JSON.stringify(cache));
      await sleep(DELAY);
      return out;
    } catch (e) { if (i === 4) throw e; await sleep(1000 * (i + 1)); }
  }
  throw new Error('翻譯失敗');
}

const hasCJK = (s) => (s.match(/[一-鿿]/g) || []).length >= Math.max(2, [...s].length * 0.4);

async function chainFor(line, hops) {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const mids = pathFor(line, hops, attempt);
    const langs = [...mids, 'zh-TW'];
    const chain = [];
    let cur = line; let from = 'zh-TW';
    try {
      for (const to of langs) { cur = await translate(cur, from, to); chain.push({ lang: to, text: cur }); from = to; }
    } catch (e) { console.warn(`\n翻譯失敗（${line} / ${langs.join('>')}）：${e.message}`); continue; }
    const d = bigramDice(line, cur);
    const ok = hasCJK(cur) && d < TOO_SIMILAR && d >= TOO_FAR && [...cur].length <= [...line].length * 3 + 6;
    if (ok) return { chain, dice: Math.round(d * 100) / 100, attempts: attempt + 1 };
  }
  return null;
}

// ---- 讀種子 ----
const seeds = [];
for (const f of readdirSync(SEEDS).filter((x) => x.endsWith('.txt')).sort()) {
  for (const raw of readFileSync(path.join(SEEDS, f), 'utf8').split(/\r?\n/)) {
    const s = raw.trim();
    if (!s || s.startsWith('#')) continue;
    const [line, work, alias, year, genre, character] = s.split('|').map((x) => (x || '').trim());
    if (!line || !work) { console.warn(`略過格式不對的行：${s}`); continue; }
    seeds.push({ line, work, aliases: alias ? alias.split(';').map((x) => x.trim()).filter(Boolean) : [], year: Number(year) || null, genre: genre || null, character: character || null });
  }
}
console.log(`種子 ${seeds.length} 句，跳數 ${HOPS.join('/')}，每句最多重試 ${TRIES} 次`);

const lines = [];
const stat = Object.fromEntries(HOPS.map((h) => [h, 0]));
let i = 0;
for (const s of seeds) {
  i++;
  const variants = {};
  for (const h of HOPS) {
    const r = await chainFor(s.line, h);
    if (r) { variants[h] = r; stat[h]++; }
  }
  if (Object.keys(variants).length) lines.push({ id: `m${String(i).padStart(3, '0')}`, ...s, variants });
  else console.warn(`\n整句略過（所有跳數都不合格）：${s.line}`);
  process.stdout.write(`\r${i}/${seeds.length} `);
}
writeFileSync(CACHE, JSON.stringify(cache));
writeFileSync(OUT, JSON.stringify({ generated: new Date().toISOString(), hops: HOPS, lines }, null, 1));
console.log(`\n完成：${lines.length} 句 → ${OUT}`);
console.log('各跳數可用題數：', stat);
