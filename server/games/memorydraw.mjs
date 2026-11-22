// 記憶重畫：給大家看一張圖幾秒鐘，圖消失後每人憑記憶在自己的畫布上重畫，最後匿名並排展示、投票選「最像」。
//
// 階段：show（顯示原圖 3/5/8 秒）→ draw（各自作畫 60～90 秒，互相看不到）→ vote（匿名並排＋原圖，選最像／最爆笑）→ reveal（揭曉作者與得分）→ … → final
// 每人的畫布只存在伺服器上、不轉發給別人，直到 vote 階段才一次匿名公開（用 A、B、C… 代號，打亂順序）。
// 計分：最像最高票 +3（平票皆 +3），其他有得票者每票 +1（上限 2 分）；最爆笑最高票 +1。
import { num, oneOf, shuffle } from '../protocol.mjs';
import { GameBase } from './base.mjs';
import { LEVELS, dataUrl, imageInfo, pickImages } from '../images.mjs';
import { Ballot } from './votes.mjs';
import { newStroke, sanitizeBatch, logOp } from '../../js/games/common/strokes.js';

const MAX_OPS = 1500; // 每人一回合的操作上限
export const POINTS = { best: 3, perVote: 1, perVoteCap: 2, funny: 1 };
const DEFAULTS = { rounds: 3, level: 'mixed', showSec: 5, drawSec: 75 };

/**
 * 計分（純函式）。best / funny：id → 得票數（Map 或物件）。回傳 id → 這回合得分。
 * 最像：最高票（≥1 票）的人 +3（平票皆是）；其餘有得票的人每票 +1、最多 +2。最爆笑：最高票（≥1）+1。
 */
export function scoreVotes(best, funny) {
  const b = best instanceof Map ? best : new Map(Object.entries(best || {}));
  const f = funny instanceof Map ? funny : new Map(Object.entries(funny || {}));
  const gain = {};
  const add = (id, n) => { gain[id] = (gain[id] || 0) + n; };
  for (const id of new Set([...b.keys(), ...f.keys()])) gain[id] = 0;
  const top = Math.max(0, ...b.values());
  for (const [id, n] of b) {
    if (n <= 0) continue;
    if (n === top) add(id, POINTS.best);
    else add(id, Math.min(POINTS.perVoteCap, n * POINTS.perVote));
  }
  const ftop = Math.max(0, ...f.values());
  if (ftop > 0) for (const [id, n] of f) if (n === ftop) add(id, POINTS.funny);
  return gain;
}

function rank(rows) {
  const sorted = rows.slice().sort((a, b) => b.score - a.score || a.nick.localeCompare(b.nick));
  let r = 0;
  return sorted.map((p, i) => { if (i === 0 || p.score !== sorted[i - 1].score) r = i + 1; return { ...p, rank: r }; });
}
const KEYS = 'ABCDEFGHIJKLMNOP';

export class MemoryDrawGame extends GameBase {
  static meta = {
    id: 'memorydraw', name: '記憶重畫', icon: '🧠', min: 2, max: 8, roles: ['player', 'spectator'],
    desc: '看一張圖幾秒鐘，圖消失後憑記憶把它畫出來！畫完匿名並排展示，大家投票選出「最像」和「最爆笑」的作品。',
  };
  static defaults = DEFAULTS;
  static clean(input, prev = DEFAULTS) {
    const s = input && typeof input === 'object' ? input : {};
    return {
      rounds: num(s.rounds ?? prev.rounds, 1, 8, prev.rounds),
      level: oneOf(s.level ?? prev.level, Object.keys(LEVELS), prev.level),
      showSec: oneOf(Number(s.showSec ?? prev.showSec), [3, 5, 8], prev.showSec),
      drawSec: num(s.drawSec ?? prev.drawSec, 30, 120, prev.drawSec),
    };
  }
  static info() { return { images: imageInfo() }; }
  static restore() { return null; }

  constructor(hub, settings) {
    super(hub, settings);
    this.phase = 'show';
    this.picked = [];
    this.ri = -1;
    this.round = null;
    this.total = 0;
    this.lastReveal = null;
    this.lastFinal = null;
  }

  _ms(key, sec) { return this.T[key] ?? sec * 1000; }
  check() {
    if (!pickImages(1, this.settings.level).length) return { code: 'NO_IMAGES', msg: '這個難度沒有圖片（請先執行 scripts/fetch-images.mjs 建立圖庫）' };
    return null;
  }

  start() {
    this.picked = pickImages(this.settings.rounds, this.settings.level);
    this.total = this.picked.length;
    const order = [...this.hub.players.values()].filter((m) => m.connected && m.role === 'player');
    for (const m of this.hub.players.values()) this.seat(m, { score: 0, wins: 0, funnies: 0, spectator: !order.includes(m), ops: [], stroke: newStroke(), done: false });
    this.ri = -1;
    this._beginRound();
  }

  canJoin() { return true; }

  _players() { return [...this.seats.values()].filter((s) => !s.spectator); }
  _active(id) { const s = this.seats.get(id); return !!s && !s.spectator && (s.connected || Date.now() - s.lastSeen <= this.T.staleMs); }
  _activeIds() { return this._players().filter((s) => this._active(s.id)).map((s) => s.id); }

  // ===== 回合 =====
  _beginRound() {
    this.clearTimers();
    this.ri++;
    if (this.ri >= this.total || this._activeIds().length < 2) return this._final();
    const img = this.picked[this.ri];
    for (const s of this._players()) { s.ops = []; s.stroke = newStroke(); s.done = false; }
    this.round = { idx: this.ri + 1, img, url: dataUrl(img), ids: this._activeIds(), best: null, funny: null, keyOf: new Map(), idOf: new Map(), submitted: new Set(), endsAt: null };
    this.phase = 'show';
    this.lastReveal = null;
    this.round.endsAt = Date.now() + this._ms('showMs', this.settings.showSec);
    this.broadcast({ t: 'show', idx: this.round.idx, total: this.total, image: this.round.url, endsAt: this.round.endsAt, serverNow: Date.now() });
    this._broadcastState();
    this.after('phase', this.round.endsAt - Date.now(), () => this._draw());
  }

  _draw() {
    const r = this.round;
    if (!r || this.phase !== 'show') return;
    this.phase = 'draw';
    const ms = this._ms('drawMs', this.settings.drawSec);
    r.endsAt = Date.now() + ms;
    this._broadcastState();
    this.after('phase', ms + this._ms('graceMs', 1.5), () => this._toVote());
  }

  _onOps(p, msg) {
    const r = this.round;
    if (!r || this.phase !== 'draw' || p.spectator || !r.ids.includes(p.id) || p.done) return;
    const res = sanitizeBatch(msg.ops, { allowClear: true }, p.stroke);
    p.stroke = res.stroke;
    for (const op of res.ops) logOp(p.ops, op, MAX_OPS);
  }

  _onDone(p) {
    const r = this.round;
    if (!r || this.phase !== 'draw' || !r.ids.includes(p.id) || p.done) return;
    p.done = true;
    if (r.ids.filter((id) => this._active(id)).every((id) => this.seats.get(id).done)) return this._toVote();
    this._broadcastState();
  }

  _toVote() {
    const r = this.round;
    if (!r || this.phase !== 'draw') return;
    this.clearTimers();
    this.phase = 'vote';
    const voters = this._activeIds().filter((id) => r.ids.includes(id));
    const authors = shuffle(r.ids);
    authors.forEach((id, i) => { r.keyOf.set(id, KEYS[i]); r.idOf.set(KEYS[i], id); });
    r.best = new Ballot({ voters, targets: r.ids });
    r.funny = new Ballot({ voters, targets: r.ids });
    r.endsAt = Date.now() + this._ms('voteMs', 60);
    this.broadcast({
      t: 'gallery', idx: r.idx, image: r.url, endsAt: r.endsAt, serverNow: Date.now(),
      items: authors.map((id) => ({ key: r.keyOf.get(id), ops: this.seats.get(id) ? this.seats.get(id).ops : [] })),
    });
    for (const id of r.ids) this.sendTo(this.seats.get(id), { t: 'mykey', key: r.keyOf.get(id) }); // 告訴每個人哪張是自己的（投票時要禁選）
    this._broadcastState();
    this.after('phase', r.endsAt - Date.now(), () => this._reveal());
  }

  _onVote(p, msg) {
    const r = this.round;
    if (!r || this.phase !== 'vote' || !r.best || r.best.has(p.id)) return;
    const best = r.idOf.get(msg.best);
    if (!best || !r.best.cast(p.id, best)) return; // 「最像」必選、不能投自己
    const funny = msg.funny ? r.idOf.get(msg.funny) : null;
    if (funny) r.funny.cast(p.id, funny);
    this.send(p.conn, { t: 'myvote', best: msg.best, funny: funny ? msg.funny : null });
    if (r.best.done) return this._reveal();
    this._broadcastState();
  }

  _reveal() {
    const r = this.round;
    if (!r || this.phase !== 'vote') return;
    this.clearTimers();
    this.phase = 'reveal';
    const bt = r.best.tally(); const ft = r.funny.tally();
    const gain = scoreVotes(bt, ft);
    const btop = Math.max(0, ...bt.values()); const ftop = Math.max(0, ...ft.values());
    for (const [id, d] of Object.entries(gain)) {
      const s = this.seats.get(id);
      if (!s) continue;
      s.score += d;
      if (btop > 0 && bt.get(id) === btop) s.wins++;
      if (ftop > 0 && ft.get(id) === ftop) s.funnies++;
    }
    const last = this.ri + 1 >= this.total;
    this.lastReveal = {
      t: 'reveal', idx: r.idx, total: this.total, last,
      title: r.img.title, character: r.img.character, source: r.img.source,
      items: r.ids.map((id) => ({ key: r.keyOf.get(id), id, nick: this._who(id).nick, best: bt.get(id) || 0, funny: ft.get(id) || 0, gain: gain[id] || 0 }))
        .sort((a, b) => b.gain - a.gain || b.best - a.best),
      ranking: this._ranking(), nextAt: Date.now() + this.T.turnEndMs, serverNow: Date.now(),
    };
    this.broadcast(this.lastReveal);
    this._broadcastState();
    this.after('phase', this.T.turnEndMs, () => this._advance());
  }

  _advance() { if (this.phase === 'reveal') this._beginRound(); }
  /** 房主略過這一回合：不計分，直接換下一張圖 */
  _abandon() { if (this.round && this.phase !== 'reveal' && this.phase !== 'final') this._beginRound(); }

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
  _ranking() { return rank(this._players().map((s) => ({ id: s.id, nick: s.nick, score: s.score, wins: s.wins, funnies: s.funnies }))); }
  _stateMsg() {
    const r = this.round;
    return {
      t: 'state', phase: this.phase, serverNow: Date.now(), idx: r ? r.idx : 0, total: this.total, endsAt: r ? r.endsAt : null,
      done: r ? r.ids.filter((id) => this.seats.get(id) && this.seats.get(id).done).length : 0, need: r ? r.ids.length : 0,
      voted: r && r.best ? r.best.count : 0, voters: r && r.best ? r.best.total : 0,
      players: [...this.seats.values()].map((s) => ({ id: s.id, nick: s.nick, connected: s.connected, score: s.score, spectator: s.spectator, done: !!s.done })),
    };
  }
  _broadcastState() { this.broadcast(this._stateMsg()); }

  snapshot(conn, member) {
    const r = this.round;
    if (r && this.phase === 'show') this.send(conn, { t: 'show', idx: r.idx, total: this.total, image: r.url, endsAt: r.endsAt, serverNow: Date.now() });
    if (r && this.phase === 'vote') {
      const order = [...r.idOf.keys()].sort();
      this.send(conn, { t: 'gallery', idx: r.idx, image: r.url, endsAt: r.endsAt, serverNow: Date.now(), items: order.map((k) => ({ key: k, ops: this.seats.get(r.idOf.get(k)) ? this.seats.get(r.idOf.get(k)).ops : [] })) });
      if (member && r.keyOf.has(member.id)) this.send(conn, { t: 'mykey', key: r.keyOf.get(member.id) });
      if (member && r.best && r.best.has(member.id)) {
        const k = r.keyOf.get(r.best.votes.get(member.id));
        const f = r.funny.votes.get(member.id);
        this.send(conn, { t: 'myvote', best: k, funny: f ? r.keyOf.get(f) : null });
      }
    }
    if (this.phase === 'reveal' && this.lastReveal) this.send(conn, this.lastReveal);
    if (this.phase === 'final' && this.lastFinal) this.send(conn, this.lastFinal);
  }

  onJoin(member) { this.seat(member, { score: 0, wins: 0, funnies: 0, spectator: true, ops: [], stroke: newStroke(), done: false }); this._broadcastState(); }
  onReconnect() { this._broadcastState(); }
  onDisconnect() { this._broadcastState(); }
  onLeave(member) {
    const r = this.round;
    const was = this.seats.get(member.id);
    this.seats.delete(member.id);
    if (this.phase === 'final') return;
    if (this._players().length < 2) return this._final();
    if (r && was && !was.spectator) {
      if (r.best) { r.best.drop(member.id); r.funny.drop(member.id); }
      if (this.phase === 'vote' && r.best.done) return this._reveal();
      if (this.phase === 'draw' && r.ids.every((id) => !this._active(id) || (this.seats.get(id) && this.seats.get(id).done))) return this._toVote();
    }
    this._broadcastState();
  }

  handle(conn, msg) {
    const p = this.seatOf(conn);
    if (!p) return;
    const host = this.isHost(p);
    switch (msg.t) {
      case 'ops': this._onOps(p, msg); break;
      case 'done': this._onDone(p); break;
      case 'vote': this._onVote(p, msg); break;
      case 'next': if (host && this.phase === 'reveal') this._advance(); break;
      case 'skip': if (host && this.phase !== 'reveal' && this.phase !== 'final') this._abandon(); break;
      case 'end': if (host && this.phase !== 'final') this._final(); break;
      default: break;
    }
  }

  tick() {
    const r = this.round;
    if (!r) return;
    if (this.phase === 'vote' && r.best) {
      for (const id of [...r.best.voters]) if (!this._active(id)) { r.best.drop(id); r.funny.drop(id); }
      if (r.best.done) this._reveal();
    }
    if (this.phase === 'draw' && !r.ids.some((id) => this._active(id) && !this.seats.get(id).done)) this._toVote();
  }

  serialize() { return null; }
}
