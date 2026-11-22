#!/usr/bin/env node
// 抓動漫圖庫（給「盲畫指揮」「記憶重畫」當目標圖）。
//
// 來源：AniList 公開 GraphQL API（https://graphql.anilist.co，不需金鑰）：熱門動畫的主要角色圖、海報、橫幅。
// 縮圖用 ffmpeg（設定環境變數 FFMPEG_PATH 可指定路徑），不新增 npm 依賴。
// 產出：data/images/<id>.jpg ＋ data/images/index.json（清單，會進 git；圖片本身在 .gitignore，伺服器上重跑這支腳本即可）。
//
//   node scripts/fetch-images.mjs [--anime 30] [--chars 3] [--max 480]
//
// 每個來源圖會產生：
//   難度 1「簡化」：灰階＋高對比色階（接近剪影，最好臨摹）— 角色圖
//   難度 2「一般」：角色原圖縮小
//   難度 3「複雜」：作品海報／橫幅
// 版權：圖片版權屬於各作品權利人；本專案只在私下朋友間的派對遊戲中使用，清單內保留來源網址。
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'images');
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const arg = (name, d) => { const i = process.argv.indexOf('--' + name); return i > 0 ? Number(process.argv[i + 1]) || d : d; };
const N_ANIME = arg('anime', 30);
const N_CHARS = arg('chars', 3);
const MAX = arg('max', 480);

const QUERY = `query ($page: Int, $per: Int, $chars: Int) {
  Page(page: $page, perPage: $per) {
    media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) {
      id
      title { romaji native english }
      coverImage { extraLarge }
      bannerImage
      characters(sort: ROLE, perPage: $chars) { nodes { id name { full native } image { large } } }
    }
  }
}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function gql(variables) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch('https://graphql.anilist.co', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ query: QUERY, variables }) });
    if (res.status === 429) { await sleep(65000); continue; }
    if (!res.ok) throw new Error(`AniList ${res.status}`);
    return (await res.json()).data.Page.media;
  }
  throw new Error('AniList 持續限流');
}

async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下載失敗 ${res.status} ${url}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

/** ffmpeg 縮圖：最長邊不超過 MAX、輸出 JPEG。posterize = 灰階＋高對比色階 */
function convert(src, dst, { posterize = false } = {}) {
  const scale = `scale='min(${MAX},iw)':'min(${MAX},ih)':force_original_aspect_ratio=decrease`;
  const vf = posterize ? `${scale},format=gray,eq=contrast=1.8:brightness=0.02,lutyuv=y='if(lt(val,70),20,if(lt(val,150),130,245))'` : scale;
  const r = spawnSync(FFMPEG, ['-y', '-v', 'error', '-i', src, '-vf', vf, '-frames:v', '1', '-q:v', '5', dst], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg 失敗：${(r.stderr || r.error || '').toString().slice(0, 200)}`);
}

function probe(file) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /(\d{2,4})x(\d{2,4})/.exec(spawnSync(FFMPEG, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr || '');
  return { ok: r.status === 0, w: m ? Number(m[1]) : 0, h: m ? Number(m[2]) : 0 };
}

mkdirSync(OUT, { recursive: true });
const tmp = path.join(OUT, '_tmp');
const entries = [];

async function add({ id, title, alias, character, kind, url, difficulty, posterize, source }) {
  const dst = path.join(OUT, `${id}.jpg`);
  try {
    await download(url, tmp);
    convert(tmp, dst, { posterize });
    const info = probe(dst);
    if (!info.ok || info.w < 80) throw new Error('圖片損毀或太小');
    entries.push({ id, title, alias, character: character || null, kind, file: `${id}.jpg`, w: info.w, h: info.h, difficulty, source });
    process.stdout.write('.');
  } catch (e) { console.warn(`\n略過 ${id}：${e.message}`); if (existsSync(dst)) unlinkSync(dst); }
}

const media = [];
for (let page = 1; media.length < N_ANIME; page++) {
  const got = await gql({ page, per: Math.min(25, N_ANIME), chars: N_CHARS });
  if (!got.length) break;
  media.push(...got);
  await sleep(1200);
}

for (const m of media.slice(0, N_ANIME)) {
  const title = m.title.native || m.title.romaji;
  const alias = [m.title.romaji, m.title.english].filter((x) => x && x !== title);
  const src = `https://anilist.co/anime/${m.id}`;
  if (m.coverImage && m.coverImage.extraLarge) await add({ id: `a${m.id}-cover`, title, alias, kind: 'cover', url: m.coverImage.extraLarge, difficulty: 3, source: src });
  if (m.bannerImage) await add({ id: `a${m.id}-banner`, title, alias, kind: 'banner', url: m.bannerImage, difficulty: 3, source: src });
  for (const c of m.characters.nodes) {
    const url = c.image && c.image.large;
    if (!url || /default\.png$/.test(url)) continue; // 沒有圖的角色（預設佔位圖）
    const character = c.name.native || c.name.full;
    await add({ id: `c${c.id}`, title, alias, character, kind: 'character', url, difficulty: 2, source: `https://anilist.co/character/${c.id}` });
    await add({ id: `c${c.id}-s`, title, alias, character, kind: 'character', url, difficulty: 1, posterize: true, source: `https://anilist.co/character/${c.id}` });
  }
  await sleep(150);
}
if (existsSync(tmp)) unlinkSync(tmp);

// 清單同 id 去重
const seen = new Set();
const images = entries.filter((e) => !seen.has(e.id) && seen.add(e.id));
writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ generated: new Date().toISOString(), source: 'AniList', images }, null, 1));
const n = (d) => images.filter((i) => i.difficulty === d).length;
console.log(`\n完成：${images.length} 張（簡化 ${n(1)}／一般 ${n(2)}／複雜 ${n(3)}）→ ${path.join(OUT, 'index.json')}`);
