#!/usr/bin/env node
// 抓「簡單卡通」真實圖片（海綿寶寶、喜德、皮卡丘…；盲畫指揮、記憶重畫的簡單題）。
//
// 來源：各作品的 Fandom wiki（以及 Wikipedia）的 MediaWiki API，取每個角色條目的主圖（pageimages）。
// 用 ffmpeg 縮成最長邊 ≤ 480 的 JPEG，透明背景會鋪成白底。不新增 npm 依賴。
// 產出：data/cartoons/<id>.jpg ＋ data/cartoons/index.json（清單進 git，圖片在 .gitignore；伺服器上重跑即可）。
//
//   node scripts/fetch-cartoons.mjs
//
// 圖片版權屬於各作品權利人，僅供朋友間私下遊玩；清單保留來源網址。抓不到圖的角色會略過；角色圖不理想時，到後台把它的難度調成 2 或 3 就不會出現在簡單題。
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'cartoons');
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const MAX = 480;
const UA = 'PartyGamesBot/1.0 (private party game; fetches one character image each)';

// [id, 中文名, 別名, wiki 網域, 條目]
const LIST = [
  ['spongebob', '海綿寶寶', ['SpongeBob', 'SpongeBob SquarePants'], 'en.wikipedia.org', 'SpongeBob_SquarePants_(character)'],
  ['patrick', '派大星', ['Patrick Star', 'Patrick'], 'spongebob.fandom.com', 'Patrick_Star'],
  ['sid', '喜德', ['Sid', '冰原歷險記', 'Ice Age'], 'iceage.fandom.com', 'Sid'],
  ['manny', '曼尼', ['Manny', '冰原歷險記', 'Ice Age'], 'iceage.fandom.com', 'Manny'],
  ['scrat', '斯誇特', ['Scrat', '冰原歷險記', 'Ice Age'], 'iceage.fandom.com', 'Scrat'],
  ['diego', '迪亞哥', ['Diego', '冰原歷險記', 'Ice Age'], 'iceage.fandom.com', 'Diego'],
  ['pikachu', '皮卡丘', ['Pikachu', '寶可夢'], 'pokemon.fandom.com', 'Pikachu'],
  ['mickey', '米老鼠', ['米奇', 'Mickey Mouse'], 'disney.fandom.com', 'Mickey_Mouse'],
  ['donald', '唐老鴨', ['Donald Duck'], 'disney.fandom.com', 'Donald_Duck'],
  ['kirby', '星之卡比', ['卡比', 'Kirby'], 'kirby.fandom.com', 'Kirby'],
  ['minion', '小小兵', ['Minion', 'Minions', '神偷奶爸'], 'despicableme.fandom.com', 'Minions'],
  ['hellokitty', 'Hello Kitty', ['凱蒂貓', 'Kitty'], 'hellokitty.fandom.com', 'Hello_Kitty'],
  ['doraemon', '哆啦A夢', ['小叮噹', '機器貓', 'Doraemon'], 'doraemon.fandom.com', 'Doraemon'],
  ['shinchan', '蠟筆小新', ['小新', 'Shin-chan'], 'crayonshinchan.fandom.com', 'Shinnosuke_Nohara'],
  ['angrybird', '憤怒鳥', ['Angry Birds', '紅鳥', 'Red'], 'angrybirds.fandom.com', 'Red'],
  ['tom', '湯姆貓', ['Tom', 'Tom and Jerry', '湯姆貓與傑利鼠'], 'tomandjerry.fandom.com', 'Tom_Cat'],
  ['jerry', '傑利鼠', ['Jerry', 'Tom and Jerry', '湯姆貓與傑利鼠'], 'tomandjerry.fandom.com', 'Jerry_Mouse'],
  ['snoopy', '史努比', ['Snoopy', 'Peanuts'], 'peanuts.fandom.com', 'Snoopy'],
  ['garfield', '加菲貓', ['Garfield'], 'garfield.fandom.com', 'Garfield'],
  ['shrek', '史瑞克', ['Shrek', '怪物史瑞克'], 'shrek.fandom.com', 'Shrek'],
  ['woody', '胡迪', ['Woody', '玩具總動員', 'Toy Story'], 'pixar.fandom.com', 'Woody'],
  ['buzz', '巴斯光年', ['Buzz Lightyear', '玩具總動員', 'Toy Story'], 'pixar.fandom.com', 'Buzz_Lightyear'],
  ['peppa', '佩佩豬', ['Peppa Pig', '粉紅豬小妹'], 'peppapig.fandom.com', 'Peppa_Pig'],
];

// 背景太複雜、3D 質感或角色不夠簡單的 → 難度 2（不會出現在簡單題）；原本的 olaf／stitch／totoro／pooh 抓到的是帶背景的劇照，已經從清單拿掉
const HARDER = { buzz: 2, woody: 2, diego: 2 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function thumbOf(host, page) {
  const url = `https://${host}/${host.includes('wikipedia') ? 'w/' : ''}api.php?action=query&format=json&prop=pageimages&piprop=thumbnail&pithumbsize=${MAX}&redirects=1&titles=${encodeURIComponent(page)}`;
  const res = await fetch(url, { headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  const p = Object.values((j.query && j.query.pages) || {})[0];
  return p && p.thumbnail ? p.thumbnail.source : null;
}

/** 縮圖＋把透明背景鋪成白底 */
function convert(src, dst) {
  const vf = `scale='min(${MAX},iw)':'min(${MAX},ih)':force_original_aspect_ratio=decrease,format=rgba,split[a][b];[a]drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill[bg];[bg][b]overlay=format=auto,format=yuvj420p`;
  const r = spawnSync(FFMPEG, ['-y', '-v', 'error', '-i', src, '-filter_complex', vf, '-frames:v', '1', '-q:v', '4', dst], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg 失敗：${(r.stderr || '').slice(0, 200)}`);
}

function probe(file) {
  const m = /(\d{2,4})x(\d{2,4})/.exec(spawnSync(FFMPEG, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr || '');
  return { w: m ? Number(m[1]) : 0, h: m ? Number(m[2]) : 0 };
}

mkdirSync(OUT, { recursive: true });
const tmp = path.join(OUT, '_tmp');
const images = [];
for (const [id, title, alias, host, page] of LIST) {
  const dst = path.join(OUT, `${id}.jpg`);
  try {
    const url = await thumbOf(host, page);
    if (!url) throw new Error('條目沒有主圖');
    const res = await fetch(url, { headers: { 'user-agent': UA } });
    if (!res.ok) throw new Error(`下載失敗 ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 2000) throw new Error('圖片太小');
    writeFileSync(tmp, buf);
    convert(tmp, dst);
    const size = probe(dst);
    images.push({ id: `cartoon-${id}`, title, alias, character: null, kind: 'cartoon', file: `${id}.jpg`, w: size.w, h: size.h, difficulty: HARDER[id] || 1, source: `https://${host}/${host.includes('wikipedia') ? 'wiki/' : 'wiki/'}${page}` });
    process.stdout.write('.');
  } catch (e) { console.warn(`\n略過 ${title}（${host}/${page}）：${e.message}`); if (existsSync(dst)) unlinkSync(dst); }
  await sleep(300);
}
if (existsSync(tmp)) unlinkSync(tmp);
writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ generated: new Date().toISOString(), source: 'Fandom / Wikipedia', images }, null, 1));
console.log(`\n完成：${images.length} / ${LIST.length} 張卡通圖 → ${OUT}`);
