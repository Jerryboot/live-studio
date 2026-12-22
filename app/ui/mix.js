// A mix: its own live picture, preview, transition and overlays. "main" is the show itself.
import { drawInput, isOverlayType, vertical } from './inputs.js';

export const MAX_MIXES = 4;

export class Mix {
  constructor(eng, id, name) {
    Object.assign(this, { eng, id, name, rec: false, pgm: null, pvw: null, trans: null, ftb: 0, ftbTarget: 0 });
    this.overlays = [null, null, null, null].map(() => ({ id: '', on: false, a: 0 }));
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.resize();
  }
  resize() { const h = +this.eng.set.res; this.canvas.width = h * 16 / 9; this.canvas.height = h; }
  get(id) { return this.eng.get(id); }
  changed() { this.eng.emit('change'); }
  /** Inputs showing in this mix. */
  get live() { return [this.pgm, ...this.overlays.filter((o) => o.on).map((o) => o.id)]; }

  /** Draws the mix. The vertical version is composed separately, with step = false so animations advance once. */
  render(now, c = this.ctx, W = this.canvas.width, H = this.canvas.height, step = true) {
    const { set, get } = this.eng;
    vertical.x = +set.vertX;
    const draw = (id) => drawInput(c, get(id), W, H, get, now);
    c.globalAlpha = 1; c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    const T = this.trans;
    if (T) {
      if (T.start !== null) T.t = Math.min(1, (now - T.start) / T.dur);
      const p = T.t, e = p * p * (3 - 2 * p);
      const layer = (id, f) => { c.save(); f(); draw(id); c.restore(); };
      // globalAlpha is inherited by drawInput, so a fade is two passes over black.
      switch (T.type) {
        case 'wipe':
          layer(T.from, () => {});
          c.save(); c.beginPath(); c.rect(0, 0, W * e, H); c.clip(); c.fillStyle = '#000'; c.fillRect(0, 0, W, H); draw(T.to); c.restore(); break;
        case 'slide':
          layer(T.from, () => c.translate(-W * e, 0)); layer(T.to, () => c.translate(W * (1 - e), 0)); break;
        case 'zoom':
          layer(T.from, () => { const s = 1 + e * 0.6; c.translate(W / 2 * (1 - s), H / 2 * (1 - s)); c.scale(s, s); });
          layer(T.to, () => { c.globalAlpha = e; }); break;
        case 'black':
          if (p < 0.5) layer(T.from, () => { c.globalAlpha = 1 - p * 2; }); else layer(T.to, () => { c.globalAlpha = p * 2 - 1; }); break;
        case 'blur':
          this.blend(T, draw, e, c, W, H);
          this.selfBlur(Math.sin(p * Math.PI) * 28, c, W, H); break;
        default: this.blend(T, draw, e, c, W, H);
      }
      if (step && p >= 1 && T.start !== null) { this.trans = null; this.changed(); }
    } else draw(this.pgm);
    for (const o of this.overlays) {
      const goal = o.on ? 1 : 0, ti = get(o.id), third = ti?.type === 'title' ? ti : null;
      const secs = !third ? 0.35 : third.p.anim === 'none' ? 0.001 : third.p.anim === 'template' ? 0.8 : 0.4;
      if (step) o.a += Math.sign(goal - o.a) * Math.min(Math.abs(goal - o.a), 1 / (set.fps * secs));
      if (third) { if (o.a > 0) drawInput(c, third, W, H, get, now, 0, o.a); continue; }
      if (o.a > 0 && o.id) { const e = o.a * o.a * (3 - 2 * o.a); c.save(); c.globalAlpha = e; c.translate(0, (1 - e) * H * 0.04); draw(o.id); c.restore(); }
    }
    if (step) this.ftb += Math.sign(this.ftbTarget - this.ftb) * Math.min(Math.abs(this.ftbTarget - this.ftb), 1 / (set.fps * 0.8));
    if (this.ftb > 0) { c.globalAlpha = this.ftb; c.fillStyle = '#000'; c.fillRect(0, 0, W, H); c.globalAlpha = 1; }
  }
  blend(T, draw, e, c, W, H) {
    draw(T.from);
    c.save(); c.globalAlpha = e; c.fillStyle = '#000';
    // Graphics with transparency need the old picture dimmed underneath them.
    const to = this.get(T.to);
    if (!to || isOverlayType(to) || to.key.on) c.fillRect(0, 0, W, H);
    draw(T.to); c.restore();
  }
  selfBlur(px, c, W, H) {
    if (px < 1) return;
    const s = this.small ||= Object.assign(document.createElement('canvas'), { width: 480, height: 270 });
    const g = s.getContext('2d'); g.filter = `blur(${px / 4}px)`; g.drawImage(c.canvas, 0, 0, 480, 270);
    c.drawImage(s, 0, 0, W, H);
  }

  // ---------- switching ----------
  begin(type, start) {
    if (!this.pvw || this.pvw === this.pgm || this.trans) return false;
    const from = this.pgm, to = this.pvw;
    this.trans = { from, to, type, start, dur: +this.eng.set.transMs, t: 0 };
    this.pgm = to; this.pvw = from;
    this.eng.onAir(to); this.changed();
    return true;
  }
  auto(type = this.eng.set.transType) { return this.begin(type, this.eng.now()); }
  cut() {
    if (!this.pvw || this.pvw === this.pgm) return;
    this.trans = null;
    [this.pgm, this.pvw] = [this.pvw, this.pgm];
    this.eng.onAir(this.pgm); this.changed();
  }
  /** Manual fader: 0..1 */
  tbar(v) {
    if (!this.trans && v > 0 && v < 1) this.begin(this.eng.set.transType, null);
    if (this.trans && this.trans.start === null) {
      this.trans.t = v;
      if (v >= 1) { this.trans = null; this.changed(); }
      else if (v <= 0) { [this.pgm, this.pvw] = [this.trans.from, this.trans.to]; this.trans = null; this.changed(); }
    }
  }
  take(id) { if (!this.get(id) || id === this.pgm) return; const keep = this.pvw; this.pvw = id; this.cut(); if (keep && keep !== id) this.pvw = keep; this.changed(); }
}
