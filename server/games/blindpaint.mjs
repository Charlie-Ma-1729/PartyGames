// 盲畫指揮：指揮者看得到目標圖，只能用嘴巴（玩家自己通話／面對面）指揮；畫家看不到自己的筆跡，要憑指令畫出來（settings.sight=see 的「簡單模式」則畫家看得到自己畫的線，本機即時繪製）。
//
// 四種模式（房主在大廳選，settings.mode）：
//   duo    一人指揮、一人畫（下一個座位），其他人看即時畫布，揭曉後全員打 1～5 星（平均 = 指揮者與畫家各得一份）
//   race   一人指揮、其餘全部的人各自畫；揭曉後匿名並排，由「畫家們互相投票最像的一張」（judge=vote）或「指揮者排名」（judge=conductor）決定名次
//   guess  一人指揮、一人畫，其他人看畫布並打字猜是什麼；猜對的人得分（越快越高），指揮者與畫家得「全體猜題者平均分」
//   all    全部的人一起指揮一人畫（輪流當畫家）；揭曉後所有指揮者給星，平均星數大家都得
// 目標圖只用 sendTo 傳給指揮者（settings.targetShow=always 時指揮者不會被隱藏；settings.specSee=yes 時旁觀者也看得到），揭曉時才傳給所有人。
// 畫家的筆畫轉發給「所有不是畫家的人」，畫家端自己不渲染。難度：簡單模式畫家看得到游標，困難模式連游標也不顯示。
// 觀眾／猜題者／race 的畫家可按「檢舉說出名稱」，超過半數檢舉 → 指揮者這回合扣 1 分（下限 0）；all 模式沒有檢舉（大家都看得到圖）。
//
// 階段：intro → paint → rate（並排揭曉＋評分／投票／排名；guess 直接跳過）→ result → … → final
import { num, oneOf, shuffle } from '../protocol.mjs';
import { GameBase } from './base.mjs';
import { LEVELS, dataUrl, imageInfo, pickImages } from '../images.mjs';
import { Ballot, isMajority } from './votes.mjs';
import { matches } from '../fuzzy.mjs';
import { newStroke, sanitizeBatch, logOp } from '../../js/games/common/strokes.js';

const MAX_OPS = 2500;
export const PENALTY = 1;
export const MODES = ['duo', 'race', 'guess', 'all'];
const DEFAULTS = { rounds: 1, level: 'icons', cursor: 'show', paintSec: 90, peekSec: 10, mode: 'duo', judge: 'vote', targetShow: 'peek', specSee: 'no', sight: 'blind' };
const KEYS = 'ABCDEFGH';

const r2 = (n) => Math.round(n * 100) / 100;
/** 計分（純函式）：avg = 平均星數（沒人評分 = null）；penalized = 被過半檢舉。回傳 { conductor, painter } */
export function scoreTurn({ avg, penalized }) {
  const base = avg == null ? 0 : avg;
  return { conductor: r2(Math.max(0, base - (penalized ? PENALTY : 0))), painter: r2(base) };
}
/** 猜題得分（純函式）：越早猜對越高，1～3 分。frac = 已用掉的時間比例（0～1） */
export function guessPoints(frac) { return r2(1 + 2 * (1 - Math.max(0, Math.min(1, frac)))); }
/** race 計分（純函式）：pts = { 畫家id: 分數 }。指揮者得「畫家平均分」（被過半檢舉扣 1 分）。回傳 { conductor, painters: pts } */
export function scoreRace(pts, { penalized = false } = {}) {
  const vals = Object.values(pts);
  const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  return { conductor: r2(Math.max(0, mean - (penalized ? PENALTY : 0))), painters: pts, mean: r2(mean) };
}
/** 排名 → 分數：n 人，第 1 名 n 分，最後一名 1 分 */
export const rankPoints = (n, index) => n - index;

function rank(rows) {
  const sorted = rows.slice().sort((a, b) => b.score - a.score || a.nick.localeCompare(b.nick));
  let r = 0;
  return sorted.map((p, i) => { if (i === 0 || p.score !== sorted[i - 1].score) r = i + 1; return { ...p, rank: r }; });
}

export class BlindPaintGame extends GameBase {
  static meta = {
    id: 'blindpaint', name: '盲畫指揮', icon: '🙈', min: 3, max: 8, roles: ['player', 'spectator'],
    desc: '指揮者看得到目標圖卻不能自己畫，畫家看得到畫布卻看不到自己的筆跡！靠嘴巴指揮（不能說出圖案名稱）。四種模式：一指一畫／一指多畫比賽／打字猜圖／全員指揮一人畫。建議開語音或面對面玩。',
  };
  static defaults = DEFAULTS;
  static clean(input, prev = DEFAULTS) {
    const s = input && typeof input === 'object' ? input : {};
    return {
      rounds: num(s.rounds ?? prev.rounds, 1, 3, prev.rounds),
      level: oneOf(s.level ?? prev.level, Object.keys(LEVELS), prev.level),
      cursor: oneOf(s.cursor ?? prev.cursor, ['show', 'hide'], prev.cursor),
      paintSec: num(s.paintSec ?? prev.paintSec, 30, 180, prev.paintSec),
      peekSec: num(s.peekSec ?? prev.peekSec, 5, 30, prev.peekSec),
      mode: oneOf(s.mode ?? prev.mode, MODES, prev.mode ?? DEFAULTS.mode),
      judge: oneOf(s.judge ?? prev.judge, ['vote', 'conductor'], prev.judge ?? DEFAULTS.judge),
      targetShow: oneOf(s.targetShow ?? prev.targetShow, ['peek', 'always'], prev.targetShow ?? DEFAULTS.targetShow),
      specSee: oneOf(s.specSee ?? prev.specSee, ['no', 'yes'], prev.specSee ?? DEFAULTS.specSee),
      sight: oneOf(s.sight ?? prev.sight, ['blind', 'see'], prev.sight ?? DEFAULTS.sight),
    };
  }
  static info() { return { images: imageInfo() }; }
  static restore() { return null; }

  constructor(hub, settings) {
    super(hub, settings);
    this.phase = 'intro';
    this.order = [];
    this.ti = -1;
    this.total = 0;
    this.picked = [];
    this.turn = null;
    this.lastResult = null;
    this.lastFinal = null;
  }

  _ms(key, sec) { return this.T[key] ?? sec * 1000; }
  check() {
    if (!pickImages(1, this.settings.level).length) return { code: 'NO_IMAGES', msg: '這個難度沒有圖片（請先執行 scripts/fetch-images.mjs 建立圖庫）' };
    return null;
  }

  start() {
    const players = shuffle([...this.hub.players.values()].filter((m) => m.connected && m.role === 'player'));
    for (const m of this.hub.players.values()) this.seat(m, { score: 0, conducted: 0, painted: 0, spectator: !players.includes(m) });
    this.order = players.map((m) => m.id);
    this.total = this.order.length * this.settings.rounds;
    this.picked = pickImages(this.total, this.settings.level);
    this.total = Math.min(this.total, this.picked.length);
    this.ti = -1;
    this._beginTurn();
  }

  canJoin() { return true; }

  _players() { return [...this.seats.values()].filter((s) => !s.spectator); }
  _active(id) { const s = this.seats.get(id); return !!s && !s.spectator && (s.connected || Date.now() - s.lastSeen <= this.T.staleMs); }

  /** 依模式分配這一回合的角色；人不夠（或有人不在線上）回傳 null */
  _assign(mode, i) {
    const n = this.order.length;
    const lead = this.order[i % n];
    const next = this.order[(i + 1) % n];
    const others = this.order.filter((id) => id !== lead && this._active(id));
    if (!this._active(lead)) return null;
    switch (mode) {
      case 'race': return others.length >= 2 ? { conductors: [lead], painters: others, audience: others.slice() } : null;
      case 'all': return others.length >= 2 ? { conductors: others, painters: [lead], audience: [] } : null;
      case 'guess': return this._active(next) && next !== lead ? { conductors: [lead], painters: [next], audience: others.filter((id) => id !== next) } : null;
      default: return this._active(next) && next !== lead ? { conductors: [lead], painters: [next], audience: others.filter((id) => id !== next) } : null;
    }
  }

  // ===== 回合 =====
  _beginTurn() {
    this.clearTimers();
    const mode = this.settings.mode;
    let roles = null;
    for (;;) {
      this.ti++;
      if (this.ti >= this.total) return this._final();
      if (this._players().length < 3) return this._final();
      roles = this._assign(mode, this.ti);
      if (roles) break;
      this.broadcast({ t: 'skipped', reason: '有人不在線上，略過這一回合' });
    }
    const img = this.picked[this.ti];
    this.turn = {
      idx: this.ti + 1, mode, ...roles, img, url: dataUrl(img),
      canvases: new Map(roles.painters.map((id) => [id, { ops: [], stroke: newStroke() }])),
      reports: new Set(), ballot: null, rankOrder: null, keys: new Map(), solved: new Map(), paintStart: 0, endsAt: null,
    };
    this.phase = 'intro';
    this.lastResult = null;
    this.broadcast({ t: 'canvas', idx: this.turn.idx, ops: [] });
    this._sendTargets();
    this._broadcastState();
    this.after('phase', this._ms('introMs', 5), () => this._paint());
  }

  /** 這位成員現在拿得到目標圖嗎？回傳 target 訊息或 null */
  _targetFor(id) {
    const t = this.turn;
    if (!t || (this.phase !== 'intro' && this.phase !== 'paint')) return null;
    const base = { t: 'target', idx: t.idx, image: t.url };
    if (t.conductors.includes(id)) {
      const keep = this.settings.targetShow === 'always';
      return { ...base, peekMs: keep ? 0 : this._ms('peekMs', this.settings.peekSec), always: keep };
    }
    const s = this.seats.get(id);
    if (this.settings.specSee === 'yes' && s && !t.painters.includes(id) && (s.spectator || (t.mode === 'duo' && t.audience.includes(id)))) {
      return { ...base, peekMs: 0, always: true, viewer: true };
    }
    return null;
  }
  _sendTargets() {
    for (const s of this.seats.values()) { const m = this._targetFor(s.id); if (m) this.sendTo(s, m); }
  }

  _paint() {
    const t = this.turn;
    if (!t || this.phase !== 'intro') return;
    this.phase = 'paint';
    const ms = this._ms('paintMs', this.settings.paintSec);
    t.paintStart = Date.now();
    t.paintMs = ms;
    t.endsAt = t.paintStart + ms;
    this._broadcastState();
    this.after('phase', ms, () => this._endPaint());
  }

  _onOps(p, msg) {
    const t = this.turn;
    if (!t || this.phase !== 'paint' || !t.painters.includes(p.id)) return;
    const cv = t.canvases.get(p.id);
    if (!cv) return;
    const res = sanitizeBatch(msg.ops, { allowClear: true }, cv.stroke);
    cv.stroke = res.stroke;
    const accepted = [];
    for (const op of res.ops) if (logOp(cv.ops, op, MAX_OPS)) accepted.push(op);
    if (!accepted.length) return;
    const m = { t: 'ops', pid: p.id, ops: accepted };
    for (const s of this.seats.values()) if (!t.painters.includes(s.id)) this.sendTo(s, m); // 畫家們看不到任何人的筆跡
  }

  /** 提前結束（「畫好了」）：指揮者隨時可以；單一畫家的模式畫家也可以（race 的畫家不能替別人結束） */
  _finishPaint(p) {
    const t = this.turn;
    if (!t || this.phase !== 'paint') return;
    if (t.conductors.includes(p.id) || (t.mode !== 'race' && t.painters.includes(p.id))) this._endPaint();
  }

  _endPaint() {
    const t = this.turn;
    if (!t || this.phase !== 'paint') return;
    this.clearTimers();
    if (t.mode === 'guess') { this._reveal(); return this._settle(); }
    this.phase = 'rate';
    if (t.mode === 'race') {
      if (this.settings.judge === 'conductor') t.ballot = null;
      else t.ballot = new Ballot({ voters: t.painters.filter((id) => this._active(id)), targets: t.painters });
    } else {
      const voters = (t.mode === 'all' ? t.conductors : t.audience).filter((id) => this._active(id));
      t.ballot = new Ballot({ voters, min: 1, max: 5 });
    }
    t.endsAt = Date.now() + this._ms('rateMs', 40);
    this._reveal();
    this._broadcastState();
    this.after('phase', t.endsAt - Date.now(), () => this._result());
  }

  /** 揭曉：原圖與所有畫作（匿名代號 A、B、C…）傳給所有人 */
  _reveal() {
    const t = this.turn;
    if (!t.keys.size) shuffle(t.painters).forEach((id, i) => t.keys.set(KEYS[i], id));
    this.broadcast(this._showoffMsg());
    if (t.mode === 'race') for (const [k, id] of t.keys) this.sendTo(this.seats.get(id), { t: 'mykey', key: k });
  }
  _showoffMsg() {
    const t = this.turn;
    const drawings = [...t.keys].sort((a, b) => a[0].localeCompare(b[0])).map(([key, id]) => ({ key, ops: t.canvases.get(id) ? t.canvases.get(id).ops : [] }));
    return { t: 'showoff', idx: t.idx, mode: t.mode, image: t.url, drawings, ops: drawings.length === 1 ? drawings[0].ops : undefined };
  }

  _onRate(p, msg) {
    const t = this.turn;
    if (!t || this.phase !== 'rate' || !t.ballot || t.mode === 'race' || t.mode === 'guess') return;
    if (!t.ballot.cast(p.id, msg.stars)) return;
    this.send(p.conn, { t: 'myrate', stars: Math.round(Number(msg.stars)) });
    if (t.ballot.done) return this._result();
    this._broadcastState();
  }

  /** race（judge=vote）：畫家投「最像的一張」，key = 匿名代號，不能投自己 */
  _onVote(p, msg) {
    const t = this.turn;
    if (!t || this.phase !== 'rate' || t.mode !== 'race' || !t.ballot) return;
    const pid = t.keys.get(msg.key);
    if (!pid || !t.ballot.cast(p.id, pid)) return;
    this.send(p.conn, { t: 'myvote', key: msg.key });
    if (t.ballot.done) return this._result();
    this._broadcastState();
  }

  /** race（judge=conductor）：指揮者把所有畫作由好到壞排名，order = 代號陣列，必須剛好是全部代號 */
  _onRank(p, msg) {
    const t = this.turn;
    if (!t || this.phase !== 'rate' || t.mode !== 'race' || this.settings.judge !== 'conductor' || !t.conductors.includes(p.id) || t.rankOrder) return;
    const order = Array.isArray(msg.order) ? msg.order : [];
    if (order.length !== t.keys.size || new Set(order).size !== order.length || !order.every((k) => t.keys.has(k))) return;
    t.rankOrder = order.map((k) => t.keys.get(k));
    this._result();
  }

  /** guess：猜題者打字猜，伺服器比對（模糊）；猜對越早分數越高 */
  _onGuess(p, msg) {
    const t = this.turn;
    if (!t || this.phase !== 'paint' || t.mode !== 'guess' || !t.audience.includes(p.id) || t.solved.has(p.id)) return;
    const text = typeof msg.text === 'string' ? msg.text.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) : '';
    if (!text) return;
    const now = Date.now();
    if (p.lastGuessAt && now - p.lastGuessAt < 300) return;
    p.lastGuessAt = now;
    const answers = [t.img.title, t.img.character, ...(t.img.alias || [])].filter(Boolean);
    if (matches(text, answers)) {
      t.solved.set(p.id, guessPoints((now - t.paintStart) / (t.paintMs || 1)));
      this.broadcast({ t: 'guesslog', id: p.id, nick: p.nick, ok: true });
      this._broadcastState();
      this._checkGuessDone();
    } else {
      this.broadcast({ t: 'guesslog', id: p.id, nick: p.nick, ok: false, text });
    }
  }
  _checkGuessDone() {
    const t = this.turn;
    if (!t || t.mode !== 'guess' || this.phase !== 'paint') return;
    const live = t.audience.filter((id) => this._active(id));
    if (live.length && live.every((id) => t.solved.has(id))) this._endPaint();
  }

  /** 檢舉指揮者說出圖案名稱（paint／rate 階段都可以） */
  _onReport(p) {
    const t = this.turn;
    if (!t || (this.phase !== 'paint' && this.phase !== 'rate') || !t.audience.includes(p.id) || t.reports.has(p.id)) return;
    t.reports.add(p.id);
    this._broadcastState();
  }

  _result() {
    const t = this.turn;
    if (!t || this.phase !== 'rate') return;
    this._settle();
  }

  /** 結算這一回合 */
  _settle() {
    const t = this.turn;
    this.clearTimers();
    this.phase = 'result';
    const penalized = isMajority(t.reports.size, t.audience.length);
    const gains = []; // { id, role: c|p|g, gain }
    let avg = null; let gain = null; let drawings = null; let rated = 0;
    const addAll = (ids, role, g) => ids.forEach((id) => gains.push({ id, role, gain: g }));
    if (t.mode === 'duo' || t.mode === 'all') {
      avg = t.ballot.average(); rated = t.ballot.count;
      gain = scoreTurn({ avg, penalized });
      addAll(t.conductors, 'c', gain.conductor); addAll(t.painters, 'p', gain.painter);
    } else if (t.mode === 'guess') {
      const sum = [...t.solved.values()].reduce((a, b) => a + b, 0);
      avg = r2(sum / Math.max(1, t.audience.length)); rated = t.solved.size;
      gain = scoreTurn({ avg, penalized });
      addAll(t.conductors, 'c', gain.conductor); addAll(t.painters, 'p', gain.painter);
      for (const id of t.audience) gains.push({ id, role: 'g', gain: t.solved.get(id) || 0 });
    } else { // race
      const pts = {};
      const ids = t.painters;
      if (this.settings.judge === 'conductor') {
        ids.forEach((id) => { pts[id] = 0; });
        if (t.rankOrder) { rated = 1; t.rankOrder.forEach((id, i) => { pts[id] = rankPoints(t.rankOrder.length, i); }); }
      } else {
        const tally = t.ballot ? t.ballot.tally() : new Map();
        rated = t.ballot ? t.ballot.count : 0;
        ids.forEach((id) => { pts[id] = tally.get(id) || 0; });
      }
      const sc = scoreRace(pts, { penalized });
      avg = sc.mean;
      gain = { conductor: sc.conductor };
      addAll(t.conductors, 'c', sc.conductor);
      ids.forEach((id) => gains.push({ id, role: 'p', gain: pts[id] }));
      drawings = [...t.keys].sort((a, b) => a[0].localeCompare(b[0])).map(([key, id]) => ({ key, ...this._who(id), pts: pts[id] }));
    }
    for (const g of gains) {
      const s = this.seats.get(g.id);
      if (s) { s.score = r2(s.score + g.gain); if (g.role === 'c') s.conducted++; else if (g.role === 'p') s.painted++; }
    }
    const last = this.ti + 1 >= this.total;
    this.lastResult = {
      t: 'result', idx: t.idx, total: this.total, last, mode: t.mode, judge: this.settings.judge, avg, penalized, reports: t.reports.size, audience: t.audience.length, gain, gains: gains.map((g) => ({ ...g, ...this._who(g.id) })),
      title: t.img.title, character: t.img.character, source: t.img.source, drawings,
      conductors: t.conductors.map((id) => this._who(id)), painters: t.painters.map((id) => this._who(id)), rated,
      ranking: this._ranking(), nextAt: Date.now() + this.T.turnEndMs, serverNow: Date.now(),
    };
    this.broadcast(this.lastResult);
    this._broadcastState();
    this.after('phase', this.T.turnEndMs, () => this._advance());
  }

  _advance() { if (this.phase === 'result') this._beginTurn(); }
  _abandon() { if (this.turn && this.phase !== 'result' && this.phase !== 'final') this._beginTurn(); }

  _final() {
    this.clearTimers();
    this.phase = 'final';
    this.turn = null;
    this.lastFinal = { t: 'final', total: this.total, ranking: this._ranking() };
    this.broadcast(this.lastFinal);
    this._broadcastState();
  }

  // ===== 狀態 =====
  _who(id) { const s = this.seats.get(id); return { id, nick: s ? s.nick : '（已離開）' }; }
  _ranking() { return rank(this._players().map((s) => ({ id: s.id, nick: s.nick, score: s.score, conducted: s.conducted, painted: s.painted }))); }
  _stateMsg() {
    const t = this.turn;
    const rank = t && t.mode === 'race' && this.settings.judge === 'conductor';
    return {
      t: 'state', phase: this.phase, serverNow: Date.now(), idx: t ? t.idx : 0, total: this.total,
      mode: t ? t.mode : this.settings.mode, judge: this.settings.judge, keep: this.settings.targetShow === 'always',
      conductors: t ? t.conductors : [], painters: t ? t.painters : [], endsAt: t ? t.endsAt : null,
      cursor: this.settings.cursor, see: this.settings.sight === 'see', peekSec: this.settings.peekSec,
      reports: t ? t.reports.size : 0, audience: t ? t.audience.length : 0,
      solved: t ? [...t.solved.keys()] : [], guessers: t ? t.audience : [],
      rated: t ? (rank ? (t.rankOrder ? 1 : 0) : t.ballot ? t.ballot.count : 0) : 0,
      raters: t ? (rank ? 1 : t.ballot ? t.ballot.total : 0) : 0,
      players: [...this.seats.values()].map((s) => ({ id: s.id, nick: s.nick, connected: s.connected, score: s.score, spectator: s.spectator })),
    };
  }
  _broadcastState() { this.broadcast(this._stateMsg()); }

  /** 把目前的畫布補給這條連線：畫家（們）只拿空畫布，其他人拿到每位畫家的筆跡（帶 pid） */
  _sendCanvases(conn, member) {
    const t = this.turn;
    if (!t) return;
    const isPainter = !!member && t.painters.includes(member.id);
    const reveal = this.phase === 'rate' || this.phase === 'result';
    this.send(conn, { t: 'canvas', idx: t.idx, ops: [] }); // 先全部重設
    if (isPainter && !reveal) { // 畫家重連也看不到筆跡（簡單模式 sight=see：只補給他自己的筆跡）
      const own = this.settings.sight === 'see' ? t.canvases.get(member.id) : null;
      if (own) this.send(conn, { t: 'canvas', idx: t.idx, pid: member.id, ops: own.ops });
      return;
    }
    for (const [pid, cv] of t.canvases) this.send(conn, { t: 'canvas', idx: t.idx, pid, ops: cv.ops });
  }

  snapshot(conn, member) {
    const t = this.turn;
    if (t) {
      if (member) { const tm = this._targetFor(member.id); if (tm) this.send(conn, tm); }
      this._sendCanvases(conn, member);
      if (this.phase === 'rate' || this.phase === 'result') {
        this.send(conn, this._showoffMsg());
        if (member && t.mode === 'race') for (const [k, id] of t.keys) if (id === member.id) this.send(conn, { t: 'mykey', key: k });
      }
      if (this.phase === 'rate' && member && t.ballot) {
        if (t.ballot.has(member.id)) {
          const v = t.ballot.votes.get(member.id);
          if (t.mode === 'race') { for (const [k, id] of t.keys) if (id === v) this.send(conn, { t: 'myvote', key: k }); } else this.send(conn, { t: 'myrate', stars: v });
        }
      }
    }
    if (this.phase === 'result' && this.lastResult) this.send(conn, this.lastResult);
    if (this.phase === 'final' && this.lastFinal) this.send(conn, this.lastFinal);
  }

  onJoin(member) { this.seat(member, { score: 0, conducted: 0, painted: 0, spectator: true }); this._broadcastState(); }
  onReconnect() { this._broadcastState(); }
  onDisconnect() { this._broadcastState(); }
  onLeave(member) {
    const t = this.turn;
    const id = member.id;
    this.seats.delete(id);
    if (this.phase === 'final') return;
    if (this._players().length < 3) return this._final();
    if (t && this.phase !== 'result') {
      const was = (list) => list.includes(id);
      if (t.mode === 'race') {
        if (was(t.conductors)) return this._abandon();
        if (was(t.painters)) { t.painters = t.painters.filter((x) => x !== id); t.canvases.delete(id); if (!t.painters.length) return this._abandon(); }
      } else if (t.mode === 'all') {
        if (was(t.painters)) return this._abandon();
        if (was(t.conductors)) { t.conductors = t.conductors.filter((x) => x !== id); if (!t.conductors.length) return this._abandon(); }
      } else if (was(t.conductors) || was(t.painters)) return this._abandon();
      t.audience = t.audience.filter((x) => x !== id);
      t.reports.delete(id);
      t.solved.delete(id);
      if (t.ballot) { t.ballot.drop(id); if (this.phase === 'rate' && t.ballot.done) return this._result(); }
      if (t.mode === 'guess') { if (!t.audience.length) return this._abandon(); this._checkGuessDone(); if (this.phase !== 'paint') return; }
    }
    this._broadcastState();
  }

  handle(conn, msg) {
    const p = this.seatOf(conn);
    if (!p) return;
    const host = this.isHost(p);
    switch (msg.t) {
      case 'ops': this._onOps(p, msg); break;
      case 'finish': this._finishPaint(p); break;
      case 'rate': this._onRate(p, msg); break;
      case 'vote': this._onVote(p, msg); break;
      case 'rank': this._onRank(p, msg); break;
      case 'guess': this._onGuess(p, msg); break;
      case 'report': this._onReport(p); break;
      case 'sync': if (this.turn) this._sendCanvases(conn, p); break;
      case 'next': if (host && this.phase === 'result') this._advance(); break;
      case 'skip': if (host && this.phase !== 'result' && this.phase !== 'final') this._abandon(); break;
      case 'end': if (host && this.phase !== 'final') this._final(); break;
      default: break;
    }
  }

  tick() {
    const t = this.turn;
    if (!t) return;
    if (this.phase === 'intro' || this.phase === 'paint') {
      const needed = t.mode === 'race' ? t.conductors : t.mode === 'all' ? t.painters : [...t.conductors, ...t.painters];
      if (needed.some((id) => !this._active(id))) return this._abandon();
      if (t.mode === 'race' && !t.painters.some((id) => this._active(id))) return this._abandon();
      this._checkGuessDone();
    }
    if (this.phase === 'rate' && t.ballot) {
      for (const id of [...t.ballot.voters]) if (!this._active(id)) t.ballot.drop(id);
      if (t.ballot.done) this._result();
    }
  }

  serialize() { return null; }
}
