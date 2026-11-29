// 維基競速（Wikipedia Race）：從條目 A 只靠條目內的超連結點到條目 B，限時內先到的先贏，沒到的算 DNF。
//
// 出題：伺服器向 zh.wikipedia.org 隨機挑起點與目標（見 server/wiki.mjs），每一回合所有人用同一組題目。
// 瀏覽：由各人的瀏覽器直接向維基百科要條目內容（伺服器不代理），所以伺服器看不到文章；玩家每點一個連結／按「上一頁」就回報一次（nav）。
//       伺服器只記步數與路徑、判斷是否抵達目標，用伺服器收到訊息的時間當成績（先到先贏）。
// 計分：每回合有 n 位玩家，第 r 個抵達的人得 n−r+1 分，DNF 0 分；多回合累計。
//
// 階段：loading（出題中）→ intro（看起點與目標）→ play（限時競速）→ roundEnd（結果與路徑）→ … → final；出題失敗是 failed。
import { MAX_PLAYERS, num, oneOf } from '../protocol.mjs';
import { GameBase } from './base.mjs';
import { pickPair, normTitle, DIFFICULTIES } from '../wiki.mjs';

const DEFAULTS = { duration: 300, rounds: 1, difficulty: 'medium', pool: 'random' };
const POOLS = ['random', 'popular'];
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

const freshSeat = (extra = {}) => ({ score: 0, wins: 0, finishes: 0, rounds: 0, spectator: false, ...roundFields(), ...extra });
function roundFields() { return { clicks: 0, stack: [], doneMs: null, doneRank: null, points: 0 }; }

function rank(rows) {
  const sorted = rows.slice().sort((a, b) => b.score - a.score || b.wins - a.wins || a.nick.localeCompare(b.nick));
  let r = 0;
  return sorted.map((p, i) => { if (i === 0 || p.score !== sorted[i - 1].score || p.wins !== sorted[i - 1].wins) r = i + 1; return { ...p, rank: r }; });
}

export class WikiRaceGame extends GameBase {
  static meta = {
    id: 'wikirace', name: '維基競速', icon: '🧭', min: 2, max: MAX_PLAYERS, roles: ['player'],
    desc: '隨機抽兩個維基百科條目（繁體中文），所有人從 A 條目出發，只能點條目裡的超連結走到 B 條目，可以按上一頁。限時內先到的先贏，沒到的算 DNF。',
  };
  static defaults = DEFAULTS;
  static clean(input, prev = DEFAULTS) {
    const s = input && typeof input === 'object' ? input : {};
    return {
      duration: num(s.duration ?? prev.duration, 60, 1800, prev.duration),
      rounds: num(s.rounds ?? prev.rounds, 1, 5, prev.rounds),
      difficulty: oneOf(s.difficulty ?? prev.difficulty, DIFFICULTIES, prev.difficulty),
      pool: oneOf(s.pool ?? prev.pool, POOLS, prev.pool),
    };
  }
  static info() { return {}; }
  static restore() { return null; } // 題目要即時向維基百科取，重啟後直接回大廳

  constructor(hub, settings) {
    super(hub, settings);
    this.phase = 'loading';
    this.ti = 0; // 目前第幾回合（0 起算）
    this.round = null; // { idx, start, target, introEndsAt, playAt, endsAt }
    this.pairs = new Map(); // 回合 → Promise<{start,target}>
    this.dead = false;
    this.stopAfter = false; // 房主在回合中途按「結束遊戲」：先結算這一回合，再進總排行
    this.error = null;
    this.lastRoundEnd = null;
    this.lastFinal = null;
  }

  get total() { return this.settings.rounds; }

  start() {
    for (const m of this.hub.players.values()) this.seat(m, freshSeat({ spectator: !m.connected }));
    this.ti = 0;
    this._beginRound();
  }

  canJoin() { return true; } // 中途加入的人先當觀眾，下一局才參加

  // ===== 出題 =====
  _pair(i) {
    let p = this.pairs.get(i);
    if (!p) {
      p = pickPair(this.settings.difficulty, this.settings.pool);
      p.catch(() => { if (this.pairs.get(i) === p) this.pairs.delete(i); }); // 失敗就不要快取，下次重抽
      this.pairs.set(i, p);
    }
    return p;
  }

  _playableIds() { return [...this.seats.values()].filter((s) => !s.spectator).map((s) => s.id); }
  _active(s) { return !!s && (s.connected || Date.now() - s.lastSeen <= this.T.staleMs); }

  // ===== 回合 =====
  _beginRound() {
    this.clearTimers();
    if (this.stopAfter || this.ti >= this.total || !this._playableIds().length) return this._final();
    const idx = this.ti;
    this.phase = 'loading';
    this.round = null;
    this._broadcastState();
    this._pair(idx).then((pair) => {
      if (this.dead || this.phase !== 'loading' || this.ti !== idx) return;
      for (const s of this.seats.values()) Object.assign(s, roundFields());
      const introMs = this.T.wrIntroMs ?? this.T.introMs;
      this.round = { idx: idx + 1, start: pair.start, target: pair.target, introEndsAt: Date.now() + introMs, playAt: null, endsAt: null };
      this.phase = 'intro';
      this._broadcastState();
      this.after('intro', introMs, () => this._play());
    }, (e) => {
      if (this.dead || this.ti !== idx) return;
      console.error('維基競速出題失敗', e && e.message);
      this.error = '無法從維基百科取得題目：' + ((e && e.message) || '連不上 zh.wikipedia.org') + '。請稍後再試，或把難度改成「困難」。';
      this.phase = 'failed';
      this._broadcastState();
    });
  }

  _play() {
    if (this.phase !== 'intro') return;
    const r = this.round;
    r.playAt = Date.now();
    r.endsAt = r.playAt + this.settings.duration * 1000;
    for (const s of this.seats.values()) if (!s.spectator) s.stack = [{ title: r.start.title, display: r.start.display }];
    this.phase = 'play';
    if (this.ti + 1 < this.total) this._pair(this.ti + 1).catch(() => {}); // 先備好下一回合的題目
    this._broadcastState();
    this.after('round', this.settings.duration * 1000, () => this._endRound('time'));
  }

  /** 還在線上的參賽者都抵達了（或沒人在線）就提早結束 */
  _checkAllDone() {
    if (this.phase !== 'play') return;
    const live = [...this.seats.values()].filter((s) => !s.spectator && this._active(s));
    if (live.every((s) => s.doneMs != null)) this._endRound(live.length ? 'all' : 'abandoned');
  }

  _endRound(reason) {
    if (this.phase !== 'play') return;
    this.clearTimers();
    const r = this.round;
    const players = [...this.seats.values()].filter((s) => !s.spectator);
    const n = players.length;
    const done = players.filter((s) => s.doneMs != null).sort((a, b) => a.doneRank - b.doneRank);
    done.forEach((s, i) => { s.points = n - i; s.score += s.points; s.finishes++; if (i === 0) s.wins++; });
    for (const s of players) s.rounds++;
    const row = (s) => ({
      id: s.id, nick: s.nick, rank: s.doneRank, ms: s.doneMs, clicks: s.clicks, points: s.points,
      path: s.stack.map((x) => x.display),
    });
    this.phase = 'roundEnd';
    const last = this.stopAfter || this.ti + 1 >= this.total;
    this.lastRoundEnd = {
      t: 'roundEnd', idx: r.idx, total: this.total, last, reason, start: r.start, target: r.target,
      results: [...done.map(row), ...players.filter((s) => s.doneMs == null).sort((a, b) => b.clicks - a.clicks).map(row)],
      ranking: this._ranking(), nextAt: Date.now() + (this.T.wrEndMs ?? this.T.turnEndMs), serverNow: Date.now(),
    };
    this.broadcast(this.lastRoundEnd);
    this._broadcastState();
    this.after('next', (this.T.wrEndMs ?? this.T.turnEndMs), () => this._advance());
  }

  _advance() {
    if (this.phase !== 'roundEnd') return;
    this.clearTimers();
    this.ti++;
    this._beginRound();
  }

  _final() {
    this.clearTimers();
    this.phase = 'final';
    this.round = null;
    this.lastFinal = { t: 'final', total: this.total, ranking: this._ranking() };
    this.broadcast(this.lastFinal);
    this._broadcastState();
  }

  // ===== 狀態 =====
  _ranking() {
    return rank([...this.seats.values()].filter((s) => !s.spectator || s.rounds > 0)
      .map((s) => ({ id: s.id, nick: s.nick, score: s.score, wins: s.wins, finishes: s.finishes, rounds: s.rounds })));
  }

  _stateMsg() {
    const r = this.round;
    return {
      t: 'state', phase: this.phase, serverNow: Date.now(), total: this.total, duration: this.settings.duration, difficulty: this.settings.difficulty, error: this.error,
      idx: r ? r.idx : this.ti + 1, start: r ? r.start : null, target: r ? r.target : null,
      introEndsAt: r ? r.introEndsAt : null, endsAt: r ? r.endsAt : null,
      players: [...this.seats.values()].map((s) => ({
        id: s.id, nick: s.nick, connected: s.connected, score: s.score, spectator: s.spectator,
        clicks: s.clicks, cur: s.stack.length ? s.stack[s.stack.length - 1].display : null, doneRank: s.doneRank, done: s.doneMs != null, doneMs: s.doneMs,
      })),
    };
  }
  _broadcastState() { this.broadcast(this._stateMsg()); }

  snapshot(conn) {
    if (this.phase === 'roundEnd' && this.lastRoundEnd) this.send(conn, this.lastRoundEnd);
    if (this.phase === 'final' && this.lastFinal) this.send(conn, this.lastFinal);
  }

  // ===== 成員變動 =====
  onJoin(member) { this.seat(member, freshSeat({ spectator: true })); this._broadcastState(); }
  onReconnect() { this._broadcastState(); }
  onDisconnect() { this._broadcastState(); }
  onLeave(member) {
    this.seats.delete(member.id);
    if (this.phase !== 'final' && this.phase !== 'failed' && !this._playableIds().length) return this._final();
    this._checkAllDone();
    this._broadcastState();
  }

  handle(conn, msg) {
    const p = this.seatOf(conn);
    if (!p) return;
    switch (msg.t) {
      case 'nav': this._nav(p, msg); break;
      case 'next': if (this.isHost(p) && this.phase === 'roundEnd') this._advance(); break;
      case 'end':
        if (!this.isHost(p) || this.phase === 'final') break;
        if (this.phase === 'play') { this.stopAfter = true; this._endRound('ended'); } else this._final();
        break;
      default: break;
    }
  }

  /** 玩家回報「我現在在這個條目」：via = 'link' 點了連結｜'back' 按上一頁 */
  _nav(p, msg) {
    if (this.phase !== 'play' || p.spectator || p.doneMs != null) return;
    const title = clip(normTitle(msg.title), 200);
    if (!title) return;
    if (msg.via === 'back') {
      if (p.stack.length > 1) p.stack.pop();
    } else {
      p.stack.push({ title, display: clip(msg.display || title, 100) });
      if (p.stack.length > 400) p.stack.splice(1, 1);
      p.clicks++;
      if (title === normTitle(this.round.target.title)) {
        p.doneMs = Date.now() - this.round.playAt;
        p.doneRank = [...this.seats.values()].filter((s) => s.doneMs != null).length; // 抵達順序 = 名次（伺服器收到訊息的先後）
      }
    }
    this._broadcastState();
    if (p.doneMs != null) this._checkAllDone();
  }

  tick() {
    if (this.phase === 'play') this._checkAllDone();
  }

  destroy() { this.dead = true; super.destroy(); }
  serialize() { return null; }
}
