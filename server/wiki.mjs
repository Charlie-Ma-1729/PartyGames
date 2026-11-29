// 維基百科（zh.wikipedia.org）出題用：隨機挑起點／目標條目，並把標題轉成繁體顯示名稱。測試可用 setWikiApi 換成假的。
import { shuffle } from './protocol.mjs';

const API = 'https://zh.wikipedia.org/w/api.php';
const UA = 'PartyGames-WikiRace/1.0 (party game; random article picker)';

/** 預設的 API 呼叫：params → JSON。維基百科要求帶 User-Agent */
async function defaultApi(params) {
  const url = new URL(API);
  for (const [k, v] of Object.entries({ format: 'json', formatversion: 2, ...params })) url.searchParams.set(k, String(v));
  let r;
  for (let attempt = 0; ; attempt++) { // 被限流（429）或伺服器忙（5xx）就退讓重試
    r = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (r.ok || (r.status !== 429 && r.status < 500) || attempt >= 3) break;
    const ra = Number(r.headers.get('retry-after')) || 0;
    if (ra > 12) throw new Error(`維基百科要求暫停 ${ra} 秒（被限流）`); // 要等太久就不撐了，直接失敗讓房主稍後再試
    const wait = Math.min(5000, ra * 1000 || 1500 * (attempt + 1));
    await new Promise((res) => setTimeout(res, wait));
  }
  if (!r.ok) throw new Error('維基百科 API ' + r.status);
  const j = await r.json();
  if (j.error) throw new Error('維基百科 API：' + (j.error.info || j.error.code));
  return j;
}
let api = defaultApi;
export function setWikiApi(fn) { api = fn || defaultApi; }

/** 一次出題的期限：超過就放棄（被維基百科限流時不要讓大家等好幾分鐘） */
const PICK_TIMEOUT_MS = 40000;
const call = (ctx, params) => { if (ctx && ctx.dead) throw new Error('出題逾時'); return api(params); };

export const normTitle = (s) => String(s || '').replace(/_/g, ' ').trim();

/** 「熱門條目」題庫：大家都聽過的題目（標題可以是重新導向，出題時會解析成正式標題） */
export const POPULAR = [
  '臺灣', '日本', '美國', '中華人民共和國', '英國', '法國', '德國', '俄羅斯', '韓國', '印度', '澳大利亞', '巴西', '埃及',
  '太陽', '月球', '地球', '火星', '宇宙', '黑洞', '銀河系', '恐龍', '貓', '狗', '老虎', '大熊貓', '鯨', '鯊魚', '蝴蝶', '玫瑰',
  '咖啡', '茶', '稻', '麵包', '巧克力', '啤酒', '葡萄酒', '披薩', '壽司', '牛奶', '蘋果', '香蕉',
  '足球', '籃球', '棒球', '網球', '奧林匹克運動會', '世界盃足球賽', '電影', '音樂', '鋼琴', '吉他', '動畫', '電子遊戲', '漫畫',
  '互聯網', '電腦', '智能手機', '人工智能', '電話', '汽車', '飛機', '鐵路', '電力', '核能', '太空', '電視',
  '愛因斯坦', '孔子', '秦始皇', '拿破崙一世', '威廉·莎士比亞', '路德維希·范·貝多芬', '達爾文', '艾薩克·牛頓', '耶穌', '釋迦牟尼',
  '水', '氧', '黃金', '鑽石', '火山', '地震', '颱風', '珠穆朗瑪峰', '太平洋', '亞洲', '歐洲', '非洲', '沙漠', '熱帶雨林',
  '東京都', '臺北市', '巴黎', '倫敦', '紐約市', '北京市', '長城', '金字塔', '艾菲爾鐵塔', '自由女神像',
  '聖誕節', '春節', '佛教', '基督教', '伊斯蘭教', '數學', '物理學', '化學', '生物學', '歷史', '醫學', '疫苗', '漢字', '英語', '日語',
];

const stripTags = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, g) => {
  const k = g.toLowerCase();
  if (k === 'amp') return '&'; if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'quot') return '"'; if (k === 'apos') return "'"; if (k === 'nbsp') return ' ';
  const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
  return Number.isFinite(n) ? String.fromCodePoint(n) : m;
}).trim();

/** 標題 → { title: 正式標題（已解析重新導向）, display: 繁體顯示名稱 }；條目不存在回 null */
export async function resolveTitle(raw, ctx) {
  const q = await call(ctx, { action: 'query', titles: normTitle(raw), redirects: 1 });
  const p = q.query && q.query.pages && q.query.pages[0];
  if (!p || p.missing || p.invalid || p.ns !== 0) return null;
  let display = p.title;
  for (let i = 0; i < 2; i++) { // 轉繁體偶爾失敗（限流等）就再試一次；仍失敗用原標題，用戶端會自己補轉換
    try {
      const d = await call(ctx, { action: 'parse', page: p.title, prop: 'displaytitle', variant: 'zh-tw' });
      display = stripTags(d.parse && d.parse.displaytitle) || p.title;
      break;
    } catch (e) { if (ctx && ctx.dead) throw e; }
  }
  return { title: p.title, display };
}

/** 隨機條目一批，去掉太短、消歧義、列表頁 */
async function randomBatch(minLen, ctx) {
  const q = await call(ctx, { action: 'query', generator: 'random', grnnamespace: 0, grnlimit: 14, prop: 'info|pageprops', ppprop: 'disambiguation' });
  const pages = (q.query && q.query.pages) || [];
  // 標題含半形冒號的條目，用戶端會當成「其他命名空間」擋掉連結，所以不出這種題
  return shuffle(pages.filter((p) => !p.missing && p.length >= minLen && !p.title.includes(':') && !(p.pageprops && 'disambiguation' in p.pageprops) && !/^(列表|.*列表$|.*消歧義)/.test(p.title)));
}

/** 這個條目的正文連結夠不夠多（起點）／被夠多條目連到（目標） */
async function enoughLinks(title, role, ctx) {
  const prop = role === 'start'
    ? { prop: 'links', pllimit: 40, plnamespace: 0 }
    : { prop: 'linkshere', lhlimit: 40, lhnamespace: 0, lhshow: '!redirect' };
  const q = await call(ctx, { action: 'query', titles: title, ...prop });
  const p = q.query && q.query.pages && q.query.pages[0];
  const n = p ? (role === 'start' ? (p.links || []).length : (p.linkshere || []).length) : 0;
  return n >= 30;
}

async function pickOne(role, exclude, ctx) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const batch = await randomBatch(role === 'start' ? 3000 : 5000, ctx);
    for (const p of batch) {
      if (p.title === exclude) continue;
      if (await enoughLinks(p.title, role, ctx)) {
        const r = await resolveTitle(p.title, ctx);
        if (r) return r;
      }
    }
  }
  throw new Error('找不到合適的隨機條目');
}

/** 起點一步就能點到目標？（太簡單，重抽） */
async function isDirect(a, b, ctx) {
  try {
    const q = await call(ctx, { action: 'query', titles: a, prop: 'links', pltitles: b });
    const p = q.query && q.query.pages && q.query.pages[0];
    return !!(p && p.links && p.links.length);
  } catch (e) { if (ctx && ctx.dead) throw e; return false; }
}

/** 「被最多條目連到」排行（維基百科的 Special:MostLinkedPages，約 5000 筆）裡隨機一段 500 筆的正文條目；每段快取 12 小時 */
const mlCache = new Map();
async function mostLinkedWindow(ctx) {
  const offset = 500 * Math.floor(Math.random() * 10);
  const hit = mlCache.get(offset);
  if (hit && Date.now() - hit.at < 12 * 3600 * 1000) return hit.list;
  const q = await call(ctx, { action: 'query', list: 'querypage', qppage: 'Mostlinked', qplimit: 500, qpoffset: offset });
  const list = ((q.query && q.query.querypage && q.query.querypage.results) || [])
    .filter((r) => r.ns === 0 && !r.title.includes(':') && !/^d+年|^d+月d+日|列表|消歧義|^d+年代/.test(r.title)).map((r) => r.title);
  if (list.length < 20) throw new Error('熱門排行是空的');
  mlCache.set(offset, { at: Date.now(), list });
  return list;
}

/** 從一串標題裡找出一組可用的題目（兩個都存在、不同、起點不能一步直達） */
async function pairFrom(names, ctx) {
  for (let i = 0; i + 1 < names.length; i += 2) {
    let a = null; let b = null;
    try { [a, b] = await Promise.all([resolveTitle(names[i], ctx), resolveTitle(names[i + 1], ctx)]); } catch (e) { if (ctx.dead) throw e; continue; } // 偶爾失敗就換一組
    if (a && b && a.title !== b.title && !a.title.includes(':') && !b.title.includes(':') && !(await isDirect(a.title, b.title, ctx))) return { start: a, target: b };
  }
  return null;
}

async function pickPopular(ctx) {
  try { // 先從排行榜隨機抽（幾千個條目，每場都不一樣）
    const [w1, w2] = [await mostLinkedWindow(ctx), await mostLinkedWindow(ctx)];
    const r = await pairFrom(shuffle([...new Set([...shuffle(w1).slice(0, 6), ...shuffle(w2).slice(0, 6)])]), ctx);
    if (r) return r;
  } catch (e) { if (ctx.dead) throw e; }
  const r = await pairFrom(shuffle([...POPULAR]).slice(0, 24), ctx); // 抓不到排行榜才用內建的小清單
  if (r) return r;
  throw new Error('熱門條目題庫解析失敗');
}

// ===== 難度 =====
// 簡單／中等：從起點沿著連結「隨機走」2／3 步，終點就是目標，所以一定走得到而且主題相關（簡單最多 2 步、中等最多 3 步，且不會一步直達）。
// 困難：起點與目標各自獨立隨機抽，彼此通常毫不相干（至少不會一步直達），要繞很遠。
export const DIFFICULTIES = ['easy', 'medium', 'hard'];
const WALK_STEPS = { easy: 2, medium: 3 };
const goodTitle = (t) => !t.includes(':') && !/^d+年|^d+月d+日|列表|消歧義/.test(t);

/** 條目內文連到的其他正文條目標題（最多約 500 個） */
async function linksOf(title, ctx) {
  const q = await call(ctx, { action: 'query', titles: title, prop: 'links', pllimit: 'max', plnamespace: 0 });
  const p = q.query && q.query.pages && q.query.pages[0];
  return ((p && p.links) || []).map((l) => l.title).filter(goodTitle);
}

/** 同時檢查一小批候選，回第一個（依原順序）通過的結果；單一候選失敗不影響其他（逾時才整個丟錯） */
async function firstOf(items, fn, ctx) {
  const rs = await Promise.all(items.map((x) => fn(x).catch((e) => { if (ctx.dead) throw e; return null; })));
  return rs.find(Boolean) || null;
}

async function pickStart(pool, ctx) {
  if (pool === 'popular') {
    try {
      const r = await firstOf(shuffle(await mostLinkedWindow(ctx)).slice(0, 3), async (t) => ((await enoughLinks(t, 'start', ctx)) ? resolveTitle(t, ctx) : null), ctx);
      if (r) return r;
    } catch (e) { if (ctx.dead) throw e; }
  }
  return pickOne('start', '', ctx);
}

/** 隨機走：回 { start, target }；走不通（連結太少、目標太冷門）回 null */
async function walkPair(difficulty, pool, ctx) {
  const steps = WALK_STEPS[difficulty];
  const start = await pickStart(pool, ctx);
  const near = new Set(await linksOf(start.title, ctx)); // 起點一步能到的：目標不能在裡面
  let curLinks = [...near];
  const seen = new Set([start.title]);
  for (let step = 1; step <= steps; step++) {
    const cands = shuffle(curLinks.filter((t) => !seen.has(t))).slice(0, step === steps ? 3 : 2);
    if (step === steps) { // 終點：要是有人連到的正常條目，且不是起點一步就到
      const target = await firstOf(cands, async (t) => {
        if (near.has(t) || !(await enoughLinks(t, 'end', ctx))) return null;
        const r = await resolveTitle(t, ctx);
        return r && !near.has(r.title) && r.title !== start.title ? r : null;
      }, ctx);
      return target ? { start, target } : null;
    }
    const next = await firstOf(cands, async (t) => { const l = await linksOf(t, ctx); return l.length >= 20 ? { t, l } : null; }, ctx);
    if (!next) return null;
    seen.add(next.t);
    curLinks = next.l;
    if (difficulty === 'medium' && step === 1) for (const x of next.l) near.add(x); // 中等：終點也不能是第一個中間站一步就到的
  }
  return null;
}

/** 出一題：difficulty = 'easy'｜'medium'｜'hard'；pool = 'random'（起點完全隨機）｜'popular'（起點取自熱門排行）。
 *  失敗會退回「困難」的獨立抽題；都失敗或逾時才丟錯 */
export function pickPair(difficulty = 'hard', pool = 'random') {
  const ctx = { dead: false };
  let timer;
  const work = (async () => {
    if (WALK_STEPS[difficulty]) {
      try {
        for (let i = 0; i < 4; i++) {
          const r = await walkPair(difficulty, pool, ctx);
          if (r) return r;
        }
      } catch (e) { if (ctx.dead) throw e; console.error('走連結出題失敗，改用獨立抽題：', e.message); }
    }
    if (pool === 'random') {
      try {
        for (let i = 0; i < 3; i++) {
          const start = await pickOne('start', '', ctx);
          const target = await pickOne('end', start.title, ctx);
          if (target.title !== start.title && !(await isDirect(start.title, target.title, ctx))) return { start, target };
        }
      } catch (e) { if (ctx.dead) throw e; console.error('隨機出題失敗，改用熱門條目：', e.message); }
    }
    return pickPopular(ctx);
  })();
  const limit = new Promise((_, rej) => { timer = setTimeout(() => { ctx.dead = true; rej(new Error('出題逾時（維基百科回應太慢或被限流）')); }, PICK_TIMEOUT_MS); });
  work.catch(() => {}); // 逾時後 work 之後才失敗也不要變成未處理的 rejection
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
