// 維基競速：出題（假的維基百科 API）、先到先贏排名、DNF、上一頁、計分、設定夾限
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.mjs';
import { setWikiApi, pickPair, normTitle } from '../server/wiki.mjs';

const made = [];
test.after(() => { for (const r of made) { try { r.game && r.game.destroy(); } catch { /* ignore */ } } }); // 清掉回合計時器，測試才會結束
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAST = { staleMs: 80, lobbyDropMs: 100, dropMs: 400, introMs: 20, wrIntroMs: 20, wrEndMs: 60, turnEndMs: 60 };

function fakeConn() {
  return { sent: [], send(m) { this.sent.push(m.t === 'g' ? { ...m.m, _g: m.g } : m); }, close() {}, last(t) { return [...this.sent].reverse().find((m) => m.t === t); } };
}
const G = (room, conn, m) => room.handle(conn, { t: 'g', m });
function setup(n, settings = {}) {
  const room = new Room('TEST', FAST);
  made.push(room);
  const conns = []; const players = [];
  for (let i = 0; i < n; i++) {
    const c = fakeConn();
    const r = room.join(c, { nick: 'P' + (i + 1) });
    assert.ok(r.player);
    conns.push(c); players.push(r.player);
  }
  room.handle(conns[0], { t: 'pick', game: 'wikirace' });
  room.handle(conns[0], { t: 'settings', settings: { difficulty: 'hard', ...settings } }); // 假 API 只支援獨立抽題（困難）
  room.handle(conns[0], { t: 'start' });
  return { room, conns, players };
}

/** 假的 zh.wikipedia API：固定回幾個條目 */
function fakeApi(calls = []) {
  return async (p) => {
    calls.push(p);
    if (p.generator === 'random') {
      return { query: { pages: [
        { title: '起點條目', length: 9000, pageprops: {} },
        { title: '消歧義頁', length: 9000, pageprops: { disambiguation: '' } },
        { title: '短條目', length: 100 },
        { title: '含: 冒號', length: 9000 },
        { title: '目標條目', length: 9000 },
      ] } };
    }
    if (p.prop === 'links' && p.pltitles) return { query: { pages: [{ title: p.titles }] } }; // 沒有直接連結
    if (p.prop === 'links') return { query: { pages: [{ title: p.titles, links: Array.from({ length: 35 }, (_, i) => ({ title: 'L' + i })) }] } };
    if (p.prop === 'linkshere') return { query: { pages: [{ title: p.titles, linkshere: Array.from({ length: 35 }, (_, i) => ({ title: 'H' + i })) }] } };
    if (p.action === 'query' && p.redirects) return { query: { pages: [{ ns: 0, title: normTitle(p.titles) }] } };
    if (p.action === 'parse') return { parse: { title: p.page, displaytitle: `<span lang="zh-Hant-TW">${p.page}（繁）</span>` } };
    throw new Error('未預期的呼叫 ' + JSON.stringify(p));
  };
}

test('出題：隨機池過濾消歧義／太短／含冒號的條目，起點與目標不同', async () => {
  setWikiApi(fakeApi());
  const pair = await pickPair('hard', 'random');
  setWikiApi(null);
  assert.ok(pair.start.title && pair.target.title);
  assert.notEqual(pair.start.title, pair.target.title);
  assert.ok(!/消歧義|短條目|:/.test(pair.start.title + pair.target.title));
  assert.match(pair.start.display, /（繁）$/, '顯示名稱是 zh-tw 轉換後的');
});

test('出題失敗：回 failed 階段，房主可以回大廳', async () => {
  setWikiApi(async () => { throw new Error('offline'); });
  const origErr = console.error; console.error = () => {};
  const { room, conns } = setup(2);
  await sleep(60);
  console.error = origErr;
  setWikiApi(null);
  const st = conns[0].last('state');
  assert.equal(st.phase, 'failed');
  assert.match(st.error, /維基百科/);
  room.handle(conns[0], { t: 'lobby' });
  assert.equal(room.phase, 'lobby');
});

/** 開局到 play 階段，題目改成固定的（直接塞進進行中的遊戲，省得依賴 API） */
async function startRace(n, settings) {
  setWikiApi(fakeApi());
  const ctx = setup(n, settings);
  await sleep(120);
  setWikiApi(null);
  const g = ctx.room.game;
  assert.equal(g.phase, 'play');
  return { ...ctx, g };
}
const title = (g) => g.round.target.title;
const nav = (room, c, t, via = 'link') => G(room, c, { t: 'nav', via, title: t, display: t + '（繁）' });

test('先到先贏：依到達順序排名與計分，其他人 DNF', async () => {
  const { room, conns, players, g } = await startRace(3, { duration: 60 });
  nav(room, conns[0], '中間 1');
  nav(room, conns[1], title(g));
  nav(room, conns[1], '不該被記錄'); // 已抵達就不再記
  const st = conns[2].last('state');
  assert.equal(st.players.find((p) => p.id === players[1].id).doneRank, 1, '抵達順序即時算出名次');
  nav(room, conns[0], title(g));
  g._endRound('time'); // 時間到：P3 沒到 = DNF
  const re = conns[2].last('roundEnd');
  assert.deepEqual(re.results.map((r) => [r.nick, r.rank, r.points]), [['P2', 1, 3], ['P1', 2, 2], ['P3', null, 0]]);
  assert.equal(re.results[0].clicks, 1);
  assert.equal(re.results[1].path.length, 3, '起點 → 中間 1 → 目標');
  assert.equal(re.ranking[0].nick, 'P2');
});

test('上一頁不算步數，路徑會退回去；state 公開每個人目前的條目', async () => {
  const { room, conns, g } = await startRace(2, { duration: 60 });
  nav(room, conns[0], '甲');
  nav(room, conns[0], '乙');
  nav(room, conns[0], '乙', 'back');
  const me = g.seatOf(conns[0]);
  assert.equal(me.clicks, 2);
  assert.deepEqual(me.stack.map((x) => x.title), [g.round.start.title, '甲']);
  const other = conns[1].last('state').players.find((p) => p.nick === 'P1');
  assert.equal(other.cur, '甲（繁）', '大家看得到每個人目前在哪個條目（退回上一頁後是「甲」）');
});

test('所有在線的人都抵達就提早結束；之後自動進下一回合直到總排行', async () => {
  const { room, conns, g } = await startRace(2, { duration: 60, rounds: 2 });
  nav(room, conns[0], title(g));
  assert.equal(g.phase, 'play');
  nav(room, conns[1], title(g));
  assert.equal(g.phase, 'roundEnd');
  assert.equal(conns[0].last('roundEnd').reason, 'all');
  assert.equal(conns[0].last('roundEnd').last, false);
  setWikiApi(fakeApi());
  G(room, conns[0], { t: 'next' });
  await sleep(120);
  setWikiApi(null);
  assert.equal(g.phase, 'play');
  assert.equal(g.round.idx, 2);
  nav(room, conns[1], title(g));
  g._endRound('time');
  assert.equal(conns[0].last('roundEnd').last, true);
  G(room, conns[0], { t: 'next' });
  const fin = conns[0].last('final');
  assert.deepEqual(fin.ranking.map((r) => [r.nick, r.score, r.rank]), [['P2', 3, 1], ['P1', 2, 2]], '第 1 回合 P1 2 分 P2 1 分；第 2 回合只有 P2 抵達 2 分');
});

test('只有房主能「下一回合」「結束」；非進行階段的回報被忽略', async () => {
  const { room, conns, g } = await startRace(2, { duration: 60 });
  G(room, conns[1], { t: 'end' });
  assert.equal(g.phase, 'play', '非房主不能結束');
  nav(room, conns[0], title(g));
  nav(room, conns[1], '甲');
  g._endRound('time');
  const before = g.seatOf(conns[1]).clicks;
  nav(room, conns[1], '乙');
  assert.equal(g.seatOf(conns[1]).clicks, before, '回合結束後的回報不算');
  G(room, conns[0], { t: 'end' });
  assert.equal(g.phase, 'final');
});

test('回合中途房主「結束遊戲」：先結算這一回合（抵達的人有分）再進總排行', async () => {
  const { room, conns, g } = await startRace(2, { duration: 60, rounds: 3 });
  nav(room, conns[1], title(g));
  G(room, conns[0], { t: 'end' });
  assert.equal(g.phase, 'roundEnd');
  const re = conns[0].last('roundEnd');
  assert.equal(re.last, true);
  assert.equal(re.reason, 'ended');
  assert.deepEqual(re.results.map((r) => [r.nick, r.rank, r.points]), [['P2', 1, 2], ['P1', null, 0]]);
  G(room, conns[0], { t: 'next' });
  const fin = conns[0].last('final');
  assert.deepEqual(fin.ranking.map((r) => [r.nick, r.score]), [['P2', 2], ['P1', 0]]);
});

test('設定夾限', () => {
  const { room, conns } = (() => { const r = new Room('T', FAST); const c = fakeConn(); r.join(c, { nick: 'A' }); r.join(fakeConn(), { nick: 'B' }); return { room: r, conns: [c] }; })();
  room.handle(conns[0], { t: 'pick', game: 'wikirace' });
  room.handle(conns[0], { t: 'settings', settings: { duration: 99999, rounds: 99, pool: 'x', difficulty: 'nope' } });
  const s = conns[0].last('hub').settings;
  assert.equal(s.duration, 1800);
  assert.equal(s.rounds, 5);
  assert.equal(s.pool, 'random');
  assert.equal(s.difficulty, 'medium', '不合法的難度維持預設（中等）');
});

/** 假的連結圖：每個條目 X 連到 X.0 … X.39（名字就是路徑，所以距離一目了然） */
function graphApi() {
  const links = (x) => Array.from({ length: 40 }, (_, i) => `${x}.${i}`);
  return async (p) => {
    if (p.generator === 'random') return { query: { pages: [{ title: 'S', length: 9000 }] } };
    if (p.prop === 'links' && p.pltitles) return { query: { pages: [{ title: p.titles, links: links(p.titles).includes(p.pltitles) ? [{ title: p.pltitles }] : undefined }] } };
    if (p.prop === 'links') return { query: { pages: [{ title: p.titles, links: links(p.titles).map((title) => ({ ns: 0, title })) }] } };
    if (p.prop === 'linkshere') return { query: { pages: [{ title: p.titles, linkshere: links('H').map((title) => ({ title })) }] } };
    if (p.action === 'query' && p.redirects) return { query: { pages: [{ ns: 0, title: normTitle(p.titles) }] } };
    if (p.action === 'parse') return { parse: { title: p.page, displaytitle: p.page } };
    throw new Error('未預期的呼叫 ' + JSON.stringify(p));
  };
}

test('難度：簡單 = 起點走 2 步的條目、中等 = 走 3 步，而且都不會一步直達', async () => {
  setWikiApi(graphApi());
  const easy = await pickPair('easy', 'random');
  const med = await pickPair('medium', 'random');
  setWikiApi(null);
  assert.equal(easy.start.title, 'S');
  assert.equal(easy.target.title.split('.').length - 1, 2, '簡單：S.a.b（2 步）');
  assert.ok(easy.target.title.startsWith('S.'));
  assert.equal(med.target.title.split('.').length - 1, 3, '中等：S.a.b.c（3 步）');
});

test('難度設定會傳進出題；state 帶 difficulty', async () => {
  setWikiApi(graphApi());
  const ctx = setup(2, { difficulty: 'easy', duration: 60 });
  await sleep(150);
  setWikiApi(null);
  assert.ok(['intro', 'play'].includes(ctx.room.game.phase));
  assert.equal(ctx.conns[0].last('state').difficulty, 'easy');
  assert.equal(ctx.room.game.round.target.title.split('.').length - 1, 2);
});
