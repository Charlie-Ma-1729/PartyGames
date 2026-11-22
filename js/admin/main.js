// 隱藏後台用戶端：登入 → 資源清單（分類／難度／排序／篩選）→ 手動調整難度 → 留言。API 見 server/admin.mjs。
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const PAGE = 100;
const DIF = { 1: '簡單', 2: '普通', 3: '困難' };

const S = { types: [], type: null, editable: false, items: [], q: '', cat: '', diff: '', sort: 'title', dir: 1, page: 0, openComments: 0 };

async function api(path, opt = {}) {
  const res = await fetch(`/api/admin/${path}`, { ...opt, headers: { ...(opt.body ? { 'content-type': 'application/json' } : {}), ...(opt.headers || {}) }, body: opt.body ? JSON.stringify(opt.body) : undefined });
  if (res.status === 401 && path !== 'login') { showLogin('登入已過期，請重新登入'); throw new Error('未登入'); }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data && data.error) || `錯誤 ${res.status}`);
  return data;
}

// ===================== 登入 =====================
function showLogin(msg = '') { $('a-app').classList.add('hidden'); $('a-login').classList.remove('hidden'); $('a-err').textContent = msg; $('a-pw').value = ''; $('a-pw').focus(); }
async function start() {
  try { await loadSummary(); $('a-login').classList.add('hidden'); $('a-app').classList.remove('hidden'); await selectType(S.type || S.types[0].id); } catch (e) { if (e.message !== '未登入') showLogin(e.message.includes('未啟用') ? e.message : ''); }
}
async function loadSummary() {
  const s = await api('summary');
  S.types = s.types; S.openComments = s.openComments;
  $('a-open-n').textContent = String(s.openComments);
  const box = $('a-tabs'); box.replaceChildren();
  for (const t of S.types) {
    const b = el('button', 'a-tab' + (t.id === S.type ? ' on' : ''), t.label);
    b.type = 'button'; b.dataset.id = t.id;
    b.append(el('small', null, String(t.count)));
    b.addEventListener('click', () => selectType(t.id));
    box.append(b);
  }
}

// ===================== 清單 =====================
const SORTS = {
  title: ['標題', (a, b) => a.title.localeCompare(b.title, 'zh-Hant')],
  category: ['分類', (a, b) => a.category.localeCompare(b.category, 'zh-Hant') || a.title.localeCompare(b.title, 'zh-Hant')],
  difficulty: ['難度', (a, b) => (a.difficulty ?? 99) - (b.difficulty ?? 99)],
  comments: ['留言數', (a, b) => (a.comments || 0) - (b.comments || 0)],
  score: ['動態難度分', (a, b) => (a.score ?? -1) - (b.score ?? -1)],
  attempts: ['作答次數', (a, b) => (a.attempts || 0) - (b.attempts || 0)],
  accuracy: ['正確率', (a, b) => (a.accuracy ?? -1) - (b.accuracy ?? -1)],
  year: ['年份', (a, b) => (a.year || 0) - (b.year || 0)],
};
const sortsFor = (type) => ['title', 'category', 'difficulty', ...(type === 'song' ? ['score', 'attempts', 'accuracy', 'year'] : type === 'mistranslate' ? ['year'] : []), 'comments'];

async function selectType(id) {
  S.type = id; S.page = 0; S.q = ''; S.cat = ''; S.diff = '';
  $('a-q').value = ''; $('a-diff').value = '';
  document.querySelectorAll('.a-tab').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
  const t = S.types.find((x) => x.id === id);
  $('a-note').textContent = t && t.note ? `ℹ ${t.note}` : '';
  $('a-count').textContent = '載入中…';
  const r = await api(`items?type=${id}`);
  S.items = r.items; S.editable = r.editable;
  const cats = [...new Set(S.items.map((i) => i.category))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  const sel = $('a-cat'); sel.replaceChildren(new Option('全部分類', ''), ...cats.map((c) => new Option(`${c}（${S.items.filter((i) => i.category === c).length}）`, c)));
  const so = $('a-sort'); so.replaceChildren(...sortsFor(id).map((k) => new Option(`排序：${SORTS[k][0]}`, k)));
  S.sort = sortsFor(id)[0]; so.value = S.sort;
  render();
}

function filtered() {
  const toks = S.q.toLowerCase().split(/\s+/).filter(Boolean);
  let list = S.items.filter((i) => {
    if (S.cat && i.category !== S.cat) return false;
    if (S.diff === 'pinned' ? !i.pinned : S.diff === 'commented' ? !i.comments : S.diff && String(i.difficulty) !== S.diff) return false;
    if (toks.length) { const hay = `${i.title} ${i.sub} ${i.category} ${i.id} ${(i.tags || []).join(' ')}`.toLowerCase(); if (!toks.every((t) => hay.includes(t))) return false; }
    return true;
  });
  const cmp = SORTS[S.sort][1];
  list = list.slice().sort((a, b) => cmp(a, b) * S.dir);
  return list;
}

function columns() {
  const cols = [['預覽', null], ['標題', 'title'], ['分類', 'category'], ['難度', 'difficulty']];
  if (S.type === 'song') cols.push(['動態分', 'score'], ['作答', 'attempts'], ['正確率', 'accuracy'], ['年份', 'year']);
  if (S.type === 'mistranslate') cols.push(['年份', 'year']);
  cols.push(['留言', 'comments']);
  return cols;
}

function render() {
  const list = filtered();
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  S.page = Math.min(S.page, pages - 1);
  $('a-count').textContent = `${list.length} / ${S.items.length} 筆`;
  $('a-page').textContent = `第 ${S.page + 1} / ${pages} 頁`;
  $('a-prev').disabled = S.page === 0; $('a-next').disabled = S.page >= pages - 1;
  $('a-dir').textContent = S.dir === 1 ? '↑' : '↓';
  const cols = columns();
  const head = $('a-table').tHead; head.replaceChildren();
  const tr = el('tr');
  for (const [label, sortKey] of cols) {
    const th = el('th', null, label + (sortKey && sortKey === S.sort ? (S.dir === 1 ? ' ▲' : ' ▼') : ''));
    if (sortKey) th.addEventListener('click', () => { if (S.sort === sortKey) S.dir *= -1; else { S.sort = sortKey; S.dir = 1; } $('a-sort').value = S.sort; render(); });
    tr.append(th);
  }
  head.append(tr);
  const body = $('a-table').tBodies[0]; body.replaceChildren();
  for (const it of list.slice(S.page * PAGE, (S.page + 1) * PAGE)) body.append(row(it));
}

function row(it) {
  const tr = el('tr');
  // 預覽
  const pv = el('td');
  if (it.preview && it.preview.kind === 'yt') { const b = el('button', 'a-play', '▶ 播放'); b.type = 'button'; b.addEventListener('click', () => play(it.preview)); pv.append(b); }
  else if (it.preview && it.preview.kind === 'img') { const im = el('img', 'a-thumb'); im.loading = 'lazy'; im.src = it.preview.url; im.alt = it.title; im.addEventListener('click', () => bigImage(it)); pv.append(im); }
  else if (it.type === 'mistranslate') { const b = el('button', 'a-more', '▸ 翻譯鏈'); b.type = 'button'; b.addEventListener('click', () => chainModal(it)); pv.append(b); }
  tr.append(pv);
  // 標題
  const t = el('td'); const tt = el('div', 'a-title', it.title); t.append(tt);
  if (it.sub) t.append(el('div', 'a-sub', it.sub));
  tr.append(t);
  tr.append(el('td', null, it.category));
  // 難度
  const dt = el('td');
  if (it.difficulty == null) dt.append(el('span', 'a-sub', '—'));
  else {
    const box = el('span', 'a-dif');
    for (const v of [1, 2, 3]) {
      const b = el('button', 'a-d' + (it.difficulty === v ? ' on' : '') + (it.difficulty === v && it.pinned ? ' pin' : ''), String(v));
      b.type = 'button'; b.dataset.v = String(v); b.title = `${DIF[v]}${it.baseDifficulty === v ? '（原始）' : ''}`; b.disabled = !S.editable;
      b.addEventListener('click', () => setDifficulty(it, v));
      box.append(b);
    }
    if (it.pinned && S.editable) { const x = el('button', 'a-clear', '↺'); x.type = 'button'; x.title = `還原成原始難度 ${it.baseDifficulty}`; x.addEventListener('click', () => setDifficulty(it, null)); box.append(x); }
    dt.append(box);
  }
  tr.append(dt);
  if (S.type === 'song') {
    tr.append(el('td', null, it.score == null ? '—' : String(it.score)), el('td', null, String(it.attempts || 0)), el('td', null, it.accuracy == null ? '—' : `${it.accuracy}%`), el('td', null, it.year ? String(it.year) : '—'));
  }
  if (S.type === 'mistranslate') tr.append(el('td', null, it.year ? String(it.year) : '—'));
  // 留言
  const ct = el('td'); const cb = el('button', 'a-cbtn' + (it.comments ? ' has' : ''), `💬 ${it.comments || ''}`.trim()); cb.type = 'button';
  cb.addEventListener('click', () => commentModal(it, cb));
  ct.append(cb); tr.append(ct);
  return tr;
}

async function setDifficulty(it, v) {
  try {
    const r = await api('difficulty', { method: 'POST', body: { key: it.key, difficulty: v } });
    it.difficulty = r.difficulty; it.pinned = r.pinned;
    if (!r.pinned) it.difficulty = it.baseDifficulty;
    render();
  } catch (e) { alert(`調整失敗：${e.message}`); }
}

// ===================== 預覽 =====================
function play(p) {
  const q = new URLSearchParams({ autoplay: '1', start: String(p.start || 0), rel: '0', playsinline: '1' });
  if (p.end) q.set('end', String(p.end));
  $('a-yt').src = `https://www.youtube.com/embed/${encodeURIComponent(p.id)}?${q}`;
  $('a-player').classList.remove('hidden');
}
$('a-player-x').addEventListener('click', () => { $('a-yt').src = 'about:blank'; $('a-player').classList.add('hidden'); });

// ===================== 彈窗 =====================
function modal(title, build) {
  $('a-modal-title').textContent = title;
  const body = $('a-modal-body'); body.replaceChildren();
  build(body);
  $('a-modal').classList.remove('hidden');
}
const closeModal = () => { $('a-modal').classList.add('hidden'); $('a-modal-body').replaceChildren(); };
$('a-modal-x').addEventListener('click', closeModal);
$('a-modal').addEventListener('click', (e) => { if (e.target === $('a-modal')) closeModal(); });

function bigImage(it) {
  modal(it.title, (b) => { const im = el('img', 'a-big'); im.src = it.preview.url; b.append(im, el('p', 'a-sub', `${it.category}・${it.extra.size}・難度 ${it.difficulty}`), el('p', 'a-sub', `來源：${it.extra.source || '—'}`)); });
}
function chainModal(it) {
  modal(it.title, (b) => {
    b.append(el('p', 'a-sub', `${it.sub}・${it.extra.hops}${it.extra.aliases ? `・別名：${it.extra.aliases}` : ''}`));
    for (const [h, texts] of Object.entries(it.extra.chain)) { const d = el('div', 'a-chain'); d.append(el('b', null, `${h} 跳：`), texts.join(' → ')); b.append(d, el('div', null, ' ')); }
  });
}

const fmtTime = (ms) => new Date(ms).toLocaleString('zh-TW', { hour12: false });
function commentRow(c, onChange) {
  const d = el('div', 'a-cm' + (c.status === 'done' ? ' done' : ''));
  d.append(el('div', null, c.text), el('small', null, `${fmtTime(c.createdAt)}${c.status === 'done' ? '　✅ 已處理' : ''}`));
  const r = el('div', 'row');
  const done = el('button', 'ghost', c.status === 'done' ? '↩ 重新開啟' : '✅ 標記已處理'); done.type = 'button';
  done.addEventListener('click', async () => { await api(`comments/${c.id}`, { method: 'POST', body: { status: c.status === 'done' ? 'open' : 'done' } }); onChange(); });
  const del = el('button', 'ghost', '🗑 刪除'); del.type = 'button';
  del.addEventListener('click', async () => { if (confirm('刪除這則留言？')) { await api(`comments/${c.id}`, { method: 'DELETE' }); onChange(); } });
  r.append(done, del); d.append(r);
  return d;
}

async function refreshCounts() {
  const s = await api('summary');
  S.openComments = s.openComments; $('a-open-n').textContent = String(s.openComments);
  const r = await api(`items?type=${S.type}`);
  const by = new Map(r.items.map((i) => [i.key, i.comments]));
  for (const i of S.items) i.comments = by.get(i.key) || 0;
  render();
}

async function commentModal(it) {
  const draw = async () => {
    const all = (await api('comments')).comments.filter((c) => c.key === it.key);
    modal(`💬 ${it.title}`, (b) => {
      b.append(el('p', 'a-sub', `${it.category}${it.sub ? `・${it.sub}` : ''}${it.difficulty ? `・難度 ${it.difficulty}` : ''}`));
      if (!all.length) b.append(el('p', 'a-sub', '還沒有留言。'));
      for (const c of all) b.append(commentRow(c, async () => { await refreshCounts(); await draw(); }));
      const add = el('div', 'a-add'); const ta = el('textarea'); ta.placeholder = '想怎麼改？（例如：作品名要改成…／這題太難，降成 1／翻譯怪怪的…）'; ta.maxLength = 500;
      const btn = el('button', 'primary', '送出留言'); btn.type = 'button';
      btn.addEventListener('click', async () => { const text = ta.value.trim(); if (!text) return; await api('comments', { method: 'POST', body: { key: it.key, title: it.title, text } }); await refreshCounts(); await draw(); });
      add.append(ta, btn); b.append(add);
    });
  };
  await draw();
}

async function commentsOverview(showDone = false) {
  const list = (await api('comments')).comments.filter((c) => showDone || c.status === 'open').sort((a, b) => b.createdAt - a.createdAt);
  modal(`💬 留言總覽（${list.filter((c) => c.status === 'open').length} 則待處理）`, (b) => {
    const bar = el('div', 'row');
    const copy = el('button', 'primary', '📋 複製成 Markdown（貼給 Claude）'); copy.type = 'button';
    copy.addEventListener('click', async () => { const md = await api(`comments.md?status=${showDone ? 'all' : 'open'}`); try { await navigator.clipboard.writeText(md); copy.textContent = '✅ 已複製'; } catch { const ta = el('textarea'); ta.value = md; ta.style.width = '100%'; ta.style.height = '200px'; b.append(ta); ta.select(); } });
    const tog = el('button', 'ghost', showDone ? '只看待處理' : '連已處理的一起看'); tog.type = 'button';
    tog.addEventListener('click', () => commentsOverview(!showDone));
    bar.append(copy, tog); b.append(bar);
    if (!list.length) b.append(el('p', 'a-sub', '沒有留言。'));
    let last = null;
    for (const c of list) {
      if (c.key !== last) { b.append(el('div', 'a-cmgrp', `[${(S.types.find((t) => t.id === c.type) || { label: c.type }).label}] ${c.title || c.key}`)); last = c.key; }
      b.append(commentRow(c, async () => { await refreshCounts(); await commentsOverview(showDone); }));
    }
  });
}

// ===================== 綁定 =====================
$('a-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api('login', { method: 'POST', body: { password: $('a-pw').value } }); await start(); } catch (err) { $('a-err').textContent = err.message; }
});
$('a-logout').addEventListener('click', async () => { try { await api('logout', { method: 'POST', body: {} }); } catch { /* ignore */ } showLogin(''); });
$('a-comments-btn').addEventListener('click', () => commentsOverview(false));
let qTimer = null;
$('a-q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(() => { S.q = $('a-q').value.trim(); S.page = 0; render(); }, 150); });
$('a-cat').addEventListener('change', () => { S.cat = $('a-cat').value; S.page = 0; render(); });
$('a-diff').addEventListener('change', () => { S.diff = $('a-diff').value; S.page = 0; render(); });
$('a-sort').addEventListener('change', () => { S.sort = $('a-sort').value; render(); });
$('a-dir').addEventListener('click', () => { S.dir *= -1; render(); });
$('a-prev').addEventListener('click', () => { S.page--; render(); scrollTo(0, 0); });
$('a-next').addEventListener('click', () => { S.page++; render(); scrollTo(0, 0); });

start();
