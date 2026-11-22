// 投票／評分的純函式小工具：一人一票、不能投自己、可排除某些人，並能統計與判斷「過半」。
// 用法：const v = new Ballot({ voters: [...ids], targets: [...ids], self: false }); v.cast(voter, target); v.tally();

export class Ballot {
  /**
   * voters  有資格投票的人 id
   * targets 可以被投的對象 id（預設 = voters）
   * self    是否允許投自己（預設不行）
   * min/max 若是星等評分：值的範圍（整數）；不設則任意對象值
   */
  constructor({ voters, targets = voters, self = false, min = null, max = null } = {}) {
    this.voters = new Set(voters);
    this.targets = new Set(targets);
    this.self = self;
    this.min = min; this.max = max;
    this.votes = new Map(); // voter → value（對象 id 或星數）
  }

  /** 投票。成功回傳 true；沒資格、投自己、對象不合法、已投過一律回傳 false */
  cast(voter, value) {
    if (!this.voters.has(voter) || this.votes.has(voter)) return false;
    if (this.min != null) {
      const n = Math.round(Number(value));
      if (!Number.isFinite(n) || n < this.min || n > this.max) return false;
      this.votes.set(voter, n);
      return true;
    }
    if (!this.targets.has(value)) return false;
    if (!this.self && value === voter) return false;
    this.votes.set(voter, value);
    return true;
  }

  has(voter) { return this.votes.has(voter); }
  get done() { return this.votes.size >= this.voters.size; }
  get total() { return this.voters.size; }
  get count() { return this.votes.size; }

  /** 某位選民離開：從名單移除，他投的票一併作廢 */
  drop(id) { this.voters.delete(id); this.votes.delete(id); }

  /** 統計：對象 id → 得票數（沒票的對象也會列出，值為 0） */
  tally() {
    const t = new Map([...this.targets].map((id) => [id, 0]));
    for (const v of this.votes.values()) t.set(v, (t.get(v) || 0) + 1);
    return t;
  }

  /** 星等評分的平均（無人評分回傳 null），四捨五入到小數 2 位 */
  average() {
    if (!this.votes.size) return null;
    let s = 0;
    for (const v of this.votes.values()) s += v;
    return Math.round((s / this.votes.size) * 100) / 100;
  }

  /** 得票最高的對象 id 陣列（全是 0 票時回傳空陣列） */
  leaders() {
    const t = this.tally();
    let best = 0;
    for (const n of t.values()) best = Math.max(best, n);
    return best > 0 ? [...t].filter(([, n]) => n === best).map(([id]) => id) : [];
  }
}

/** 嚴格過半：count 超過 total 的一半 */
export const isMajority = (count, total) => total > 0 && count * 2 > total;
