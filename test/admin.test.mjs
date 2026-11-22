// 隱藏後台：密碼與登入鎖定、資源清單、難度調整（即時＋存檔＋重載後仍在）、留言與 Markdown 匯出
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(tmpdir(), 'partygames-admin-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const imgs = [1, 2, 3].map((n) => ({ id: `img${n}`, title: `作品${n}`, alias: [], character: n === 1 ? '角色甲' : null, kind: 'character', file: `img${n}.png`, w: 1, h: 1, difficulty: n, source: 'test' }));
for (const i of imgs) writeFileSync(path.join(tmp, i.file), PNG);
writeFileSync(path.join(tmp, 'index.json'), JSON.stringify({ images: imgs }));
writeFileSync(path.join(tmp, 'clips.json'), JSON.stringify({ clips: [{ ref: 'yt:aqz-KE-bpKQ:165-173', title: '測試片段', tags: ['動畫'], addedAt: 1 }] }));
writeFileSync(path.join(tmp, 'mt.json'), JSON.stringify({ lines: [{ id: 'm001', line: '測試台詞', work: '測試作品', aliases: [], year: 2000, genre: '動畫', character: null, variants: { 2: { chain: [{ lang: 'en', text: 'x' }, { lang: 'zh-TW', text: '亂翻' }] } } }] }));
process.env.CARTOONS_DIR = path.join(tmpdir(), 'partygames-no-cartoons'); // 不要載入真實的卡通圖
process.env.ICONS_DIR = path.join(tmpdir(), 'partygames-no-icons'); // 不要載入真實的簡單卡通
process.env.IMAGES_DIR = tmp;
process.env.DUBBING_DIR = tmp;
process.env.MISTRANSLATE_FILE = path.join(tmp, 'mt.json');
process.env.ADMIN_OVERRIDES_FILE = path.join(tmp, 'overrides.json');
process.env.ADMIN_COMMENTS_FILE = path.join(tmp, 'comments.json');
process.env.ADMIN_PASSWORD_FILE = path.join(tmp, 'nope.json');
delete process.env.ADMIN_PASSWORD;

const admin = await import('../server/admin.mjs');
const { byId } = await import('../server/bank.mjs');
const images = await import('../server/images.mjs');
const overrides = await import('../server/overrides.mjs');
const coop = await import('../server/games/coopdraw.mjs');

const server = http.createServer((req, res) => { const url = new URL(req.url, 'http://x'); if (!admin.handleAdminHttp(req, res, url)) res.writeHead(404).end(); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

let cookie = '';
const call = async (method, p, body, headers = {}) => {
  const res = await fetch(base + p, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, data: ct.includes('json') ? await res.json() : await res.text() };
};
const login = async (pw = 'secret-pw') => { const r = await call('POST', '/api/admin/login', { password: pw }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r; };

test('沒設密碼：後台停用（503）；非後台路徑不處理', async () => {
  assert.equal((await call('GET', '/api/admin/summary')).status, 503);
  assert.equal((await call('POST', '/api/admin/login', { password: 'x' })).status, 503);
  assert.equal((await call('GET', '/api/other')).status, 404);
  assert.equal(admin.passwordConfigured(), false);
});

test('密碼檔：雜湊後登入（不存明碼）', async () => {
  const f = path.join(tmp, 'pw.json');
  writeFileSync(f, JSON.stringify(admin.hashPassword('file-pw')));
  assert.ok(!readFileSync(f, 'utf8').includes('file-pw'));
  process.env.ADMIN_PASSWORD_FILE = f;
  assert.equal((await login('wrong')).status, 401);
  assert.equal((await login('file-pw')).status, 200);
  cookie = '';
  process.env.ADMIN_PASSWORD_FILE = path.join(tmp, 'nope.json');
  admin.resetAdminCaches();
});

test('登入：錯誤密碼 401、沒登入不能看資料、成功後發 HttpOnly cookie', async () => {
  process.env.ADMIN_PASSWORD = 'secret-pw';
  assert.equal((await login('bad')).status, 401);
  assert.equal((await call('GET', '/api/admin/summary')).status, 401);
  const r = await login();
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal((await call('GET', '/api/admin/summary')).status, 200);
  const bearer = await call('GET', '/api/admin/summary', undefined, { cookie: '', authorization: `Bearer ${r.data.token}` });
  assert.equal(bearer.status, 200, 'Bearer token 也可以');
});

test('登出後 cookie 失效；POST 一定要 JSON（擋跨站表單）', async () => {
  assert.equal((await call('POST', '/api/admin/difficulty', 'x', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await call('POST', '/api/admin/logout', {})).status, 200);
  assert.equal((await call('GET', '/api/admin/summary')).status, 401);
  await login();
});

test('登入錯太多次會鎖定', async () => {
  admin.resetAdminCaches();
  cookie = '';
  for (let i = 0; i < 8; i++) assert.equal((await login('bad')).status, 401);
  assert.equal((await login('bad')).status, 429);
  assert.equal((await login('secret-pw')).status, 429, '鎖定中連正確密碼也不行');
  admin.resetAdminCaches();
  assert.equal((await login()).status, 200);
});

test('資源總覽：六種類型都有，數量正確', async () => {
  const { data } = await call('GET', '/api/admin/summary');
  assert.deepEqual(data.types.map((t) => t.id), ['song', 'clip', 'draw', 'headsup', 'image', 'mistranslate']);
  const n = Object.fromEntries(data.types.map((t) => [t.id, t.count]));
  assert.ok(n.song > 1000 && n.draw > 500 && n.headsup > 100);
  assert.equal(n.clip, 1); assert.equal(n.image, 3); assert.equal(n.mistranslate, 1);
  assert.equal((await call('GET', '/api/admin/items?type=nope')).status, 400);
});

test('清單內容：歌曲有分類／難度／動態分欄位；圖片有縮圖網址且能取回；片段可預覽', async () => {
  const songs = (await call('GET', '/api/admin/items?type=song')).data;
  assert.equal(songs.editable, true);
  const s = songs.items.find((i) => i.preview);
  assert.ok(s.key.startsWith('song:') && [1, 2, 3].includes(s.difficulty) && s.category && 'attempts' in s && 'score' in s);
  const im = (await call('GET', '/api/admin/items?type=image')).data.items;
  assert.equal(im[0].preview.kind, 'img');
  const raw = await fetch(base + im[0].preview.url, { headers: { cookie } });
  assert.equal(raw.status, 200);
  assert.equal(raw.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(base + im[0].preview.url)).status, 401, '沒登入拿不到圖');
  const clip = (await call('GET', '/api/admin/items?type=clip')).data;
  assert.equal(clip.editable, false);
  assert.deepEqual(clip.items[0].preview, { kind: 'yt', id: 'aqz-KE-bpKQ', start: 165, end: 173 });
  const hu = (await call('GET', '/api/admin/items?type=headsup')).data;
  assert.equal(hu.items[0].difficulty, null);
  const draw = (await call('GET', '/api/admin/items?type=draw')).data.items;
  assert.ok(draw.every((d) => [1, 2, 3].includes(d.difficulty)));
});

test('調整難度：圖片即時生效並存檔，重載後仍在，清除可還原', async () => {
  const before = images.imageById('img1').difficulty;
  assert.equal(before, 1);
  let r = await call('POST', '/api/admin/difficulty', { key: 'image:img1', difficulty: 3 });
  assert.equal(r.status, 200);
  assert.equal(images.imageById('img1').difficulty, 3, '即時生效');
  assert.equal(JSON.parse(readFileSync(process.env.ADMIN_OVERRIDES_FILE, 'utf8')).overrides['image:img1'].difficulty, 3, '存檔');
  const item = (await call('GET', '/api/admin/items?type=image')).data.items.find((i) => i.id === 'img1');
  assert.equal(item.difficulty, 3); assert.equal(item.pinned, true); assert.equal(item.baseDifficulty, 1);
  overrides.reloadOverrides(); images.loadImages(); // 模擬重啟
  assert.equal(images.imageById('img1').difficulty, 3, '重載後仍套用');
  r = await call('POST', '/api/admin/difficulty', { key: 'image:img1', difficulty: null });
  assert.equal(r.status, 200);
  assert.equal(images.imageById('img1').difficulty, 1, '清除後還原');
  assert.ok(!('image:img1' in JSON.parse(readFileSync(process.env.ADMIN_OVERRIDES_FILE, 'utf8')).overrides));
});

test('調整難度：歌曲被釘住後不再被動態統計蓋掉；你畫我猜題目改等級', async () => {
  const q = [...byId.values()].find((e) => e.q.difficulty === 1).q;
  const r = await call('POST', '/api/admin/difficulty', { key: `song:${q.id}`, difficulty: 3 });
  assert.equal(r.status, 200);
  assert.equal(q.difficulty, 3); assert.equal(q.pinned, true);
  const songs = (await import('../server/songstats.mjs'));
  songs.recordRound(q, [{ correct: true, ms: 100 }, { correct: true, ms: 100 }, { correct: true, ms: 100 }, { correct: true, ms: 100 }, { correct: true, ms: 100 }], 20000);
  assert.equal(q.difficulty, 3, '動態統計不會覆蓋手動難度');
  await call('POST', '/api/admin/difficulty', { key: `song:${q.id}`, difficulty: null });
  assert.equal(q.pinned, false);
  assert.equal(q.difficulty, q.baseDifficulty === 1 ? 1 : q.difficulty);

  const w = (await call('GET', '/api/admin/items?type=draw')).data.items.find((d) => d.difficulty === 1);
  assert.equal((await call('POST', '/api/admin/difficulty', { key: w.key, difficulty: 3 })).status, 200);
  const live = coop.bank[w.category].find((x) => x.word === w.id);
  assert.equal(live.lvl, 'hard', '合力塗鴉的題庫即時變成困難');
  await call('POST', '/api/admin/difficulty', { key: w.key, difficulty: null });
  assert.equal(live.lvl, 'easy');
});

test('調整難度：壞資料與不可編輯的類型被拒絕', async () => {
  assert.equal((await call('POST', '/api/admin/difficulty', { key: 'image:img1', difficulty: 9 })).status, 400);
  assert.equal((await call('POST', '/api/admin/difficulty', { key: 'image:img1', difficulty: 0 })).status, 400);
  assert.equal((await call('POST', '/api/admin/difficulty', { difficulty: 1 })).status, 400);
  assert.equal((await call('POST', '/api/admin/difficulty', { key: 'clip:abc', difficulty: 1 })).status, 400);
  assert.equal((await call('POST', '/api/admin/difficulty', { key: 'headsup:a:b', difficulty: 1 })).status, 400);
  assert.equal((await call('POST', '/api/admin/difficulty', { key: 'mistranslate:m001', difficulty: 3 })).status, 200, '亂翻台詞只記錄');
  const it = (await call('GET', '/api/admin/items?type=mistranslate')).data.items[0];
  assert.equal(it.difficulty, 3); assert.equal(it.pinned, true);
});

test('留言：新增、列出、顯示在清單的留言數、標記已處理、刪除；空留言與未知類型被拒', async () => {
  assert.equal((await call('POST', '/api/admin/comments', { key: 'image:img2', text: '  ' })).status, 400);
  assert.equal((await call('POST', '/api/admin/comments', { key: 'zzz:1', text: 'x' })).status, 400);
  const a = await call('POST', '/api/admin/comments', { key: 'image:img2', title: '作品2', text: '這張太花了，想降成簡單' });
  assert.equal(a.status, 200);
  const b = await call('POST', '/api/admin/comments', { key: 'mistranslate:m001', title: '測試台詞', text: '翻譯鏈第二跳怪怪的，請重翻' });
  assert.equal((await call('GET', '/api/admin/summary')).data.openComments, 2);
  const it = (await call('GET', '/api/admin/items?type=image')).data.items.find((i) => i.id === 'img2');
  assert.equal(it.comments, 1);
  assert.equal(JSON.parse(readFileSync(process.env.ADMIN_COMMENTS_FILE, 'utf8')).comments.length, 2, '存檔');
  const md = (await call('GET', '/api/admin/comments.md')).data;
  assert.match(md, /待處理，共 2 則/);
  assert.match(md, /作品2/); assert.match(md, /這張太花了，想降成簡單/);
  assert.match(md, /image:img2/); assert.match(md, /測試台詞/);
  assert.equal((await call('POST', `/api/admin/comments/${a.data.comment.id}`, { status: 'done' })).status, 200);
  assert.equal((await call('GET', '/api/admin/comments?status=open')).data.comments.length, 1);
  assert.ok(!(await call('GET', '/api/admin/comments.md')).data.includes('這張太花了'), '已處理的不在待處理匯出裡');
  assert.ok((await call('GET', '/api/admin/comments.md?status=all')).data.includes('✅已處理'));
  assert.equal((await call('POST', `/api/admin/comments/${a.data.comment.id}`, { status: 'weird' })).status, 400);
  assert.equal((await call('DELETE', `/api/admin/comments/${b.data.comment.id}`)).status, 200);
  assert.equal((await call('DELETE', `/api/admin/comments/${b.data.comment.id}`)).status, 404);
  assert.equal((await call('GET', '/api/admin/comments')).data.comments.length, 1);
});

test('留言重載後還在', async () => {
  admin.resetAdminCaches();
  await login();
  assert.equal((await call('GET', '/api/admin/comments')).data.comments.length, 1);
  assert.ok(existsSync(process.env.ADMIN_COMMENTS_FILE));
});
