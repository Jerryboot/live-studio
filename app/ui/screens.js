// Full-screen output on a projector, TV or LED wall connected to this PC.
import { drawInput } from './inputs.js';

const { studio } = window;

export class Screens {
  /** hooks: {plugged(display), changed()} */
  constructor(eng, hooks) {
    Object.assign(this, { eng, hooks, list: [], want: {}, auto: true, src: 'main', open: new Map(), ready: false });
    studio.on('displays', (l) => this.update(l));
    studio.on('screen-closed', (id) => { this.open.delete(id); hooks.changed(); });
  }
  save() { return { auto: this.auto, src: this.src, want: this.want }; }
  async start(saved) {
    if (saved) { this.auto = saved.auto !== false; this.src = saved.src || 'main'; this.want = saved.want || {}; }
    this.list = await studio.call('displays');
    // Screens that were showing the output last time carry on. Others wait to be asked.
    for (const d of this.list) if (!d.here && this.want[d.id]?.on) await this.show(d.id).catch(() => {});
    this.ready = true;
    this.hooks.changed();
  }
  async update(list) {
    const had = new Set(this.list.map((d) => d.id));
    this.list = list;
    for (const d of list) { const o = this.open.get(d.id); if (o && (o.cv.width !== d.w || o.cv.height !== d.h)) { o.cv.width = d.w; o.cv.height = d.h; } }
    if (this.ready) for (const d of list) {
      if (had.has(d.id) || d.here || this.open.has(d.id) || !(this.auto || this.want[d.id]?.on)) continue;
      try { await this.show(d.id); this.hooks.plugged(d); } catch { /* shown as off in the list */ }
    }
    this.hooks.changed();
  }
  /** What a screen shows: a mix or one input. Anything that no longer exists becomes the main show. */
  source(id) { const s = this.want[id]?.src || this.src; return this.eng.mixes.some((m) => m.id === s) || this.eng.get(s) ? s : 'main'; }
  setSource(id, src) { this.want[id] = { ...this.want[id], src }; if (this.open.has(id)) this.started(src); this.hooks.changed(); }
  started(src) { if (this.eng.get(src)) this.eng.onAir(src); }
  async show(id) {
    const d = this.list.find((x) => x.id === id);
    if (!d || this.open.has(id)) return;
    await studio.call('screenReady', id);
    const w = window.open('about:blank', 'screen-' + id);
    if (!w) throw new Error('This screen could not be opened. Try again.');
    const doc = w.document, cv = doc.createElement('canvas');
    doc.title = 'Live Studio output';
    doc.documentElement.style.cssText = doc.body.style.cssText = 'margin:0;height:100%;background:#000;overflow:hidden;cursor:none';
    cv.style.cssText = 'display:block;width:100vw;height:100vh';
    cv.width = d.w; cv.height = d.h; doc.body.append(cv);
    this.open.set(id, { w, cv, c: cv.getContext('2d', { alpha: false }) });
    this.want[id] = { src: this.source(id), on: true };
    this.started(this.want[id].src);
    this.hooks.changed();
  }
  async hide(id) { this.want[id] = { ...this.want[id], src: this.source(id), on: false }; this.open.delete(id); await studio.call('closeScreen', id); this.hooks.changed(); }
  /** Everything being sent to a screen right now. */
  get used() { return [...this.open.keys()].map((id) => this.source(id)); }
  paint(now) {
    for (const [id, o] of this.open) {
      const { c } = o, W = o.cv.width, H = o.cv.height, s = Math.min(W / 16, H / 9), w = s * 16, h = s * 9;
      const src = this.source(id), m = this.eng.mixes.find((x) => x.id === src);
      c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1;
      if (!m || w < W || h < H) { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); }
      c.translate((W - w) / 2, (H - h) / 2); c.imageSmoothingQuality = 'high';
      if (m) c.drawImage(m.canvas, 0, 0, w, h);
      else { c.save(); c.beginPath(); c.rect(0, 0, w, h); c.clip(); drawInput(c, this.eng.get(src), w, h, this.eng.get, now); c.restore(); }
    }
  }
}
