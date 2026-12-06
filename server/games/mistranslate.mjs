// 亂翻台詞：顯示一句被「亂翻」過的台詞（中→外語→…→中），大家猜它出自哪部作品。
//
// 題庫（data/mistranslate.json，由 scripts/build-mistranslate.mjs 預先翻好；遊戲中完全不呼叫翻譯）：原台詞、作品名、別名、年份、類型、角色、各跳數的翻譯鏈。
// 題目有兩種（kind）：'work' 作品台詞（猜出自哪部作品）、'person' 現實人物名言（猜是誰說的；此時 work 欄位放人名、genre 放領域、character 放身分）。
// 選項只會從同一種 kind 裡挑；每個系列（series，預設＝作品名）一場最多出 2 題，避免同一系列（例如魔戒）佔滿。
// 難度由「翻譯跳數」決定：5 跳起步，最多 20 跳（題庫預產 5/8/10/12/15/20 跳；越多跳漂得越遠）。
// 作答：沿用猜歌的 8 選 1（choice）或打字搜尋（typing，伺服器用模糊比對含別名判對）。
// 提示：作答期間依時間逐步公開（類型 → 年份 → 角色名），全房間同步；越晚答對分數越低，每個已公開的提示扣 20 分。
// 計分：答對 100 分 + 速度加成（最多 50）− 20 × 作答時已公開的提示數（最少 10 分）。
// 揭曉時才顯示每一跳的翻譯結果、原句與作品。
//
// 階段：ask → reveal → … → final
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../bank.mjs';
import { MAX_PLAYERS, num, oneOf, shuffle } from '../protocol.mjs';
import { GameBase } from './base.mjs';
import { matches, norm } from '../fuzzy.mjs';

const DEFAULTS = { rounds: 10, hops: 5, mode: 'choice', answerSec: 30, source: 'all' };
export const MAX_PER_SERIES = 2;
export const SCORE = { base: 100, speed: 50, hintCost: 20, min: 10 };
/** 提示公開的時間點（秒，以 30 秒為準；作答時間不同時依比例縮放）：類型、年份、角色名 */
export const HINT_AT = [10, 20, 25];
const MAX_TRIES = 3; // 打字模式每題最多猜幾次

// ===== 題庫 =====
/** [{ id, line, work, aliases, year, genre, character, variants: { '2': { chain: [{lang,text}] }, … } }] */
export let bank = [];
export const bankFile = () => process.env.MISTRANSLATE_FILE || path.join(ROOT, 'data', 'mistranslate.json');
export function loadMistranslate() {
  let lines = [];
  try {
    const f = bankFile();
    if (existsSync(f)) lines = (JSON.parse(readFileSync(f, 'utf8')).lines || []).filter((l) => l && l.line && l.work && l.variants);
  } catch (e) { console.error('讀取亂翻台詞題庫失敗', e.message); }
  bank = lines;
  return bank.length;
}
loadMistranslate();
process.on('SIGHUP', () => { try { loadMistranslate(); } catch (e) { console.error(e); } });

export const kindOf = (l) => (l && l.kind === 'person' ? 'person' : 'work');
const seriesOf = (l) => l.series || l.work;
/** 答案候選（作品或人物）；kind 不給就全部 */
const works = (kind) => {
  const m = new Map();
  for (const l of bank) if ((!kind || kindOf(l) === kind) && !m.has(l.work)) m.set(l.work, { name: l.work, aliases: l.aliases || [], genre: l.genre, year: l.year, kind: kindOf(l) });
  return [...m.values()];
};

/** 抽題：洗牌後同一系列最多 MAX_PER_SERIES 題；不夠 n 題才用被擋下的補滿 */
export function pickDeck(pool, n, cap = MAX_PER_SERIES) {
  const mixed = shuffle(pool.slice());
  const count = new Map(); const deck = []; const rest = [];
  for (const l of mixed) {
    const k = seriesOf(l);
    if ((count.get(k) || 0) < cap) { count.set(k, (count.get(k) || 0) + 1); deck.push(l); } else rest.push(l);
  }
  return deck.length >= n ? deck : deck.concat(rest);
}

/** 計分（純函式）：elapsedMs 作答用了多久、windowMs 作答時間、hints 作答當下已公開幾個提示 */
export function scoreAnswer({ elapsedMs, windowMs, hints }) {
  const ratio = Math.max(0, Math.min(1, 1 - elapsedMs / windowMs));
  return Math.max(SCORE.min, SCORE.base + Math.round(SCORE.speed * ratio) - SCORE.hintCost * Math.max(0, hints));
}

/** 8 選 1 的選項（作品名；真人題則是人名）：正確答案 + 7 個干擾（同種類、優先同類型／領域、年代相近） */
export function buildChoices(line, n = 8) {
  const others = works(kindOf(line)).filter((w) => w.name !== line.work);
  const scored = others.map((w) => ({ w, s: (w.genre && w.genre === line.genre ? -2 : 0) + (w.year && line.year && Math.abs(w.year - line.year) <= 10 ? -1 : 0) + Math.random() }));
  scored.sort((a, b) => a.s - b.s);
  const pick = scored.slice(0, n - 1).map((x) => x.w.name);
  return shuffle([line.work, ...pick]);
}

function rank(rows) {
  const sorted = rows.slice().sort((a, b) => b.score - a.score || b.correct - a.correct || a.nick.localeCompare(b.nick));
  let r = 0;
  return sorted.map((p, i) => { if (i === 0 || p.score !== sorted[i - 1].score || p.correct !== sorted[i - 1].correct) r = i + 1; return { ...p, rank: r }; });
}

export class MistranslateGame extends GameBase {
  static meta = {
    id: 'mistranslate', name: '亂翻台詞', icon: '🌀', min: 1, max: MAX_PLAYERS, roles: ['player', 'spectator'],
    desc: '電影、動漫的經典台詞或名人名言被翻來翻去（中→英→日→…→中）變成怪怪的句子，猜猜它出自哪部作品、是誰說的！提示會隨時間逐步公開，答得越快、用越少提示分數越高。',
  };
  static defaults = DEFAULTS;
  static clean(input, prev = DEFAULTS) {
    const s = input && typeof input === 'object' ? input : {};
    return {
      rounds: num(s.rounds ?? prev.rounds, 3, 30, prev.rounds),
      hops: num(s.hops ?? prev.hops, 2, 20, prev.hops),
      mode: oneOf(s.mode ?? prev.mode, ['choice', 'typing'], prev.mode),
      answerSec: num(s.answerSec ?? prev.answerSec, 15, 60, prev.answerSec),
      source: oneOf(s.source ?? prev.source ?? 'all', ['all', 'work', 'person'], prev.source ?? 'all'),
    };
  }
  static info() {
    const hops = {};
    for (const l of bank) for (const h of Object.keys(l.variants)) hops[h] = (hops[h] || 0) + 1;
    const kinds = { work: 0, person: 0 };
    for (const l of bank) kinds[kindOf(l)]++;
    return { lines: bank.length, hops, kinds, works: works().map((w) => ({ name: w.name, aliases: w.aliases, kind: w.kind })) };
  }
  static restore() { return null; }

  constructor(hub, settings) {
    super(hub, settings);
    this.phase = 'ask';
    this.deck = [];
    this.qi = -1;
    this.total = 0;
    this.q = null;
    this.lastReveal = null;
    this.lastFinal = null;
  }

  _ms(key, sec) { return this.T[key] ?? sec * 1000; }
  _pool() {
    const src = this.settings.source || 'all';
    return bank.filter((l) => l.variants[String(this.settings.hops)] && (src === 'all' || kindOf(l) === src));
  }
  check() {
    if (!this._pool().length) return { code: 'EMPTY', msg: `題庫裡沒有符合條件（${this.settings.hops} 跳、${{ all: '全部', work: '作品台詞', person: '人物名言' }[this.settings.source || 'all']}）的台詞（請先執行 scripts/build-mistranslate.mjs 建立題庫）` };
    return null;
  }

  start() {
    const pool = this._pool();
    this.deck = pickDeck(pool, Math.min(this.settings.rounds, pool.length));
    this.total = Math.min(this.settings.rounds, this.deck.length);
    for (const m of this.hub.players.values()) this.seat(m, { score: 0, correct: 0, spectator: m.role !== 'player', ms: 0 });
    this.qi = -1;
    this._next();
  }

  canJoin() { return true; }
  _players() { return [...this.seats.values()].filter((s) => !s.spectator); }
  _active(id) { const s = this.seats.get(id); return !!s && !s.spectator && (s.connected || Date.now() - s.lastSeen <= this.T.staleMs); }

  // ===== 題目 =====
  _next() {
    this.clearTimers();
    this.qi++;
    if (this.qi >= this.total) return this._final();
    const line = this.deck[this.qi];
    const v = line.variants[String(this.settings.hops)];
    const windowMs = this._ms('answerMs', this.settings.answerSec);
    const choices = this.settings.mode === 'choice' ? buildChoices(line) : null;
    this.q = {
      idx: this.qi + 1, line, text: v.chain[v.chain.length - 1].text, chain: v.chain, choices, windowMs,
      startedAt: Date.now(), endsAt: Date.now() + windowMs, answers: new Map(), hints: [], hintTimes: [],
    };
    this.phase = 'ask';
    this.lastReveal = null;
    for (const s of this._players()) { s.tries = 0; }
    this.broadcast(this._qMsg());
    this._broadcastState();
    this._scheduleHints();
    this.after('end', windowMs, () => this._reveal());
  }

  _qMsg() {
    const q = this.q;
    return { t: 'q', idx: q.idx, total: this.total, kind: kindOf(q.line), text: q.text, hops: this.settings.hops, mode: this.settings.mode, choices: q.choices, endsAt: q.endsAt, serverNow: Date.now(), hints: q.hints };
  }

  _hintList() {
    const l = this.q.line;
    const person = kindOf(l) === 'person';
    const len = person ? `人名共 ${[...l.work].length} 個字` : `作品名共 ${[...l.work].length} 個字`;
    return [
      { kind: 'genre', text: l.genre ? `${person ? '領域' : '類型'}：${l.genre}` : null },
      { kind: 'year', text: l.year ? `年份：${l.year}` : null },
      { kind: 'character', text: l.character ? `${person ? '身分' : '角色'}：${l.character}` : len },
    ].map((h, i) => ({ ...h, text: h.text || (i === 0 ? len : '再想想看…') }));
  }

  _scheduleHints() {
    const q = this.q;
    const list = this._hintList();
    list.forEach((h, i) => {
      const at = Math.min((HINT_AT[i] / 30) * q.windowMs, q.windowMs - Math.min(3000, q.windowMs / 10));
      this.after(`hint${i}`, this.T.hintMs ? this.T.hintMs * (i + 1) : at, () => this._hint(i, h));
    });
  }

  _hint(i, h) {
    const q = this.q;
    if (!q || this.phase !== 'ask' || q.hints.length !== i) return;
    q.hints.push(h);
    this.broadcast({ t: 'hint', idx: q.idx, n: q.hints.length, kind: h.kind, text: h.text });
  }

  // ===== 作答 =====
  _onAnswer(p, msg) {
    const q = this.q;
    if (!q || this.phase !== 'ask' || p.spectator) return;
    const cur = q.answers.get(p.id);
    if (cur && cur.ok) return;
    let ok = false;
    if (this.settings.mode === 'choice') {
      if (cur) return; // 選擇題只能答一次
      const k = Math.round(Number(msg.choice));
      if (!Number.isInteger(k) || k < 0 || k >= q.choices.length) return;
      ok = q.choices[k] === q.line.work;
    } else {
      const text = typeof msg.text === 'string' ? [...msg.text.replace(/[\u0000-\u001f\u007f<>]/g, '').trim()].slice(0, 40).join('') : '';
      if (!text) return;
      if ((p.tries || 0) >= MAX_TRIES) return;
      p.tries = (p.tries || 0) + 1;
      ok = matches(text, [q.line.work, ...(q.line.aliases || [])]);
      if (!ok && norm(text) && p.tries < MAX_TRIES) { this.send(p.conn, { t: 'wrong', idx: q.idx, tries: p.tries, left: MAX_TRIES - p.tries }); return; }
    }
    const elapsed = Date.now() - q.startedAt;
    const hints = q.hints.length;
    const gain = ok ? scoreAnswer({ elapsedMs: elapsed, windowMs: q.windowMs, hints }) : 0;
    q.answers.set(p.id, { ok, gain, ms: elapsed, hints });
    if (ok) { p.score += gain; p.correct++; }
    this.send(p.conn, { t: 'result', idx: q.idx, ok, gain, hints });
    this._broadcastState();
    if (this._allDone()) this._reveal();
  }

  _allDone() {
    const q = this.q;
    const act = this._players().filter((s) => this._active(s.id));
    return act.length > 0 && act.every((s) => { const a = q.answers.get(s.id); return a && (a.ok || this.settings.mode === 'choice' || (s.tries || 0) >= MAX_TRIES); });
  }

  _reveal() {
    const q = this.q;
    if (!q || this.phase !== 'ask') return;
    this.clearTimers();
    this.phase = 'reveal';
    const l = q.line;
    const last = this.qi + 1 >= this.total;
    this.lastReveal = {
      t: 'reveal', idx: q.idx, total: this.total, last, hops: this.settings.hops,
      kind: kindOf(l), line: l.line, work: l.work, aliases: l.aliases || [], year: l.year, genre: l.genre, character: l.character,
      chain: [{ lang: 'zh-TW', text: l.line }, ...q.chain],
      results: this._players().map((s) => { const a = q.answers.get(s.id); return { id: s.id, nick: s.nick, answered: !!a, ok: !!(a && a.ok), gain: a ? a.gain : 0, ms: a ? a.ms : null }; }),
      ranking: this._ranking(), nextAt: Date.now() + this.T.turnEndMs, serverNow: Date.now(),
    };
    this.broadcast(this.lastReveal);
    this._broadcastState();
    this.after('next', this.T.turnEndMs, () => this._advance());
  }

  _advance() { if (this.phase === 'reveal') this._next(); }

  _final() {
    this.clearTimers();
    this.phase = 'final';
    this.q = null;
    this.lastFinal = { t: 'final', total: this.total, ranking: this._ranking() };
    this.broadcast(this.lastFinal);
    this._broadcastState();
  }

  // ===== 狀態 =====
  _ranking() { return rank(this._players().map((s) => ({ id: s.id, nick: s.nick, score: s.score, correct: s.correct }))); }
  _stateMsg() {
    const q = this.q;
    return {
      t: 'state', phase: this.phase, serverNow: Date.now(), idx: q ? q.idx : 0, total: this.total, endsAt: q && this.phase === 'ask' ? q.endsAt : null,
      answered: q ? this._players().filter((s) => q.answers.has(s.id)).length : 0, need: this._players().length,
      players: [...this.seats.values()].map((s) => ({ id: s.id, nick: s.nick, connected: s.connected, score: s.score, spectator: s.spectator, answered: !!(q && q.answers.has(s.id)) })),
    };
  }
  _broadcastState() { this.broadcast(this._stateMsg()); }

  snapshot(conn, member) {
    const q = this.q;
    if (q && this.phase === 'ask') {
      this.send(conn, this._qMsg());
      const a = member && q.answers.get(member.id);
      if (a) this.send(conn, { t: 'result', idx: q.idx, ok: a.ok, gain: a.gain, hints: a.hints });
    }
    if (this.phase === 'reveal' && this.lastReveal) this.send(conn, this.lastReveal);
    if (this.phase === 'final' && this.lastFinal) this.send(conn, this.lastFinal);
  }

  onJoin(member) { this.seat(member, { score: 0, correct: 0, spectator: true, ms: 0 }); this._broadcastState(); }
  onReconnect() { this._broadcastState(); }
  onDisconnect() { this._broadcastState(); }
  onLeave(member) {
    this.seats.delete(member.id);
    if (this.phase === 'final') return;
    if (!this._players().length) return this._final();
    if (this.phase === 'ask' && this._allDone()) return this._reveal();
    this._broadcastState();
  }

  handle(conn, msg) {
    const p = this.seatOf(conn);
    if (!p) return;
    const host = this.isHost(p);
    switch (msg.t) {
      case 'ans': this._onAnswer(p, msg); break;
      case 'next': if (host && this.phase === 'reveal') this._advance(); break;
      case 'skip': if (host && this.phase === 'ask') this._reveal(); break;
      case 'end': if (host && this.phase !== 'final') this._final(); break;
      default: break;
    }
  }

  tick() {
    if (this.phase === 'ask' && this.q && this._allDone()) this._reveal();
  }

  serialize() { return null; }
}
