// 假畫家：大家輪流在同一張畫布上各畫一條連續線，其中混著一位不知道題目的「假畫家」。
//
// 每回合：隨機一人是假畫家，只收到「類別」；其他人收到「類別＋題目」。每人每筆限時（預設 15 秒）、一條連續線，共畫兩圈（作畫階段不講話）。
// 之後自由討論、同時投票指認。假畫家若被「嚴格過半」的票指認，還有一次機會猜題目（模糊比對含別名）；猜中就反敗為勝。
//
// 階段：intro（發身分）→ draw（輪流畫）→ discuss（討論）→ vote（投票）→ guess（假畫家猜題，只有被抓到才有）→ reveal（揭曉＋回放）→ … → final
// 題目只傳給真畫家（sendTo + snapshot 重連補發），假畫家的連線拿不到題目；題庫沿用合力塗鴉（data/draw.json）。
import { MAX_PLAYERS, num, oneOf, shuffle } from '../protocol.mjs';
import { GameBase } from './base.mjs';
import { CoopDrawGame, CONCRETE, CONCRETE_CATS, bank } from './coopdraw.mjs';
import { matches } from '../fuzzy.mjs';
import { Ballot, isMajority } from './votes.mjs';
import { PALETTE, newStroke, sanitizeBatch, logOp } from '../../js/games/common/strokes.js';

const ALL = '__all__';
const MIN_PLAYERS = 4;
const MAX_OPS = 1500;

export const SCORE = { catch: 2, guessRight: 2, escape: 3 };
const LEVELS = { easy: ['easy'], all: ['easy', 'medium'], hard: ['medium', 'hard'], any: ['easy', 'medium', 'hard'] };
const DEFAULTS = { category: CONCRETE, difficulty: 'easy', rounds: 0, drawSec: 15, laps: 2, discussSec: 90 };

/** 計分（純函式）：caught = 假畫家被抓到；guessed = 假畫家猜中題目。回傳 id → 分數增減 */
export function scoreRound({ faker, players, caught, guessed }) {
  const gain = {};
  for (const id of players) gain[id] = 0;
  if (!caught) gain[faker] = SCORE.escape;
  else if (guessed) gain[faker] = SCORE.guessRight;
  else for (const id of players) if (id !== faker) gain[id] = SCORE.catch;
  return gain;
}

function rank(rows) {
  const sorted = rows.slice().sort((a, b) => b.score - a.score || a.nick.localeCompare(b.nick));
  let r = 0;
  return sorted.map((p, i) => { if (i === 0 || p.score !== sorted[i - 1].score) r = i + 1; return { ...p, rank: r }; });
}

export class FakeArtistGame extends GameBase {
  static meta = {
    id: 'fakeartist', name: '假畫家', icon: '🕵️', min: MIN_PLAYERS, max: 8, roles: ['player', 'spectator'],
    desc: '大家輪流畫一條線合力畫出題目，但有一位假畫家根本不知道題目！討論、投票抓出他；被抓到的假畫家還有一次猜題翻盤的機會。至少 4 人。',
  };
  static defaults = DEFAULTS;
  static clean(input, prev = DEFAULTS) {
    const s = input && typeof input === 'object' ? input : {};
    const cat = s.category ?? prev.category;
    return {
      category: cat === ALL || cat === CONCRETE || bank[cat] ? cat : prev.category,
      difficulty: oneOf(s.difficulty ?? prev.difficulty, Object.keys(LEVELS), prev.difficulty),
      rounds: num(s.rounds ?? prev.rounds, 0, 8, prev.rounds), // 0 = 每人當一次假畫家
      drawSec: num(s.drawSec ?? prev.drawSec, 8, 30, prev.drawSec),
      laps: num(s.laps ?? prev.laps, 1, 3, prev.laps),
      discussSec: num(s.discussSec ?? prev.discussSec, 20, 180, prev.discussSec),
    };
  }
  static info() { return CoopDrawGame.info(); }
  static restore() { return null; }

  constructor(hub, settings) {
    super(hub, settings);
    this.phase = 'intro';
    this.order = [];
    this.ri = -1;
    this.round = null;
    this.deck = [];
    this.deckPos = 0;
    this.lastReveal = null;
    this.lastFinal = null;
    this.total = 0;
  }

  _ms(key, sec) { return this.T[key] ?? sec * 1000; }
  poolWords() {
    const s = this.settings;
    const lv = LEVELS[s.difficulty] || LEVELS.all;
    const cats = s.category === ALL ? Object.entries(bank) : s.category === CONCRETE ? CONCRETE_CATS.map((c) => [c, bank[c] || []]) : [[s.category, bank[s.category] || []]];
    const seen = new Set();
    const out = [];
    for (const [cat, list] of cats) for (const w of list) if (lv.includes(w.lvl) && !seen.has(w.word)) { seen.add(w.word); out.push({ ...w, cat }); }
    return out;
  }

  check() {
    if (!this.poolWords().length) return { code: 'EMPTY', msg: '這個分類沒有題目' };
    const n = [...this.hub.players.values()].filter((m) => m.connected && m.role === 'player').length;
    if (n < MIN_PLAYERS) return { code: 'MIN', msg: `假畫家至少需要 ${MIN_PLAYERS} 位玩家（3 人太容易猜出來）` };
    return null;
  }

  start() {
    this.deck = shuffle(this.poolWords());
    this.deckPos = 0;
    this.order = shuffle([...this.hub.players.values()].filter((m) => m.connected && m.role === 'player'));
    for (const m of this.hub.players.values()) this.seat(m, { score: 0, caught: 0, fooled: 0, spectator: !this.order.includes(m) });
    this.order = this.order.map((m) => m.id);
    this.total = this.settings.rounds || this.order.length;
    this.ri = -1;
    this._beginRound();
  }

  canJoin() { return true; }

  // ===== 成員 =====
  _players() { return [...this.seats.values()].filter((s) => !s.spectator); }
  _active(id) { const s = this.seats.get(id); return !!s && !s.spectator && (s.connected || Date.now() - s.lastSeen <= this.T.staleMs); }
  _activeIds() { return this._players().filter((s) => this._active(s.id)).map((s) => s.id); }
  _nextWord() {
    if (this.deckPos >= this.deck.length) { this.deck = shuffle(this.deck); this.deckPos = 0; }
    return this.deck[this.deckPos++];
  }

  // ===== 回合 =====
  _beginRound() {
    this.clearTimers();
    this.ri++;
    const ids = this._activeIds();
    if (this.ri >= this.total || ids.length < MIN_PLAYERS) return this._final();
    // 假畫家：依入場順序輪流（跳過不在線的人）
    let faker = null;
    for (let k = 0; k < this.order.length && !faker; k++) {
      const id = this.order[(this.ri + k) % this.order.length];
      if (ids.includes(id)) faker = id;
    }
    const w = this._nextWord();
    const colors = new Map();
    shuffle(PALETTE).forEach((c, i) => { if (ids[i]) colors.set(ids[i], c); });
    const seq = shuffle(ids);
    const turns = [];
    for (let l = 0; l < this.settings.laps; l++) turns.push(...seq);
    this.round = {
      idx: this.ri + 1, faker, word: w.word, answers: w.answers, cat: w.cat, ids, colors, turns, ti: -1, drawer: null,
      ops: [], stroke: newStroke(), ready: new Set(), ballot: null, accused: null, guess: null, endsAt: null, tally: null,
    };
    this.phase = 'intro';
    this.lastReveal = null;
    this.broadcast({ t: 'canvas', idx: this.round.idx, ops: [] });
    for (const id of ids) this._sendRole(id);
    this._broadcastState();
    this.after('phase', this._ms('introMs', 5), () => this._nextTurn());
  }

  _sendRole(id) {
    const r = this.round; const seat = this.seats.get(id);
    if (!r || !seat || !r.ids.includes(id)) return;
    const fake = id === r.faker;
    this.sendTo(seat, { t: 'role', idx: r.idx, faker: fake, cat: r.cat, word: fake ? null : r.word });
  }

  _nextTurn() {
    const r = this.round;
    if (!r || (this.phase !== 'draw' && this.phase !== 'intro')) return;
    r.ti++;
    while (r.ti < r.turns.length && !this._active(r.turns[r.ti])) r.ti++;
    if (r.ti >= r.turns.length) return this._discuss();
    r.drawer = r.turns[r.ti];
    r.stroke = newStroke();
    this.phase = 'draw';
    r.endsAt = Date.now() + this._ms('drawMs', this.settings.drawSec);
    this._broadcastState();
    this.after('phase', r.endsAt - Date.now(), () => this._nextTurn());
  }

  _onOps(p, msg) {
    const r = this.round;
    if (!r || this.phase !== 'draw' || p.id !== r.drawer) return;
    const res = sanitizeBatch(msg.ops, { continuous: true, color: r.colors.get(p.id) }, r.stroke);
    r.stroke = res.stroke;
    const accepted = [];
    for (const op of res.ops) {
      const stamped = { ...op, u: p.id, n: r.ti };
      if (!logOp(r.ops, stamped, MAX_OPS)) continue;
      accepted.push(stamped);
    }
    if (accepted.length) this.broadcast({ t: 'ops', u: p.id, ops: accepted });
  }

  _discuss() {
    const r = this.round;
    this.phase = 'discuss';
    r.drawer = null;
    r.endsAt = Date.now() + this._ms('discussMs', this.settings.discussSec);
    this._broadcastState();
    this.after('phase', r.endsAt - Date.now(), () => this._vote());
  }

  _ready(p) {
    const r = this.round;
    if (!r || this.phase !== 'discuss' || !r.ids.includes(p.id)) return;
    r.ready.add(p.id);
    if (this._activeIds().every((id) => r.ready.has(id))) return this._vote();
    this._broadcastState();
  }

  _vote() {
    const r = this.round;
    if (!r || this.phase !== 'discuss') return;
    this.phase = 'vote';
    const ids = this._activeIds();
    r.ballot = new Ballot({ voters: ids, targets: r.ids });
    r.endsAt = Date.now() + this._ms('voteMs', 40);
    this._broadcastState();
    this.after('phase', r.endsAt - Date.now(), () => this._resolveVote());
  }

  _onVote(p, msg) {
    const r = this.round;
    if (!r || this.phase !== 'vote' || !r.ballot) return;
    if (!r.ballot.cast(p.id, msg.target)) return;
    this.send(p.conn, { t: 'myvote', target: msg.target });
    if (r.ballot.done) return this._resolveVote();
    this._broadcastState();
  }

  _resolveVote() {
    const r = this.round;
    if (!r || this.phase !== 'vote') return;
    this.clearTimers();
    const tally = r.ballot.tally();
    r.tally = tally;
    const leaders = r.ballot.leaders();
    const top = leaders.length === 1 ? leaders[0] : null;
    r.accused = top && isMajority(tally.get(top), r.ballot.total) ? top : null; // 嚴格過半才算指認成功
    if (r.accused === r.faker) {
      this.phase = 'guess';
      r.endsAt = Date.now() + this._ms('guessMs', 25);
      this._broadcastState();
      this.after('phase', r.endsAt - Date.now(), () => this._finishGuess(null));
      return;
    }
    this._reveal({ caught: false, guessed: false });
  }

  _onGuess(p, msg) {
    const r = this.round;
    if (!r || this.phase !== 'guess' || p.id !== r.faker) return;
    const text = typeof msg.text === 'string' ? [...msg.text.replace(/[\u0000-\u001f\u007f<>]/g, '').trim()].slice(0, 30).join('') : '';
    if (!text) return;
    this._finishGuess(text);
  }

  _finishGuess(text) {
    const r = this.round;
    if (!r || this.phase !== 'guess') return;
    this.clearTimers();
    r.guess = text;
    this._reveal({ caught: true, guessed: !!text && matches(text, r.answers) });
  }

  _reveal({ caught, guessed, abandoned = false }) {
    const r = this.round;
    this.clearTimers();
    this.phase = 'reveal';
    const gain = abandoned ? {} : scoreRound({ faker: r.faker, players: r.ids, caught, guessed });
    for (const [id, d] of Object.entries(gain)) {
      const s = this.seats.get(id);
      if (s) s.score += d;
    }
    const fs = this.seats.get(r.faker);
    if (fs && !abandoned) { if (caught && !guessed) fs.caught++; else fs.fooled++; }
    const last = this.ri + 1 >= this.total;
    this.lastReveal = {
      t: 'reveal', idx: r.idx, total: this.total, last, abandoned, word: r.word, cat: r.cat,
      faker: this._who(r.faker), accused: r.accused ? this._who(r.accused) : null, caught, guessed, guess: r.guess,
      votes: r.ballot ? [...r.ballot.votes].map(([from, to]) => ({ from: this._who(from).nick, to: this._who(to).nick })) : [],
      tally: r.tally ? [...r.tally].map(([id, n]) => ({ id, nick: this._who(id).nick, n })) : [],
      gain, colors: Object.fromEntries(r.colors), ops: r.ops, ranking: this._ranking(), nextAt: Date.now() + this.T.turnEndMs, serverNow: Date.now(),
    };
    this.broadcast(this.lastReveal);
    this._broadcastState();
    this.after('phase', this.T.turnEndMs, () => this._advance());
  }

  _advance() {
    if (this.phase !== 'reveal') return;
    this._beginRound();
  }

  _abandon() { if (this.round && this.phase !== 'reveal' && this.phase !== 'final') this._reveal({ caught: false, guessed: false, abandoned: true }); }

  _final() {
    this.clearTimers();
    this.phase = 'final';
    this.round = null;
    this.lastFinal = { t: 'final', total: this.total, ranking: this._ranking() };
    this.broadcast(this.lastFinal);
    this._broadcastState();
  }

  // ===== 狀態 =====
  _who(id) { const s = this.seats.get(id); return { id, nick: s ? s.nick : '（已離開）' }; }
  _ranking() {
    return rank(this._players().map((s) => ({ id: s.id, nick: s.nick, score: s.score, caught: s.caught, fooled: s.fooled })));
  }
  _stateMsg() {
    const r = this.round;
    return {
      t: 'state', phase: this.phase, serverNow: Date.now(), idx: r ? r.idx : 0, total: this.total,
      cat: r ? r.cat : null, len: r ? [...r.word].length : 0,
      turns: r ? r.turns : [], ti: r ? r.ti : -1, drawer: r ? r.drawer : null, endsAt: r ? r.endsAt : null,
      ready: r ? r.ready.size : 0, voted: r && r.ballot ? r.ballot.count : 0, voters: r && r.ballot ? r.ballot.total : 0,
      players: [...this.seats.values()].map((s) => ({
        id: s.id, nick: s.nick, connected: s.connected, score: s.score, spectator: s.spectator,
        color: r && r.colors.get(s.id) ? r.colors.get(s.id) : null,
      })),
    };
  }
  _broadcastState() { this.broadcast(this._stateMsg()); }

  snapshot(conn, member) {
    const r = this.round;
    if (r && member && this.phase !== 'final') this._sendRole(member.id);
    if (r) {
      this.send(conn, { t: 'canvas', idx: r.idx, ops: r.ops });
      if (this.phase === 'vote' && member && r.ballot && r.ballot.votes.has(member.id)) this.send(conn, { t: 'myvote', target: r.ballot.votes.get(member.id) });
    }
    if (this.phase === 'reveal' && this.lastReveal) this.send(conn, this.lastReveal);
    if (this.phase === 'final' && this.lastFinal) this.send(conn, this.lastFinal);
  }

  onJoin(member) { this.seat(member, { score: 0, caught: 0, fooled: 0, spectator: true }); this._broadcastState(); }
  onReconnect() { this._broadcastState(); }
  onDisconnect() { this._broadcastState(); }
  onLeave(member) {
    const r = this.round;
    const was = this.seats.get(member.id);
    this.seats.delete(member.id);
    if (this.phase === 'final') return;
    if (this._players().length < MIN_PLAYERS) return this._final();
    if (r && was && !was.spectator && r.ids.includes(member.id)) {
      if (this.phase !== 'reveal' && member.id === r.faker) return this._abandon();
      if (r.ballot) r.ballot.drop(member.id);
      if (this.phase === 'draw' && r.drawer === member.id) return this._nextTurn();
      if (this.phase === 'vote' && r.ballot && r.ballot.done) return this._resolveVote();
    }
    this._broadcastState();
  }

  handle(conn, msg) {
    const p = this.seatOf(conn);
    if (!p) return;
    const host = this.isHost(p);
    switch (msg.t) {
      case 'ops': this._onOps(p, msg); break;
      case 'up': if (this.phase === 'draw' && this.round && p.id === this.round.drawer) this._nextTurn(); break;
      case 'ready': this._ready(p); break;
      case 'skipdiscuss': if (host && this.phase === 'discuss') this._vote(); break; // 房主直接結束討論、進入投票
      case 'vote': this._onVote(p, msg); break;
      case 'guess': this._onGuess(p, msg); break;
      case 'sync': if (this.round) this.send(conn, { t: 'canvas', idx: this.round.idx, ops: this.round.ops }); break;
      case 'next': if (host && this.phase === 'reveal') this._advance(); break;
      case 'skip': if (host && this.phase !== 'reveal' && this.phase !== 'final') this._abandon(); break;
      case 'end': if (host && this.phase !== 'final') this._final(); break;
      default: break;
    }
  }

  tick() {
    const r = this.round;
    if (!r) return;
    if (this.phase === 'draw' && r.drawer && !this._active(r.drawer)) this._nextTurn();
    if ((this.phase === 'draw' || this.phase === 'discuss' || this.phase === 'vote' || this.phase === 'guess') && !this._active(r.faker)) this._abandon();
    if (this.phase === 'vote' && r.ballot) {
      for (const id of [...r.ballot.voters]) if (!this._active(id)) r.ballot.drop(id);
      if (r.ballot.done) this._resolveVote();
    }
  }

  serialize() { return null; }
}
