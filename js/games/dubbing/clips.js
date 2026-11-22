// 配音大師的 YouTube 片段庫（大廳用）：勾選／篩選／隨機挑、預覽、登記新片段。
// 片段只存「哪支影片＋起迄秒數」（見 clipref.js），影片本身一直在 YouTube 上，不佔伺服器空間。
import { el } from '../../hub/view.js';
import { YtStage } from './stage.js';
import { CLIP_MAX, CLIP_MIN, extractYtId, fmtSec, normRange, parseTime } from './clipref.js';

const PICK_N = 5;

/**
 * @param {{root:HTMLElement, auth:()=>({room:string,pid:string}|null), onChange:()=>void, onPreview:(clip:object)=>void}} o
 *   auth：目前的房間代碼與自己的 id（新增／刪除片段時伺服器要驗證你在房間裡）
 */
export function createClipLibrary({ root, auth, onChange, onPreview }) {
  let clips = null; let loadErr = '';
  let selected = new Set();
  let editable = false;
  let query = ''; let tag = '';
  let reg = null; // 片段登記面板（第一次打開才建）

  const byRef = () => new Map((clips || []).map((c) => [c.ref, c]));
  const tagsOf = () => [...new Set((clips || []).flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b));
  const visible = () => {
    const q = query.trim().toLowerCase();
    return (clips || []).filter((c) => (!tag || c.tags.includes(tag)) && (!q || c.title.toLowerCase().includes(q) || c.tags.some((t) => t.toLowerCase().includes(q))));
  };

  // ===== 骨架（只建一次，搜尋框才不會在重新繪製時掉焦點） =====
  const bar = el('div', 'dub-clipbar');
  const search = el('input'); search.type = 'search'; search.placeholder = '🔍 搜尋標題或標籤'; search.maxLength = 30;
  search.addEventListener('input', () => { query = search.value; renderList(); });
  const refreshBtn = el('button', 'dub-mini', '🔄'); refreshBtn.type = 'button'; refreshBtn.title = '重新載入片段庫';
  refreshBtn.addEventListener('click', () => api.reload());
  const addBtn = el('button', 'dub-mini accent', '＋ 新增片段'); addBtn.type = 'button';
  addBtn.addEventListener('click', toggleRegistrar);
  bar.append(search, refreshBtn, addBtn);
  const regBox = el('div', 'dub-reg hidden');
  const tagBox = el('div', 'dub-tags');
  const actBox = el('div', 'dub-clipact');
  const listBox = el('div');
  root.append(bar, regBox, tagBox, actBox, listBox);

  function renderTags() {
    tagBox.replaceChildren();
    const tags = tagsOf();
    if (!tags.length) return;
    const chip = (name, label) => {
      const b = el('button', 'dub-tag' + (tag === name ? ' on' : ''), label); b.type = 'button';
      b.addEventListener('click', () => { tag = tag === name ? '' : name; renderTags(); renderList(); });
      return b;
    };
    tagBox.append(chip('', '全部'), ...tags.map((t) => chip(t, `#${t}`)));
  }

  function renderList() {
    listBox.replaceChildren(); actBox.replaceChildren();
    if (loadErr) { listBox.append(el('p', 'dub-note', loadErr)); return; }
    if (!clips) { listBox.append(el('p', 'dub-note', '載入片段庫中…')); return; }
    const map = byRef();
    const orphans = [...selected].filter((r) => !map.has(r)); // 已勾選但不在片段庫（被刪掉了）：還是能玩，要讓房主看得到、取消得掉
    const list = visible();
    if (!clips.length && !orphans.length) {
      listBox.append(el('p', 'dub-note', '片段庫還是空的。按右上角「＋ 新增片段」，貼上 YouTube 網址、選好起迄秒數就能加入。'));
      return;
    }
    // 操作列：全選／隨機／清除
    if (list.length) {
      const all = document.createElement('input'); all.type = 'checkbox'; all.disabled = !editable;
      all.checked = list.every((c) => selected.has(c.ref));
      all.addEventListener('change', () => { list.forEach((c) => (all.checked ? selected.add(c.ref) : selected.delete(c.ref))); changed(); });
      const lb = el('label', 'dub-link', `全選目前列出的 ${list.length} 個`); lb.prepend(all);
      actBox.append(lb);
      if (editable) {
        const dice = el('button', 'dub-mini', `🎲 隨機挑 ${Math.min(PICK_N, list.length)} 個`); dice.type = 'button';
        dice.addEventListener('click', () => {
          const pool = [...list]; selected = new Set();
          for (let i = 0; i < PICK_N && pool.length; i++) selected.add(pool.splice(Math.floor(Math.random() * pool.length), 1)[0].ref);
          changed();
        });
        const none = el('button', 'dub-mini', '清除勾選'); none.type = 'button';
        none.addEventListener('click', () => { selected = new Set(); changed(); });
        actBox.append(dice, none);
      }
    }
    const ul = el('ul', 'dub-files');
    orphans.forEach((r) => {
      const li = el('li', 'dub-file');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = true; cb.disabled = !editable;
      cb.addEventListener('change', () => { selected.delete(r); changed(); });
      const lb = el('label', 'dub-link', `🎬 ${r}（不在片段庫）`); lb.prepend(cb);
      li.append(lb); ul.append(li);
    });
    if (!list.length) ul.append(el('li', 'dub-note', '沒有符合的片段'));
    list.forEach((c) => ul.append(row(c)));
    listBox.append(ul);
  }

  function row(c) {
    const li = el('li', 'dub-file');
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.disabled = !editable; cb.checked = selected.has(c.ref);
    cb.addEventListener('change', () => { if (cb.checked) selected.add(c.ref); else selected.delete(c.ref); changed(); });
    const lb = el('label', 'dub-link');
    const info = el('span', 'dub-clipinfo');
    info.append(el('span', null, `🎬 ${c.title}`), el('small', 'dub-meta', `${fmtSec(c.start)}–${fmtSec(c.end)}・${c.duration} 秒${c.tags.length ? '・' + c.tags.map((t) => `#${t}`).join(' ') : ''}`));
    lb.append(cb, info);
    const pv = el('button', 'dub-mini', '預覽'); pv.type = 'button';
    pv.addEventListener('click', () => onPreview(c));
    li.append(lb, pv);
    if (editable) {
      const del = el('button', 'dub-mini danger', '🗑'); del.type = 'button'; del.title = '從片段庫刪除（房主）';
      del.addEventListener('click', () => removeClip(c));
      li.append(del);
    }
    return li;
  }

  function changed() { renderList(); onChange(); }

  async function removeClip(c) {
    if (!confirm(`從片段庫刪除「${c.title}」？（所有房間共用，刪掉就沒了）`)) return;
    const a = auth();
    if (!a) return;
    try {
      const r = await fetch('/api/dubbing/clips/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...a, ref: c.ref }) });
      const j = await r.json();
      if (!j.success) throw new Error(j.message || '刪除失敗');
    } catch (e) { alert(e.message || '刪除失敗'); return; }
    selected.delete(c.ref);
    await api.reload();
    onChange();
  }

  // ===== 登記新片段 =====
  function toggleRegistrar() {
    if (!reg) reg = buildRegistrar();
    const open = regBox.classList.toggle('hidden') === false;
    addBtn.textContent = open ? '✖ 收起' : '＋ 新增片段';
    if (!open) reg.pause();
  }

  function buildRegistrar() {
    const S = { ytId: null, raw: null, broken: false, timer: 0, titleTimer: 0 };
    const field = (label, input) => { const l = el('label', 'dub-regf'); l.append(el('span', null, label), input); return l; };
    const text = (ph, max) => { const i = el('input'); i.type = 'text'; i.placeholder = ph; i.maxLength = max; return i; };
    const timeIn = () => { const i = text('0:00', 9); i.inputMode = 'decimal'; return i; };

    const hint = el('p', 'dub-note', `貼上 YouTube 網址 → 播放找到那句台詞 → 暫停在開頭按「⏺ 設為起點」、在結尾按「⏺ 設為終點」。好片段通常 5～15 秒、1～2 個人說話、靜音也看得懂在演什麼。（長度限 ${CLIP_MIN}～${CLIP_MAX} 秒）`);
    const url = text('https://www.youtube.com/watch?v=…（網址帶 ?t=75 會自動跳到那裡）', 200);
    const loadBtn = el('button', 'dub-mini accent', '載入影片'); loadBtn.type = 'button';
    const urlRow = el('div', 'dub-regrow'); urlRow.append(url, loadBtn);
    const view = el('div', 'dub-regview hidden');
    const stage = new YtStage(view, { sound: true, controls: true });

    const start = timeIn(); const end = timeIn();
    const setStart = el('button', 'dub-mini', '⏺ 設為起點'); setStart.type = 'button';
    const setEnd = el('button', 'dub-mini', '⏺ 設為終點'); setEnd.type = 'button';
    const len = el('span', 'dub-reglen');
    const trialBtn = el('button', 'dub-mini', '▶ 試播這段'); trialBtn.type = 'button';
    const timeRow = el('div', 'dub-regrow wrap');
    const grp = (f, b) => { const g = el('div', 'dub-regtime'); g.append(f, b); return g; };
    timeRow.append(grp(field('起點', start), setStart), grp(field('終點', end), setEnd), len, trialBtn);
    const title = text('標題（留空就用 YouTube 的影片標題）', 80);
    const tags = text('標籤，用逗號分隔，例如：動物, 搞笑, 默片', 60);
    const submit = el('button', 'big primary', '加入片段庫'); submit.type = 'button';
    const msg = el('span', 'dub-regmsg');
    const form = el('div', 'dub-regform hidden');
    const act = el('div', 'dub-regrow'); act.append(submit, msg);
    form.append(timeRow, field('標題', title), field('標籤', tags), act);
    regBox.append(hint, urlRow, view, form);

    const say = (t, bad = false) => { msg.textContent = t; msg.classList.toggle('bad', bad); };
    const range = () => { const s = parseTime(start.value); const e = parseTime(end.value); return s == null || e == null ? null : normRange(s, e); };
    const refreshLen = () => {
      const r = range();
      const both = !!(start.value.trim() && end.value.trim()); // 只填了一邊時先不報錯
      len.textContent = r ? `長度 ${r.duration} 秒` : (both ? `⚠ 起訖不合理（${CLIP_MIN}～${CLIP_MAX} 秒）` : '');
      len.classList.toggle('bad', !r && both);
    };
    start.addEventListener('input', refreshLen); end.addEventListener('input', refreshLen);

    const pause = () => { clearInterval(S.timer); try { if (S.raw) S.raw.pauseVideo(); } catch { /* ignore */ } stage.stop(); };

    async function loadVideo() {
      const found = extractYtId(url.value);
      if (!found) return say('看不懂這個網址：請貼 YouTube 影片的網址（watch、youtu.be、shorts 都可以）', true);
      say('載入中…'); S.broken = false; S.ytId = found.ytId;
      view.classList.remove('hidden'); form.classList.remove('hidden');
      stage.cb = { onFail: (m) => { S.broken = true; say(`${m}，這支不能用`, true); } };
      try { S.raw = await stage.raw(); } catch (e) { return say(e.message, true); }
      stage.err.classList.add('hidden');
      S.raw.cueVideoById({ videoId: found.ytId, startSeconds: found.start });
      if (found.start > 0) { start.value = fmtSec(found.start); end.value = ''; refreshLen(); }
      say('');
      clearInterval(S.titleTimer);
      let tries = 0;
      S.titleTimer = setInterval(() => { // 影片載好後才讀得到標題，當作預設值（沒填才填）
        let t = '';
        try { t = (S.raw.getVideoData() || {}).title || ''; } catch { /* ignore */ }
        if (t || ++tries > 12 || S.broken) { clearInterval(S.titleTimer); if (t && !title.value) title.value = [...t].slice(0, 80).join(''); }
      }, 500);
    }
    loadBtn.addEventListener('click', loadVideo);
    url.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadVideo(); });

    const grab = (input) => () => {
      if (!S.raw) return;
      try { input.value = fmtSec(S.raw.getCurrentTime()); } catch { return; }
      refreshLen();
    };
    setStart.addEventListener('click', grab(start));
    setEnd.addEventListener('click', grab(end));

    trialBtn.addEventListener('click', () => {
      const r = range();
      if (!S.raw || !r) return say('先設定好起點與終點', true);
      say('');
      clearInterval(S.timer);
      S.raw.seekTo(r.start, true); S.raw.playVideo();
      const t0 = Date.now();
      S.timer = setInterval(() => {
        let t = 0; let st = -1;
        try { t = S.raw.getCurrentTime(); st = S.raw.getPlayerState(); } catch { clearInterval(S.timer); return; }
        const playedLong = Date.now() - t0 > 1500;
        if (t >= r.end || (playedLong && (st === 2 || st === 0)) || Date.now() - t0 > (CLIP_MAX + 5) * 1000) { clearInterval(S.timer); try { S.raw.pauseVideo(); } catch { /* ignore */ } }
      }, 100);
    });

    submit.addEventListener('click', async () => {
      const a = auth();
      const r = range();
      if (!a) return say('要先進入房間才能新增片段', true);
      if (!S.ytId || S.broken) return say('先載入一支可以播放的影片', true);
      if (!r) return say(`起訖時間不合理（片段長度要 ${CLIP_MIN}～${CLIP_MAX} 秒，終點要大於起點）`, true);
      submit.disabled = true; say('檢查並加入中…');
      try {
        const res = await fetch('/api/dubbing/clips', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...a, ytId: S.ytId, start: r.start, end: r.end, title: title.value, tags: tags.value }) });
        const j = await res.json();
        if (!j.success) throw new Error(j.message || '加入失敗');
        say(`✅ 已加入「${j.clip.title}」${editable ? '（已自動勾選）' : '（請房主在片段庫勾選）'}`);
        if (editable) selected.add(j.clip.ref);
        start.value = ''; end.value = ''; title.value = ''; refreshLen(); // 保留標籤與影片，方便從同一支影片連續登記
        await api.reload();
        if (editable) onChange();
      } catch (e) { say(e.message || '加入失敗', true); } finally { submit.disabled = false; }
    });

    return { pause };
  }

  const api = {
    getSelected: () => [...selected],
    size: () => selected.size,
    /** 以伺服器設定為準；canEdit = 是否為房主 */
    sync(refs, canEdit) {
      const same = refs.join('|') === [...selected].join('|') && canEdit === editable;
      selected = new Set(refs); editable = canEdit;
      if (!same) renderList();
    },
    async load() {
      if (clips) return;
      try {
        const r = await fetch('/api/dubbing/clips');
        const j = await r.json();
        if (!j.success) throw new Error(j.message);
        clips = j.clips; loadErr = '';
      } catch { loadErr = '無法載入片段庫（伺服器沒有開，或網址不對）'; clips = null; }
      renderTags(); renderList();
    },
    reload() { clips = null; return this.load(); },
    /** 離開大廳時：停掉登記面板裡的影片 */
    stop() { if (reg) reg.pause(); },
  };
  renderList();
  return api;
}
