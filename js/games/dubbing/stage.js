// 配音大師的「YouTube 舞台」：包住 js/player.js 的 ClipPlayer，讓錄音／評分／頒獎畫面可以像用本機影片一樣播一段 YouTube 片段。
// 預設一律靜音（玩家要自己配音，原聲會蓋過別人也會被麥克風收進去）。
import { ClipPlayer } from '../../player.js';
import { el } from '../../hub/view.js';
import { parseClipRef } from './clipref.js';

const stages = new Set();
/** 暫停所有 YouTube 舞台（換畫面、離開遊戲時用） */
export const stopAllStages = () => stages.forEach((s) => s.stop());

/** YouTube 播放器的錯誤代碼 → 給人看的說明 */
export function ytErrText(code) {
  if (code === 'stuck') return '影片載入太久了（網路不穩，或這支影片在你的地區無法播放）';
  if (code === 2) return 'YouTube 說這個影片網址無效';
  if (code === 100) return '找不到這支影片（可能已被刪除或設為私人）';
  if (code === 101 || code === 150) return '這支影片的擁有者不允許嵌入播放';
  return typeof code === 'string' ? code : 'YouTube 播放器發生錯誤';
}

let seq = 0;

export class YtStage {
  /**
   * @param {HTMLElement} box 放 iframe 的容器（要自己設好大小）
   * @param {{sound?:boolean, controls?:boolean}} [opts] sound=有聲音；controls=顯示 YouTube 原生控制列（片段登記用）
   */
  constructor(box, { sound = false, controls = false } = {}) {
    this.box = box;
    this.sound = sound;
    this.controls = controls;
    this.player = null;
    this.initP = null;
    this.clip = null; // {ytId,start,duration}
    this.cued = false; // 已經對播放器下過「預載 this.clip」的指令
    this.cueReady = false; // 預載完成（收到 CUED 狀態）。沒完成就 seekTo／playVideo 會出錯，要改用 loadVideoById
    this.cb = {};
    this.started = false;
    this.err = el('div', 'dub-yt-err hidden');
    box.append(this.err);
    stages.add(this);
  }

  _ensure() {
    if (!this.initP) {
      const id = `dub-yt-${++seq}`;
      const slot = document.createElement('div');
      slot.id = id;
      this.box.prepend(slot);
      const p = new ClipPlayer(id, {
        onCued: () => { this.cueReady = true; if (this._cueDone) this._cueDone(); },
        onPlaying: () => { if (!this.started) { this.started = true; if (this.cb.onStart) this.cb.onStart(); } },
        onClipEnd: () => { const cb = this.cb; this.started = false; if (cb.onEnd) cb.onEnd(); },
        onProgress: (t, d) => { if (this.cb.onProgress) this.cb.onProgress(t, d); },
        onError: (c) => this._fail(c),
        onStuck: () => this._fail('stuck'),
      }, this.controls ? { controls: 1, disablekb: 0, fs: 1 } : {});
      p.volume = this.sound ? 80 : 0; // 先記著，播放器 ready 後會套用
      this.player = p;
      this.initP = p.init();
    }
    return this.initP;
  }

  _fail(code) {
    const msg = ytErrText(code);
    this.cued = false; this.cueReady = false; this.started = false;
    if (this._cueDone) this._cueDone(); // 還在等預載的 play() 不用再等了
    this.err.textContent = `⚠ ${msg}`;
    this.err.classList.remove('hidden');
    const cb = this.cb;
    if (cb.onFail) cb.onFail(msg);
  }

  /** 預載一個片段（不播放）。播放器 API 載不進來也不會丟例外，只會顯示錯誤 */
  async load(ref) {
    const r = parseClipRef(ref);
    if (!r) return;
    const clip = { ytId: r.ytId, start: r.start, duration: r.duration };
    this.clip = clip; this.cued = false; this.cueReady = false; this.started = false;
    this.cuePromise = new Promise((res) => { this._cueDone = res; });
    this.err.classList.add('hidden');
    try { await this._ensure(); } catch (e) { this._fail(e.message); return; }
    if (this.clip !== clip) return; // 載入期間已經換成別的片段
    this.player.cue(clip);
    this.cued = true;
  }

  /**
   * 從片段起點播到終點。onStart＝畫面真的開始播（錄音要在這個時間點才開始）；onEnd＝播到終點；onFail＝播不出來。
   * 每次呼叫會取代上一次的回呼。
   * @param {{onStart?:Function,onEnd?:Function,onFail?:(msg:string)=>void,onProgress?:(t:number,d:number)=>void}} cb
   */
  async play(cb = {}) {
    const clip = this.clip;
    if (!clip) return;
    this.cb = cb; this.started = false;
    this.err.classList.add('hidden');
    try { await this._ensure(); } catch (e) { this._fail(e.message); return; }
    if (this.cb !== cb || this.clip !== clip) return; // 等待期間被取消或換片
    // 剛下完預載指令、還沒收到 CUED 就馬上換指令，YouTube 會卡住或回報錯誤：先等預載完成（最多 4 秒）
    if (this.cued && !this.cueReady) await Promise.race([this.cuePromise, new Promise((r) => setTimeout(r, 4000))]);
    if (this.cb !== cb || this.clip !== clip) return;
    const p = this.player;
    if (this.cued && this.cueReady) { p.clip = clip; p.play(); } else { p.load(clip); this.cued = true; this.cueReady = true; }
  }

  stop() {
    this.cb = {}; this.started = false;
    if (this.player && this.player.ready) this.player.pause();
  }

  /** 片段登記用：直接拿 YouTube 原生播放器（不限制片段長度） */
  async raw() {
    await this._ensure();
    this.player.clip = null;
    return this.player.yt;
  }

  destroy() {
    stages.delete(this);
    if (this.player) this.player.destroy();
    this.player = null; this.initP = null;
  }
}

const thumb = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

/**
 * 頒獎／作品列表用：YouTube 片段（靜音）＋玩家的錄音同步播放。按下播放才會載入 YouTube（頁面上有很多作品時才不會拖慢）。
 * @returns {HTMLElement}
 */
export function dubbedClipNode(ref, audioUrl) {
  const r = parseClipRef(ref);
  const box = el('div', 'dub-media dub-ytmedia');
  const view = el('div', 'dub-ytview');
  view.style.backgroundImage = `url(${thumb(r.ytId)})`;
  const audio = el('audio'); audio.src = audioUrl; audio.preload = 'metadata';
  const stage = new YtStage(view);
  const btn = el('button', 'big primary dub-ytgo', '▶️ 播放（影片＋配音）');
  btn.type = 'button';
  const setBtn = (t) => { btn.textContent = t; };
  const finish = () => { audio.pause(); setBtn('🔁 再播一次'); };
  btn.addEventListener('click', async () => {
    audio.pause(); audio.currentTime = 0;
    setBtn('⏳ 載入中…');
    if (!stage.clip) await stage.load(ref);
    stage.play({
      onStart: () => { view.classList.add('live'); audio.currentTime = 0; audio.play().catch(() => {}); setBtn('⏸ 播放中…'); },
      onEnd: finish,
      onFail: () => { audio.pause(); setBtn('🔁 重試'); },
    });
  });
  box.append(view, btn, audio, el('p', 'note', '（YouTube 片段不能合成成影片：這裡是原片靜音＋你們的配音同步播放）'));
  box.stop = () => { stage.stop(); audio.pause(); if (btn.textContent.startsWith('⏸') || btn.textContent.startsWith('⏳')) setBtn('▶️ 播放（影片＋配音）'); };
  return box;
}
