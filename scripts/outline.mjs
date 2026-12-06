// 檔案大綱：列出函式／類別／方法／訊息分支（或 md 標題、css 段落）的行號，先看大綱再 Read offset/limit。
//
//   node scripts/outline.mjs <檔案…>   列大綱
//   node scripts/outline.mjs --check   檢查 docs/INDEX.md 有沒有漏掉原始檔
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOT_METHOD = /^\s*(?:if|for|while|switch|catch|function|return)\b/;
const PATTERNS = {
  md: [/^#{1,4} /],
  css: [/^\s*\/\*/, /^@media/],
  js: [
    /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class)\b/,
    /^(?:export\s+)?(?:const|let)\s+[\w$]+\s*=\s*(?:(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>|\{\s*$|\[\s*$)/,
    /^export\s+const\b/,
    /^ {2,4}(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?#?[\w$]+\s*\([^)]*\)\s*\{/, // 類別／物件方法
    /^ {2,6}(?:async\s+)?function\s+[\w$]+/, // 模組內的巢狀函式
    /^\s*case\s+['"][\w:-]+['"]\s*:/, // 訊息分支
    /^\s*(?:test|describe)\(/,
    /^\s*\/\/ ?(?:---|===|──)/, // 段落註解
  ],
};

function outline(file) {
  const ext = path.extname(file).slice(1);
  const kind = ext === 'md' || ext === 'css' ? ext : 'js';
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  console.log(`== ${file}（${lines.length} 行）`);
  lines.forEach((l, i) => {
    if (!PATTERNS[kind].some((re) => re.test(l))) return;
    if (kind === 'js' && NOT_METHOD.test(l) && /^\s/.test(l) && !/function\s+[\w$]+/.test(l)) return;
    console.log(`${i + 1}: ${l.trimEnd().slice(0, 90)}`);
  });
}

/** INDEX 沒提到的原始檔（檔名或 {a,b} 縮寫裡的主檔名都算提到） */
function check() {
  const index = readFileSync(path.join(ROOT, 'docs/INDEX.md'), 'utf8');
  const words = new Set(index.match(/[\w-]+/g));
  const missing = ['server', 'js', 'scripts', 'test', 'css']
    .flatMap((dir) => readdirSync(path.join(ROOT, dir), { recursive: true }).map((f) => `${dir}/${f.replaceAll('\\', '/')}`))
    .filter((f) => /\.(m?js|css)$/.test(f))
    .filter((f) => {
      const base = path.basename(f).replace(/(\.test)?\.(m?js|css)$/, '');
      return !words.has(base === 'index' ? path.basename(path.dirname(f)) : base);
    });
  console.log(missing.length ? `docs/INDEX.md 漏掉：\n${missing.join('\n')}` : 'docs/INDEX.md 沒有漏掉的原始檔');
  process.exitCode = missing.length ? 1 : 0;
}

const args = process.argv.slice(2);
if (args[0] === '--check') check();
else if (args.length) args.forEach(outline);
else console.log('用法：node scripts/outline.mjs <檔案…> | --check');
