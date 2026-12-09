// 共用：解析 seeds、字串正規化、雜湊
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// --cat movie：讀 data/seeds-movie → data/movie.json；--cat ost：讀 data/seeds-ost（遊戲 OST）→ data/ost.json；預設 anime
const _ci = process.argv.indexOf('--cat');
export const CAT = _ci >= 0 ? process.argv[_ci + 1] : 'anime';
// --cat jpop：讀 data/seeds-jpop（日本流行歌，每位歌手是一個「作品」）→ data/song.json
// 歌名／歌手類題庫（一曲兩用）：--cat jpop | tw | en | vocaloid
export const SONG_CAT = {
  jpop: { dir: 'seeds-jpop', file: 'song', prefix: 'j-', kind: 'JPOP' }, // 日本流行歌
  tw: { dir: 'seeds-tw', file: 'tw', prefix: 't-', kind: 'TWPOP' }, // 台灣華語流行歌
  en: { dir: 'seeds-en', file: 'en', prefix: 'e-', kind: 'ENPOP' }, // 英語流行歌
  vocaloid: { dir: 'seeds-vocaloid', file: 'vocaloid', prefix: 'v-', kind: 'VOCALOID' }, // VOCALOID（作品＝作者 P 主）
};
export const SC = SONG_CAT[CAT] || null;
export const SONG_KINDS = ['JPOP', 'TWPOP', 'ENPOP', 'VOCALOID'];
export const SEED_DIR = path.join(ROOT, 'data', SC ? SC.dir : CAT === 'movie' ? 'seeds-movie' : CAT === 'ost' ? 'seeds-ost' : 'seeds');
export const CACHE_DIR = path.join(ROOT, 'data', 'cache');

export const hash = (s, n = 8) => createHash('sha1').update(s).digest('hex').slice(0, n);

/** 比對用正規化：全形→半形、小寫、只留文字與數字 */
export function norm(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s　"'`~!@#$%^&*()_+=\[\]{}|\\:;,.<>?/·・「」『』（）【】〈〉《》、。~〜～\-–—]/g, '');
}

const KINDS = ['OP', 'ED', 'INSERT', 'OST', 'JPOP', 'TWPOP', 'ENPOP', 'VOCALOID'];

/** 解析 data/seeds/*.txt → [{ work, zh, ja, year, workId, songs:[...] }] */
export function parseSeeds({ exclude = [] } = {}) {
  const files = readdirSync(SEED_DIR).filter((f) => f.endsWith('.txt') && !exclude.includes(f)).sort();
  const works = [];
  const seenWork = new Map();
  const nameMap = loadNames(); // 譯名對照也參與「同一部作品」的合併判斷
  const excluded = loadExcluded(); // exclude-works.tsv：不收的作品
  let cur = null;
  let curHdr = null;
  for (const f of files) {
    const lines = readFileSync(path.join(SEED_DIR, f), 'utf8').split(/\r?\n/);
    lines.forEach((raw, i) => {
      const line = raw.trim();
      if (!line) return;
      const h = line.match(/^#\s+(.+?)\s*\|\s*(\d{4})\s*$/);
      if (h) {
        const work = h[1].trim();
        const wm = work.match(/^(.*?)（(.*)）$/);
        if (excluded.has(norm(work)) || (wm && (excluded.has(norm(wm[1])) || excluded.has(norm(wm[2]))))) {
          cur = { songs: [] }; // 被排除的作品：歌曲丟進一個不會輸出的暫存物件
          curHdr = work;
          return;
        }
        curHdr = work; // 歌曲 key 一律用「檔案裡寫的標題」，快取才不會失效
        // 中文名相同（只差日文原名寫法、季數）視為同一部作品
        const hm = work.match(/^(.*?)（(.*)）$/);
        const zhKey = ((hm && nameMap.get(norm(hm[2]))) || work.split('（')[0]).trim().toLowerCase();
        if (seenWork.has(zhKey)) {
          cur = seenWork.get(zhKey);
        } else {
          const m = work.match(/^(.*?)（(.*)）$/);
          cur = {
            work,
            zh: m ? m[1].trim() : work,
            ja: m ? m[2].trim() : work,
            year: Number(h[2]),
            workId: 'w' + hash(work, 6),
            songs: [],
          };
          works.push(cur);
          seenWork.set(zhKey, cur);
        }
        return;
      }
      if (line.startsWith('#')) return;
      const kind = line.split('|')[0].trim();
      if (!KINDS.includes(kind)) {
        console.warn(`[seeds] ${f}:${i + 1} 無法解析：${line}`);
        return;
      }
      if (!cur) throw new Error(`${f}:${i + 1} 歌曲出現在作品標題之前`);
      const fields = line.split('|').map((x) => x.trim());
      const title = fields[1];
      const rest = fields.slice(2).join(' ');
      // 解析 key=value（q 的值可含空白，直到下一個 key）
      const re = /(?:^|\s)([lcaqdtvy])=/g;
      const marks = [];
      let m;
      while ((m = re.exec(rest))) marks.push({ key: m[1], idx: m.index, end: re.lastIndex });
      const artistRaw = (marks.length ? rest.slice(0, marks[0].idx) : rest).trim();
      const kv = {};
      marks.forEach((mk, k) => {
        kv[mk.key] = rest.slice(mk.end, k + 1 < marks.length ? marks[k + 1].idx : undefined).trim();
      });
      const artist = artistRaw && artistRaw !== '?' ? artistRaw : null;
      const key = `${curHdr}|${kind}|${title}`;
      cur.songs.push({
        key,
        id: hash(key),
        kind,
        title,
        artist,
        lyricist: kv.l || null,
        composer: kv.c || null,
        arranger: kv.a || null,
        query: kv.q || null,
        alt: kv.t ? kv.t.split('/').map((x) => x.trim()).filter(Boolean) : [],
        difficulty: kv.d ? Number(kv.d) : 1,
        vocal: kv.v === '1', // 有人聲的歌（電影題庫用來和純配樂區分）
        year: kv.y ? Number(kv.y) : null, // 這首歌自己的發行年（J-POP 用；沒填就用作品標題的年份）
      });
    });
  }
  applyCredits(works);
  applyNames(works);
  return works;
}

/** 讀 data/seeds/exclude-works.tsv → Set(正規化後的作品名)：不收進題庫的作品 */
function loadExcluded() {
  const set = new Set();
  let text;
  try { text = readFileSync(path.join(SEED_DIR, 'exclude-works.tsv'), 'utf8'); } catch { return set; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const name = line.split('|')[0].trim();
    if (name) set.add(norm(name));
  }
  return set;
}

/** 讀 data/seeds/names.tsv → Map(正規化後的日文原名 → 台灣譯名) */
function loadNames() {
  const map = new Map();
  let text;
  try { text = readFileSync(path.join(SEED_DIR, 'names.tsv'), 'utf8'); } catch { return map; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [ja, zh] = line.split('|').map((x) => x.trim());
    if (ja && zh) map.set(norm(ja), zh);
  }
  return map;
}

/** names.tsv：日文原名 → 台灣譯名。改顯示用的中文名，也用來把「不同寫法的同一部作品」合併成一部 */
function applyNames(works) {
  const map = loadNames();
  for (const w of works) {
    const zh = map.get(norm(w.ja));
    if (zh) w.zh = zh;
  }
}

/** data/seeds/credits.tsv：以歌名補充（只補歌單沒填的欄位） */
function applyCredits(works) {
  const f = path.join(SEED_DIR, 'credits.tsv');
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { return; }
  const map = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split('|').map((x) => x.trim());
    const v = (x) => (x && x !== '-' ? x : null);
    map.set(p[0], { l: v(p[1]), c: v(p[2]), a: v(p[3]) });
  }
  for (const w of works) {
    for (const s of w.songs) {
      const cr = map.get(s.title);
      if (!cr) continue;
      s.lyricist = s.lyricist || cr.l;
      s.composer = s.composer || cr.c;
      s.arranger = s.arranger || cr.a;
    }
  }
}

export function allSongs(works) {
  return works.flatMap((w) => w.songs.map((s) => ({ ...s, workObj: w })));
}
