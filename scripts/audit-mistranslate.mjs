#!/usr/bin/env node
// 審「亂翻台詞」題庫：找出翻回來跟原句差不多的變體、同句各跳數結果重複、種子格式／重複問題。
//
//   node scripts/audit-mistranslate.mjs [--prune] [--verbose]
//
// --prune：把不合格的變體從 data/mistranslate.json 剔除（整句沒有變體就整句移除），不需重新翻譯。
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bigramDice } from '../server/fuzzy.mjs';
import { flagsFor, givesAway, leaksAnswer, lcsRatio, variantsTooClose } from './mt-metrics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BANK = path.join(ROOT, 'data', 'mistranslate.json');
const SEEDS = path.join(ROOT, 'data', 'seeds-mistranslate');
const PRUNE = process.argv.includes('--prune');
const VERBOSE = process.argv.includes('--verbose');

const bank = JSON.parse(readFileSync(BANK, 'utf8'));
const seeds = [];
for (const f of readdirSync(SEEDS).filter((x) => x.endsWith('.txt')).sort()) {
  readFileSync(path.join(SEEDS, f), 'utf8').split(/\r?\n/).forEach((raw, n) => {
    const s = raw.trim();
    if (!s || s.startsWith('#')) return;
    const p = s.split('|').map((x) => x.trim());
    seeds.push({ file: f, n: n + 1, line: p[0], work: p[1], parts: p.length });
  });
}

// ---- 種子檢查 ----
console.log(`\n== 種子 ${seeds.length} 句 ==`);
const seen = new Map();
for (const s of seeds) {
  if (!s.line || !s.work || s.parts < 6) console.log(`格式不完整：${s.file}:${s.n} ${s.line}`);
  if (seen.has(s.line)) console.log(`重複台詞：${s.file}:${s.n} ${s.line}（同 ${seen.get(s.line)}）`);
  seen.set(s.line, `${s.file}:${s.n}`);
  if ([...s.line].length > 40) console.log(`台詞偏長（${[...s.line].length} 字）：${s.line}`);
  if ([...s.line].length <= 3) console.log(`台詞太短，難以猜：${s.line}`);
}
const inBank = new Set(bank.lines.map((l) => l.line));
const missing = seeds.filter((s) => !inBank.has(s.line));
console.log(`未進題庫（所有跳數都不合格或尚未建置）：${missing.length} 句`);
if (VERBOSE) for (const s of missing) console.log('  - ' + s.line + '｜' + s.work);

// 已進題庫、但原句本身就含答案的
for (const l of bank.lines) if (givesAway(l.line, [l.work, ...(l.aliases || []), ...(l.kind === 'person' ? [] : [l.character])])) console.log(`題目自帶答案：${l.id} ${l.line}（${l.work}）`);

// ---- 變體檢查 ----
let total = 0; let bad = 0; let removedLines = 0;
const reasons = {};
const perHop = {};
const kept = [];
for (const l of bank.lines) {
  const variants = {};
  const takenTexts = [];
  for (const h of Object.keys(l.variants).sort((a, b) => a - b)) {
    const v = l.variants[h];
    const out = v.chain.at(-1).text;
    total++;
    const flags = flagsFor(l.line, out, { allowFar: Number(h) > 10 });
    if (leaksAnswer(l.line, out, [l.work, ...(l.aliases || []), l.character])) flags.push('洩漏答案');
    if (takenTexts.some((t) => variantsTooClose(t, out))) flags.push('與其他跳數重複');
    if (flags.length) {
      bad++;
      for (const f of flags) reasons[f] = (reasons[f] || 0) + 1;
      if (VERBOSE) console.log(`✗ ${l.id} ${h}跳 [${flags.join(',')}] ${l.line} → ${out}`);
    } else {
      variants[h] = v;
      takenTexts.push(out);
      perHop[h] = (perHop[h] || 0) + 1;
    }
  }
  if (Object.keys(variants).length) kept.push({ ...l, variants });
  else { removedLines++; console.log(`整句無合格變體：${l.id} ${l.line}（${l.work}）`); }
}

console.log(`\n== 變體 ${total} 個，不合格 ${bad} 個（${total ? Math.round((bad / total) * 100) : 0}%）==`);
console.log('原因：', reasons);
console.log('合格後各跳數題數：', perHop, `／可用整句 ${kept.length}`);

// 合格變體的相似度分布，方便判斷門檻
const ds = kept.flatMap((l) => Object.values(l.variants).map((v) => bigramDice(l.line, v.chain.at(-1).text))).sort((a, b) => a - b);
if (ds.length) console.log(`合格變體 Dice 中位數 ${ds[Math.floor(ds.length / 2)].toFixed(2)}，最大 ${ds.at(-1).toFixed(2)}；LCS 最大 ${Math.max(...kept.flatMap((l) => Object.values(l.variants).map((v) => lcsRatio(l.line, v.chain.at(-1).text)))).toFixed(2)}`);

if (PRUNE) {
  writeFileSync(BANK, JSON.stringify({ ...bank, lines: kept }, null, 1));
  console.log(`\n已寫回 ${BANK}：剔除 ${bad} 個變體、${removedLines} 整句，剩 ${kept.length} 句`);
} else if (bad) console.log('\n（未修改題庫；加 --prune 可剔除不合格變體，或重跑 build-mistranslate.mjs 以新路徑重翻）');
