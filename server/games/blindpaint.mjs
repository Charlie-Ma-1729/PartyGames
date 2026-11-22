// 盲畫指揮：一位「指揮者」看得到目標圖，只能用嘴巴（玩家自己通話／面對面）指揮；「畫家」看不到自己的筆跡，要憑指令畫出來。
//
// 每個回合：指揮者（輪流）＋畫家（下一個座位）＋觀眾（其他人，看得到即時畫布）。目標圖只用 sendTo 傳給指揮者，揭曉時才傳給所有人。
// 畫家的筆畫會送到伺服器、轉發給其他人（不含畫家自己），畫家端自己不渲染。難度：簡單模式畫家看得到游標，困難模式連游標也不顯示。
// 揭曉後除了這組的兩個人，全員給 1～5 星；平均星數 = 指揮者與畫家各得一份。觀眾可按「檢舉說出名稱」，超過半數檢舉 → 指揮者這回合扣 1 分（下限 0）。
//
// 階段：intro → paint → rate（並排揭曉＋評分）→ result → … → final
import { num, oneOf, shuffle } from '../protocol.mjs';
import { GameBase } from './base.mjs';
import { LEVELS, dataUrl, imageInfo, pickImages } from '../images.mjs';
import { Ballot, isMajority } from './votes.mjs';
import { newStroke, sanitizeBatch, logOp } from '../../js/games/common/strokes.js';

const MAX_OPS = 2500;
export const PENALTY = 1;
const DEFAULTS = { rounds: 1, level: 'icons', cursor: 'show', paintSec: 90, peekSec: 10 };

const r2 = (n) => Math.round(n * 100) / 100;
/** 計分（純函式）：avg = 平均星數（沒人評分 = null）；penalized = 被過半檢舉。回傳 { conductor, painter } */
export function scoreTurn({ avg, penalized }) {
  const base = avg == null ? 0 : avg;
  return { conductor: r2(Math.max(0, base - (penalized ? PENALTY : 0))), painter: r2(base) };
}

function rank(rows) {
  const sorted = rows.slice().sort((a, b) => b.score - a.score || a.nick.localeCompare(b.nick));
  let r = 0;
  return sorted.map((p, i) => { if (i === 0 || p.score !== sorted[i - 1].score) r = i + 1; return { ...p, rank: r }; });
}

export class BlindPaintGame extends GameBase {
  static meta = {
    id: 'blindpaint', name: '盲畫指揮', icon: '🙈', min: 3, max: 8, roles: ['player', 'spectator'],
    desc: '指揮者看得到目標圖卻不能自己畫，畫家看得到畫布卻看不到自己的筆跡！靠嘴巴指揮（不能說出圖案名稱），畫完並排揭曉，全員打星星。建議開語音或面對面玩。',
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

  // ===== 回合 =====
  _beginTurn() {
    this.clearTimers();
    for (;;) {
      this.ti++;
      if (this.ti >= this.total) return this._final();
      const c = this.order[this.ti % this.order.length];
      const p = this.order[(this.ti + 1) % this.order.length];
      if (this._players().length < 3) return this._final();
      if (this._active(c) && this._active(p) && c !== p) break;
      this.broadcast({ t: 'skipped', reason: '有人不在線上，略過這一回合' });
    }
    const conductor = this.order[this.ti % this.order.length];
    const painter = this.order[(this.ti + 1) % this.order.length];
    const img = this.picked[this.ti];
    const audience = this._players().filter((s) => s.id !== conductor && s.id !== painter && this._active(s.id)).map((s) => s.id);
    this.turn = { idx: this.ti + 1, conductor, painter, img, url: dataUrl(img), audience, ops: [], stroke: newStroke(), reports: new Set(), ballot: null, endsAt: null, result: null };
    this.phase = 'intro';
    this.lastResult = null;
    this.broadcast({ t: 'canvas', idx: this.turn.idx, ops: [] });
    this._sendTarget();
    this._broadcastState();
    this.after('phase', this._ms('introMs', 5), () => this._paint());
  }

  _sendTarget() {
    const t = this.turn;
    if (t) this.sendTo(this.seats.get(t.conductor), { t: 'target', idx: t.idx, image: t.url, peekMs: this._ms('peekMs', this.settings.peekSec) });
  }

  _paint() {
    const t = this.turn;
    if (!t || this.phase !== 'intro') return;
    this.phase = 'paint';
    const ms = this._ms('paintMs', this.settings.paintSec);
    t.endsAt = Date.now() + ms;
    this._broadcastState();
    this.after('phase', ms, () => this._rate());
  }

  _onOps(p, msg) {
    const t = this.turn;
    if (!t || this.phase !== 'paint' || p.id !== t.painter) return;
    const res = sanitizeBatch(msg.ops, { allowClear: true }, t.stroke);
    t.stroke = res.stroke;
    const accepted = [];
    for (const op of res.ops) if (logOp(t.ops, op, MAX_OPS)) accepted.push(op);
    if (!accepted.length) return;
    const m = { t: 'ops', ops: accepted };
    for (const s of this.seats.values()) if (s.id !== t.painter) this.sendTo(s, m); // 畫家自己不會收到（他看不到自己的筆跡）
  }

  /** 指揮者提前結束（「畫好了」） */
  _finishPaint(p) {
    const t = this.turn;
    if (!t || this.phase !== 'paint' || (p.id !== t.conductor && p.id !== t.painter)) return;
    this._rate();
  }

  _rate() {
    const t = this.turn;
    if (!t || this.phase !== 'paint') return;
    this.clearTimers();
    this.phase = 'rate';
    t.ballot = new Ballot({ voters: t.audience.filter((id) => this._active(id)), min: 1, max: 5 });
    t.endsAt = Date.now() + this._ms('rateMs', 40);
    this.broadcast({ t: 'showoff', idx: t.idx, image: t.url, ops: t.ops });
    this._broadcastState();
    this.after('phase', t.endsAt - Date.now(), () => this._result());
  }

  _onRate(p, msg) {
    const t = this.turn;
    if (!t || this.phase !== 'rate' || !t.ballot) return;
    if (!t.ballot.cast(p.id, msg.stars)) return;
    this.send(p.conn, { t: 'myrate', stars: Math.round(Number(msg.stars)) });
    if (t.ballot.done) return this._result();
    this._broadcastState();
  }

  /** 檢舉指揮者說出圖案名稱（觀眾，paint／rate 階段都可以） */
  _onReport(p) {
    const t = this.turn;
    if (!t || (this.phase !== 'paint' && this.phase !== 'rate') || !t.audience.includes(p.id) || t.reports.has(p.id)) return;
    t.reports.add(p.id);
    this._broadcastState();
  }

  _result() {
    const t = this.turn;
    if (!t || this.phase !== 'rate') return;
    this.clearTimers();
    this.phase = 'result';
    const avg = t.ballot.average();
    const penalized = isMajority(t.reports.size, t.audience.length);
    const gain = scoreTurn({ avg, penalized });
    const cs = this.seats.get(t.conductor); const ps = this.seats.get(t.painter);
    if (cs) { cs.score = r2(cs.score + gain.conductor); cs.conducted++; }
    if (ps) { ps.score = r2(ps.score + gain.painter); ps.painted++; }
    const last = this.ti + 1 >= this.total;
    this.lastResult = {
      t: 'result', idx: t.idx, total: this.total, last, avg, penalized, reports: t.reports.size, audience: t.audience.length, gain,
      title: t.img.title, character: t.img.character, source: t.img.source,
      conductor: this._who(t.conductor), painter: this._who(t.painter), rated: t.ballot.count,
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
    return {
      t: 'state', phase: this.phase, serverNow: Date.now(), idx: t ? t.idx : 0, total: this.total,
      conductor: t ? t.conductor : null, painter: t ? t.painter : null, endsAt: t ? t.endsAt : null,
      cursor: this.settings.cursor, peekSec: this.settings.peekSec,
      reports: t ? t.reports.size : 0, audience: t ? t.audience.length : 0,
      rated: t && t.ballot ? t.ballot.count : 0, raters: t && t.ballot ? t.ballot.total : 0,
      players: [...this.seats.values()].map((s) => ({ id: s.id, nick: s.nick, connected: s.connected, score: s.score, spectator: s.spectator })),
    };
  }
  _broadcastState() { this.broadcast(this._stateMsg()); }

  snapshot(conn, member) {
    const t = this.turn;
    if (t) {
      if (member && member.id === t.conductor && (this.phase === 'intro' || this.phase === 'paint')) this._sendTarget();
      if (!member || member.id !== t.painter || this.phase === 'rate' || this.phase === 'result') this.send(conn, { t: 'canvas', idx: t.idx, ops: t.ops });
      else this.send(conn, { t: 'canvas', idx: t.idx, ops: [] }); // 畫家重連也看不到自己的筆跡
      if (this.phase === 'rate') {
        this.send(conn, { t: 'showoff', idx: t.idx, image: t.url, ops: t.ops });
        if (member && t.ballot && t.ballot.has(member.id)) this.send(conn, { t: 'myrate', stars: t.ballot.votes.get(member.id) });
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
    this.seats.delete(member.id);
    if (this.phase === 'final') return;
    if (this._players().length < 3) return this._final();
    if (t && this.phase !== 'result') {
      if (member.id === t.conductor || member.id === t.painter) return this._abandon();
      t.audience = t.audience.filter((id) => id !== member.id);
      t.reports.delete(member.id);
      if (t.ballot) { t.ballot.drop(member.id); if (this.phase === 'rate' && t.ballot.done) return this._result(); }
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
      case 'report': this._onReport(p); break;
      case 'sync': if (this.turn && p.id !== this.turn.painter) this.send(conn, { t: 'canvas', idx: this.turn.idx, ops: this.turn.ops }); break;
      case 'next': if (host && this.phase === 'result') this._advance(); break;
      case 'skip': if (host && this.phase !== 'result' && this.phase !== 'final') this._abandon(); break;
      case 'end': if (host && this.phase !== 'final') this._final(); break;
      default: break;
    }
  }

  tick() {
    const t = this.turn;
    if (!t) return;
    if ((this.phase === 'intro' || this.phase === 'paint') && (!this._active(t.conductor) || !this._active(t.painter))) return this._abandon();
    if (this.phase === 'rate' && t.ballot) {
      for (const id of [...t.ballot.voters]) if (!this._active(id)) t.ballot.drop(id);
      if (t.ballot.done) this._result();
    }
  }

  serialize() { return null; }
}
