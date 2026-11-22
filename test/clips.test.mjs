// 配音大師的 YouTube 片段：表示法、片段庫、HTTP API、以及整合進遊戲流程
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tmp = mkdtempSync(path.join(tmpdir(), 'partygames-clips-'));
process.env.DUBBING_DIR = tmp;
process.env.FFMPEG_PATH = 'ffmpeg-does-not-exist';
const { extractYtId, makeClipRef, parseClipRef, isClipRef, fmtSec, parseTime } = await import('../js/games/dubbing/clipref.js');
const clips = await import('../server/clips.mjs');
const { Room } = await import('../server/room.mjs');
const { DUB } = await import('../server/media.mjs');

const ID = 'aqz-KE-bpKQ';
const ID2 = 'dQw4w9WgXcQ';
const okCheck = async () => ({ ok: true, title: '原始標題' });

// ===================== 表示法 =====================
test('clipref：組合、解析、範圍檢查', () => {
  assert.equal(makeClipRef(ID, 12, 20.55), `yt:${ID}:12-20.6`, '四捨五入到一位小數');
  assert.deepEqual(parseClipRef(`yt:${ID}:12-20.5`), { ytId: ID, start: 12, end: 20.5, duration: 8.5 });
  assert.equal(makeClipRef(ID, 10, 10.5), null, '少於 1 秒');
  assert.equal(makeClipRef(ID, 10, 131), null, '超過 120 秒');
  assert.equal(makeClipRef(ID, 20, 10), null, '終點在起點前面');
  assert.equal(makeClipRef('short', 1, 5), null, 'ID 要 11 碼');
  for (const bad of ['', null, 5, 'yt:x:1-5', `yt:${ID}:1`, `yt:${ID}:5-1`, `yt:${ID}:1-5/../x`, 'a.mp4', `yt:${ID}:1-500`]) assert.equal(isClipRef(bad), false, String(bad));
});

test('clipref：從各種網址取出影片 ID 與建議起點', () => {
  const ok = (input, id, start = 0) => assert.deepEqual(extractYtId(input), { ytId: id, start }, input);
  ok(ID, ID);
  ok(`https://www.youtube.com/watch?v=${ID}`, ID);
  ok(`https://youtu.be/${ID}?t=75`, ID, 75);
  ok(`https://www.youtube.com/watch?v=${ID}&t=1m15s&list=PLx`, ID, 75);
  ok(`https://m.youtube.com/watch?v=${ID}&start=30`, ID, 30);
  ok(`youtube.com/shorts/${ID}`, ID);
  ok(`https://www.youtube.com/embed/${ID}?start=9`, ID, 9);
  ok(`https://www.youtube.com/live/${ID}?t=1h0m5s`, ID, 3605);
  for (const bad of ['', 'hello', 'https://example.com/watch?v=' + ID, 'https://www.youtube.com/watch?v=short', 'https://youtu.be/', 'javascript:alert(1)']) assert.equal(extractYtId(bad), null, bad);
});

test('clipref：時間顯示與輸入', () => {
  assert.equal(fmtSec(75.5), '1:15.5');
  assert.equal(fmtSec(5), '0:05');
  assert.equal(fmtSec(0), '0:00');
  assert.equal(parseTime('75'), 75);
  assert.equal(parseTime('1:15.5'), 75.5);
  assert.equal(parseTime(' 0:09 '), 9);
  for (const bad of ['', 'abc', '-3', '1:2:3', null]) assert.equal(parseTime(bad), null, String(bad));
});

// ===================== 片段庫 =====================
test('片段庫：新增、去重、標題與標籤整理、持久化', async () => {
  clips.resetClipLibrary();
  assert.deepEqual(clips.listClips(), []);
  const r = await clips.addClip({ url: `https://youtu.be/${ID}`, start: 10, end: 18, title: '  兔子\n 登場 <b> ', tags: '動物, 動畫，動物 #搞笑 a b c d' }, { check: okCheck });
  assert.ok(r.clip, r.error);
  assert.equal(r.clip.ref, `yt:${ID}:10-18`);
  assert.equal(r.clip.title, '兔子 登場 b');
  assert.deepEqual(r.clip.tags, ['動物', '動畫', '搞笑', 'a', 'b'], '去重、去 #、最多 5 個');
  assert.equal(r.clip.duration, 8);
  assert.equal((await clips.addClip({ url: ID, start: 10, end: 18 }, { check: okCheck })).code, 409, '同一個片段不能重複');
  const r2 = await clips.addClip({ url: ID2, start: 0, end: 5.5 }, { check: okCheck });
  assert.equal(r2.clip.title, '原始標題', '沒填標題就用 YouTube 的');
  assert.equal(clips.clipTitle(r.clip.ref), '兔子 登場 b');
  assert.equal(clips.clipTitle('yt:zzzzzzzzzzz:1-5'), 'YouTube 片段', '不在片段庫的用預設名稱');
  // 壞輸入
  assert.equal((await clips.addClip({ url: 'nope', start: 1, end: 5 }, { check: okCheck })).code, 400);
  assert.equal((await clips.addClip({ url: ID, start: 5, end: 5.2 }, { check: okCheck })).code, 400);
  const blocked = await clips.addClip({ url: 'https://youtu.be/bbbbbbbbbbb', start: 1, end: 5 }, { check: async () => ({ ok: false, reason: '不能嵌入' }) });
  assert.equal(blocked.code, 422); assert.equal(blocked.error, '不能嵌入');
  assert.equal(clips.listClips().length, 2, '失敗的不會進片段庫');
  // 重新讀檔
  const saved = JSON.parse(readFileSync(path.join(tmp, 'clips.json'), 'utf8'));
  assert.equal(saved.clips.length, 2);
  clips.resetClipLibrary();
  assert.equal(clips.listClips().length, 2);
  assert.equal(clips.removeClip(`yt:${ID}:10-18`), true);
  assert.equal(clips.removeClip(`yt:${ID}:10-18`), false);
  assert.equal(clips.listClips().length, 1);
});

test('片段庫：檔案壞掉或有髒資料時，當作空的／略過壞的', () => {
  writeFileSync(path.join(tmp, 'clips.json'), '{ not json');
  clips.resetClipLibrary();
  assert.deepEqual(clips.listClips(), []);
  writeFileSync(path.join(tmp, 'clips.json'), JSON.stringify({ clips: [{ ref: `yt:${ID}:1-9`, title: 'ok', tags: ['a'] }, { ref: 'garbage' }, null, { ref: '../x.mp4' }] }));
  clips.resetClipLibrary();
  assert.deepEqual(clips.listClips().map((c) => c.ref), [`yt:${ID}:1-9`]);
});

// ===================== HTTP API =====================
function request(port, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ port, method, path: url, headers: data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {} }, (res) => {
      let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => resolve({ status: res.statusCode, json: s ? JSON.parse(s) : null }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('HTTP：誰都能看清單；要在房間裡才能新增；只有房主能刪', async () => {
  clips.resetClipLibrary();
  writeFileSync(path.join(tmp, 'clips.json'), '{"clips":[]}');
  clips.resetClipLibrary();
  const room = new Room('HTTP');
  const conn = { send() {}, close() {} };
  const host = room.join(conn, { nick: '房主' }).player;
  const guest = room.join({ send() {}, close() {} }, { nick: '客人' }).player;
  const rooms = new Map([['HTTP', room]]);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!clips.handleClipsHttp(req, res, url, rooms)) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    assert.deepEqual((await request(port, 'GET', '/api/dubbing/clips')).json, { success: true, clips: [] });
    const body = { room: 'HTTP', pid: guest.id, url: ID, start: 3, end: 9, title: '測試' };
    // 沒有房間／不是成員／壞資料
    assert.equal((await request(port, 'POST', '/api/dubbing/clips', { ...body, room: 'NOPE' })).status, 403);
    assert.equal((await request(port, 'POST', '/api/dubbing/clips', { ...body, pid: 'stranger-12345' })).status, 403);
    assert.equal((await request(port, 'POST', '/api/dubbing/clips', 'not an object')).status, 403);
    // 這裡不要真的連到 YouTube：壞網址在檢查影片之前就被擋下來
    const bad = await request(port, 'POST', '/api/dubbing/clips', { ...body, url: 'https://evil.example/x' });
    assert.equal(bad.status, 400);
    assert.equal((await request(port, 'POST', '/api/dubbing/clips', { ...body, end: 3.2 })).status, 400);
    // 直接放進片段庫，測刪除權限
    const added = await clips.addClip({ url: ID, start: 3, end: 9 }, { check: okCheck });
    const ref = added.clip.ref;
    assert.equal((await request(port, 'GET', '/api/dubbing/clips')).json.clips.length, 1);
    const byGuest = await request(port, 'POST', '/api/dubbing/clips/delete', { room: 'HTTP', pid: guest.id, ref });
    assert.equal(byGuest.status, 403);
    assert.equal(clips.listClips().length, 1);
    const byHost = await request(port, 'POST', '/api/dubbing/clips/delete', { room: 'HTTP', pid: host.id, ref });
    assert.equal(byHost.json.success, true);
    assert.equal(clips.listClips().length, 0);
  } finally { server.close(); room.destroy(); }
});

// ===================== 遊戲流程 =====================
const FAST = { preloadMs: 60, goDelayMs: 10, lagMs: 60, staleMs: 80, lobbyDropMs: 100, dropMs: 400, introMs: 30, turnEndMs: 60 };
const fakeConn = () => ({ sent: [], send(m) { this.sent.push(m.t === 'g' ? { ...m.m, _g: m.g } : m); }, close() {}, last(t) { return [...this.sent].reverse().find((m) => m.t === t); } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('配音大師：設定接受 YouTube 片段（壞的會被濾掉），不用檢查檔案存在', async () => {
  clips.resetClipLibrary();
  await clips.addClip({ url: ID, start: 5, end: 12, title: '兔子登場' }, { check: okCheck });
  const room = new Room('CLIP', FAST);
  const c = fakeConn();
  room.join(c, { nick: 'P1' });
  room.handle(c, { t: 'pick', game: 'dubbing' });
  const good = `yt:${ID}:5-12`;
  room.handle(c, { t: 'settings', settings: { videos: [good, `yt:${ID}:12-5`, 'yt:bad:1-5', good, `yt:${ID2}:0-3.5`] } });
  assert.deepEqual(c.last('hub').settings.videos, [good, `yt:${ID2}:0-3.5`]);
  room.handle(c, { t: 'start' });
  assert.equal(c.last('error'), undefined, 'YouTube 片段不需要伺服器上有影片檔');
  const g = room.game;
  assert.equal(g.phase, 'record');
  const round = c.last('round');
  assert.equal(round.video, good);
  assert.equal(round.label, '兔子登場', '關卡名稱用片段庫的標題');
  // 錄音 → 評分 → 結算：YouTube 片段不合成影片，但流程照走，ffmpeg 不會被呼叫
  for (let i = 0; i < 2; i++) {
    const p = [...g.seats.values()][0];
    const t = g.uploadTarget(p.id, i, '.webm');
    writeFileSync(path.join(DUB.audio, t.file), 'audio');
    g.uploadDone(p.id, i, t.file);
    room.handle(c, { t: 'g', m: { t: 'finished', idx: i, hasRecord: true } });
    assert.equal(g.phase, 'exhibit');
    const ex = c.last('exhibit');
    assert.equal(ex.label, i === 0 ? '兔子登場' : 'YouTube 片段');
    room.handle(c, { t: 'g', m: { t: 'vote', idx: i, target: p.id, funny: 4, acting: 5 } });
  }
  await sleep(60);
  assert.equal(g.phase, 'results');
  const res = c.last('results');
  assert.equal(res.rows.length, 2);
  assert.ok(res.rows.every((r) => r.yt && !r.merged && r.hasRecord));
  assert.equal(res.mergeOk, true, '沒有本機影片要合成 → 不要誤報「ffmpeg 沒裝」');
  assert.equal(res.rows[0].videoLabel, '兔子登場');
  room.destroy();
});
