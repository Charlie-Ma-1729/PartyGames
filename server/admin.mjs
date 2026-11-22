// 隱藏後台：資源庫總覽（歌曲／配音片段／你畫我猜題目／你說我猜詞／圖片／亂翻台詞）、手動調整難易度、留言。
//
// 入口：/admin（沒有任何連結指向它）。要先登入：
//   ・環境變數 ADMIN_PASSWORD，或
//   ・執行 node scripts/admin-password.mjs 設定（雜湊後存在 state/admin.json）。
// 兩者都沒有 = 後台停用（所有 /api/admin 都回 503）。登入成功發一個 HttpOnly cookie（12 小時）；錯誤次數太多會暫時鎖定。
// 留言存在 state/admin-comments.json（不進 git；可匯出成 Markdown 貼給 Claude），難度調整存在 data/admin-overrides.json。
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { ROOT, bank as songBank, byId, CATEGORIES } from './bank.mjs';
import { applyToBank, getStats } from './songstats.mjs';
import { bank as drawBank } from './games/coopdraw.mjs';
import { bank as headsupBank } from './games/headsup.mjs';
import { bank as mistranslateBank } from './games/mistranslate.mjs';
import { images, imageById, mimeOf } from './images.mjs';
import { listClips } from './clips.mjs';
import { setDifficulty, getOverride } from './overrides.mjs';

const TOKEN_TTL = 12 * 3600 * 1000;
const MAX_FAILS = 8;
const LOCK_MS = 10 * 60 * 1000;
const sessions = new Map(); // token → expiresAt
const fails = new Map(); // ip → { n, until }

export const passwordFile = () => process.env.ADMIN_PASSWORD_FILE || path.join(ROOT, 'state', 'admin.json');
export const commentsFile = () => process.env.ADMIN_COMMENTS_FILE || path.join(ROOT, 'state', 'admin-comments.json');

// ===== 密碼 =====
const sha = (s) => createHash('sha256').update(String(s)).digest();
export function hashPassword(pw, salt = randomBytes(16).toString('hex')) { return { salt, hash: scryptSync(String(pw), salt, 32).toString('hex') }; }
export function passwordConfigured() {
  return !!process.env.ADMIN_PASSWORD || existsSync(passwordFile());
}
function checkPassword(pw) {
  if (process.env.ADMIN_PASSWORD) return timingSafeEqual(sha(pw), sha(process.env.ADMIN_PASSWORD));
  try {
    const { salt, hash } = JSON.parse(readFileSync(passwordFile(), 'utf8'));
    return timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(String(pw), salt, 32));
  } catch { return false; }
}

// ===== 小工具 =====
const json = (res, code, obj, headers = {}) => res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }).end(JSON.stringify(obj));
const cookieOf = (req, name) => { const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie || ''); return m ? m[1] : null; };
const ipOf = (req) => req.socket.remoteAddress || '?';

function authed(req) {
  const t = cookieOf(req, 'pg_admin') || (/^Bearer (\S+)$/.exec(req.headers.authorization || '') || [])[1];
  const exp = t && sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(t); return false; }
  return true;
}

function readBody(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('太大')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('不是 JSON')); } });
    req.on('error', reject);
  });
}

// ===== 留言 =====
let comments = null;
const loadComments = () => {
  if (comments) return comments;
  comments = [];
  try { if (existsSync(commentsFile())) comments = JSON.parse(readFileSync(commentsFile(), 'utf8')).comments || []; } catch (e) { console.error('讀取留言失敗', e.message); }
  return comments;
};
function saveComments() {
  const f = commentsFile();
  mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.tmp`;
  writeFileSync(tmp, JSON.stringify({ comments: loadComments() }, null, 1));
  renameSync(tmp, f);
}
export const resetAdminCaches = () => { comments = null; sessions.clear(); fails.clear(); };
const clip = (s, n) => [...String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()].slice(0, n).join('');

// ===== 資源清單 =====
const SONG_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label.replace(/^\S+\s*/, '')]));

function songItems() {
  const out = [];
  for (const c of CATEGORIES) {
    for (const q of songBank[c.id] || []) {
      const a = q.answer || {};
      const st = getStats(q.id);
      out.push({
        key: `song:${q.id}`, id: q.id, type: 'song', title: a.title || a.work || '', sub: [a.work && a.title ? a.work : '', a.artist].filter(Boolean).join('・'),
        category: SONG_LABEL[c.id] || c.id, difficulty: q.difficulty ?? 1, baseDifficulty: q.baseDifficulty ?? q.difficulty ?? 1, pinned: !!q.pinned, year: q.year || null,
        score: st ? Math.round(st.score) : null, attempts: st ? st.attempts : 0, accuracy: st && st.attempts ? Math.round((st.correct / st.attempts) * 100) : null,
        preview: q.ytId ? { kind: 'yt', id: q.ytId, start: q.start || 0 } : null,
        extra: { kind: q.kind, review: !!q.review, video: q.video || '' },
      });
    }
  }
  return out;
}
const clipItems = () => listClips().map((c) => ({
  key: `clip:${c.ref}`, id: c.ref, type: 'clip', title: c.title || c.ref, sub: `${c.start}–${c.end} 秒（${c.duration} 秒）`, category: (c.tags && c.tags[0]) || '未分類',
  difficulty: null, tags: c.tags || [], preview: { kind: 'yt', id: c.ytId, start: c.start, end: c.end }, extra: {},
}));
const LV = ['easy', 'medium', 'hard'];
const drawItems = () => Object.entries(drawBank).flatMap(([cat, list]) => list.map((w) => ({
  key: `draw:${w.word}:${cat}`.slice(0, 120), id: w.word, type: 'draw', title: w.word, sub: w.answers.slice(1, 4).join('、'), category: cat,
  difficulty: LV.indexOf(w.lvl) + 1, baseDifficulty: LV.indexOf(w.baseLvl || w.lvl) + 1, pinned: !!getOverride(`draw:${w.word}`), extra: {},
})));
const headsupItems = () => Object.entries(headsupBank).flatMap(([cat, list]) => list.map((w) => ({ key: `headsup:${cat}:${w}`.slice(0, 120), id: w, type: 'headsup', title: w, sub: '', category: cat, difficulty: null, extra: {} })));
const imageItems = () => images.map((i) => ({
  key: `image:${i.id}`, id: i.id, type: 'image', title: i.character ? `${i.title} — ${i.character}` : i.title, sub: (i.alias || []).join('、'), category: { character: '角色圖', cover: '海報', banner: '橫幅', icon: '簡單卡通（SVG）', cartoon: '簡單卡通' }[i.kind] || i.kind,
  difficulty: i.difficulty, baseDifficulty: i.baseDifficulty ?? i.difficulty, pinned: !!getOverride(`image:${i.id}`), preview: { kind: 'img', url: `/api/admin/img/${encodeURIComponent(i.id)}` }, extra: { source: i.source, size: `${i.w}×${i.h}` },
}));
const mistranslateItems = () => mistranslateBank.map((l) => {
  const hops = Object.keys(l.variants).join('/');
  const ov = getOverride(`mistranslate:${l.id}`);
  return {
    key: `mistranslate:${l.id}`, id: l.id, type: 'mistranslate', title: l.line, sub: `${l.work}${l.character ? ` — ${l.character}` : ''}`, category: l.genre || '未分類', difficulty: ov ? ov.difficulty : 2, baseDifficulty: 2, pinned: !!ov, year: l.year || null,
    extra: { hops: `${hops} 跳`, aliases: (l.aliases || []).join('、'), chain: Object.fromEntries(Object.entries(l.variants).map(([h, v]) => [h, v.chain.map((c) => c.text)])) },
  };
});
export const TYPES = {
  song: { label: '🎵 歌曲', items: songItems, editable: true },
  clip: { label: '🎬 配音片段', items: clipItems, editable: false },
  draw: { label: '🎨 你畫我猜題目', items: drawItems, editable: true },
  headsup: { label: '🗣️ 你說我猜詞', items: headsupItems, editable: false },
  image: { label: '🖼️ 圖庫', items: imageItems, editable: true },
  mistranslate: { label: '🌀 亂翻台詞', items: mistranslateItems, editable: true, note: '難度目前只記錄、尚未影響出題' },
};

function withComments(items) {
  const n = new Map();
  for (const c of loadComments()) if (c.status === 'open') n.set(c.key, (n.get(c.key) || 0) + 1);
  for (const it of items) it.comments = n.get(it.key) || 0;
  return items;
}

/** 找一個項目（留言匯出時補充資訊用） */
function findItem(key) {
  const type = String(key).split(':')[0];
  const t = TYPES[type];
  return t ? t.items().find((i) => i.key === key) || null : null;
}

/** 套用難度調整到記憶體裡的題庫（即時生效） */
function applyLive(type, key, difficulty) {
  if (type === 'song') {
    const q = (byId.get(key.slice(5)) || {}).q;
    if (!q) return;
    if (q.baseDifficulty === undefined) q.baseDifficulty = q.difficulty ?? 1;
    if (difficulty) { q.difficulty = difficulty; q.pinned = true; } else { q.pinned = false; q.difficulty = q.baseDifficulty; applyToBank({ x: [q] }); }
  } else if (type === 'image') {
    const i = imageById(key.slice(6));
    if (i) { i.baseDifficulty = i.baseDifficulty ?? i.difficulty; i.difficulty = difficulty || i.baseDifficulty; }
  } else if (type === 'draw') {
    const [word, cat] = [key.slice(5, key.lastIndexOf(':')), key.slice(key.lastIndexOf(':') + 1)];
    const w = (drawBank[cat] || []).find((x) => x.word === word);
    if (w) { w.baseLvl = w.baseLvl || w.lvl; w.lvl = difficulty ? LV[difficulty - 1] : w.baseLvl; }
  }
}
const overrideKey = (type, key) => (type === 'draw' ? `draw:${key.slice(5, key.lastIndexOf(':'))}` : key);

// ===== 路由 =====
/** 處理 /api/admin/*；不是後台的路徑回傳 false（讓其他處理器接手） */
export function handleAdminHttp(req, res, url) {
  const p = url.pathname;
  if (!p.startsWith('/api/admin/')) return false;
  run(req, res, url, p).catch((e) => { try { json(res, 500, { error: e.message || '內部錯誤' }); } catch { /* ignore */ } });
  return true;
}

async function run(req, res, url, p) {
  if (!passwordConfigured()) return json(res, 503, { error: '後台未啟用：請設定環境變數 ADMIN_PASSWORD，或執行 node scripts/admin-password.mjs' });
  if (p === '/api/admin/login' && req.method === 'POST') {
    const ip = ipOf(req);
    const f = fails.get(ip);
    if (f && f.until > Date.now()) return json(res, 429, { error: '錯太多次了，請稍後再試' });
    const body = await readBody(req).catch(() => ({}));
    if (!body.password || !checkPassword(body.password)) {
      const n = (f && !(f.until && f.until <= Date.now()) ? f.n : 0) + 1; // 鎖定時間過了就重新計數
      fails.set(ip, { n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
      return json(res, 401, { error: '密碼不對' });
    }
    fails.delete(ip);
    const token = randomBytes(24).toString('hex');
    sessions.set(token, Date.now() + TOKEN_TTL);
    return json(res, 200, { ok: true, token }, { 'set-cookie': `pg_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${TOKEN_TTL / 1000}` });
  }
  if (!authed(req)) return json(res, 401, { error: '請先登入' });
  if (req.method === 'POST' && !/application\/json/.test(req.headers['content-type'] || '')) return json(res, 415, { error: '需要 JSON' });

  if (p === '/api/admin/logout' && req.method === 'POST') { const t = cookieOf(req, 'pg_admin'); if (t) sessions.delete(t); return json(res, 200, { ok: true }, { 'set-cookie': 'pg_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' }); }

  if (p === '/api/admin/summary' && req.method === 'GET') {
    const open = loadComments().filter((c) => c.status === 'open').length;
    return json(res, 200, { types: Object.entries(TYPES).map(([id, t]) => ({ id, label: t.label, editable: t.editable, note: t.note || '', count: t.items().length })), openComments: open });
  }
  if (p === '/api/admin/items' && req.method === 'GET') {
    const t = TYPES[url.searchParams.get('type')];
    if (!t) return json(res, 400, { error: '未知的類型' });
    return json(res, 200, { editable: t.editable, items: withComments(t.items()) });
  }
  if (p.startsWith('/api/admin/img/') && req.method === 'GET') {
    const img = imageById(decodeURIComponent(p.slice('/api/admin/img/'.length)));
    if (!img) return json(res, 404, { error: '沒有這張圖' });
    try {
      const buf = readFileSync(path.join(img.dir, img.file));
      return res.writeHead(200, { 'content-type': mimeOf(img.file), 'cache-control': 'private, max-age=3600' }).end(buf);
    } catch { return json(res, 404, { error: '讀不到圖片檔' }); }
  }
  if (p === '/api/admin/difficulty' && req.method === 'POST') {
    const b = await readBody(req).catch(() => null);
    if (!b || typeof b.key !== 'string') return json(res, 400, { error: '缺 key' });
    const type = b.key.split(':')[0];
    if (!TYPES[type] || !TYPES[type].editable) return json(res, 400, { error: '這個類型不能調整難度' });
    const d = b.difficulty === null ? null : Number(b.difficulty);
    if (d !== null && ![1, 2, 3].includes(d)) return json(res, 400, { error: '難度只能是 1、2、3（或 null 清除）' });
    try { setDifficulty(overrideKey(type, b.key), d); } catch (e) { return json(res, 400, { error: e.message }); }
    applyLive(type, b.key, d);
    const it = findItem(b.key);
    return json(res, 200, { ok: true, difficulty: it ? it.difficulty : d, pinned: d !== null });
  }
  if (p === '/api/admin/comments' && req.method === 'GET') {
    const st = url.searchParams.get('status');
    return json(res, 200, { comments: loadComments().filter((c) => !st || c.status === st) });
  }
  if (p === '/api/admin/comments.md' && req.method === 'GET') return res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'no-store' }).end(commentsMarkdown(url.searchParams.get('status') || 'open'));
  if (p === '/api/admin/comments' && req.method === 'POST') {
    const b = await readBody(req).catch(() => null);
    const text = clip(b && b.text, 500);
    if (!b || typeof b.key !== 'string' || !text) return json(res, 400, { error: '留言不能是空的' });
    const type = b.key.split(':')[0];
    if (!TYPES[type]) return json(res, 400, { error: '未知的類型' });
    const c = { id: randomBytes(5).toString('hex'), key: b.key.slice(0, 160), type, title: clip(b.title, 80), text, status: 'open', createdAt: Date.now() };
    loadComments().push(c);
    saveComments();
    return json(res, 200, { ok: true, comment: c });
  }
  const m = /^\/api\/admin\/comments\/([0-9a-f]{10})$/.exec(p);
  if (m) {
    const list = loadComments();
    const i = list.findIndex((c) => c.id === m[1]);
    if (i < 0) return json(res, 404, { error: '找不到這則留言' });
    if (req.method === 'DELETE') { list.splice(i, 1); saveComments(); return json(res, 200, { ok: true }); }
    if (req.method === 'POST') {
      const b = await readBody(req).catch(() => null);
      if (!b || !['open', 'done'].includes(b.status)) return json(res, 400, { error: 'status 只能是 open 或 done' });
      list[i].status = b.status;
      list[i].doneAt = b.status === 'done' ? Date.now() : null;
      saveComments();
      return json(res, 200, { ok: true, comment: list[i] });
    }
  }
  return json(res, 404, { error: '沒有這個 API' });
}

/** 留言匯出成 Markdown（貼給 Claude 看用）：依類型分組，附上題目的目前資訊 */
export function commentsMarkdown(status = 'open') {
  const list = loadComments().filter((c) => status === 'all' || c.status === status);
  if (!list.length) return `# 後台留言（${status === 'open' ? '待處理' : status}）\n\n（沒有留言）\n`;
  const byKey = new Map();
  for (const c of list) { if (!byKey.has(c.key)) byKey.set(c.key, []); byKey.get(c.key).push(c); }
  const lines = [`# 後台留言（${status === 'open' ? '待處理' : status}，共 ${list.length} 則）`, ''];
  for (const [key, cs] of byKey) {
    const it = findItem(key);
    const type = key.split(':')[0];
    const head = it ? `${it.title}${it.sub ? ` — ${it.sub}` : ''}` : (cs[0].title || key);
    lines.push(`## [${TYPES[type] ? TYPES[type].label : type}] ${head}`);
    lines.push(`- 鍵：\`${key}\`${it ? `　分類：${it.category}${it.difficulty ? `　難度：${it.difficulty}${it.pinned ? '（手動）' : ''}` : ''}${it.year ? `　年份：${it.year}` : ''}` : '　（這個項目已不存在）'}`);
    for (const c of cs) lines.push(`- ${new Date(c.createdAt).toLocaleString('zh-TW', { hour12: false })}　${c.text.replace(/\n+/g, ' ')}${c.status === 'done' ? '　✅已處理' : ''}`);
    lines.push('');
  }
  return lines.join('\n');
}
