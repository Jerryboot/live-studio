// Keeps the person in the vertical frame. Windows finds the faces, on this PC; this decides where the frame goes.
// Each picture gets i.cam: the part of its width (0 to 1) that belongs in the middle of a vertical frame.
import { dims } from './inputs.js';

const { studio } = window;
const HOLD = 3000; // how long the frame waits where it is after the face is lost
const area = (p) => p.w * p.h;

export class Follower {
  constructor(eng) { this.eng = eng; this.last = -1e9; this.at = 0; this.busy = false; this.error = ''; this.watching = false; this.stats = { looks: 0, ms: 0, read: 0 }; }

  /** Every picture that is on air, or about to be. Scenes are opened up. */
  targets() {
    const e = this.eng, out = new Map();
    const add = (id, live, depth = 0) => {
      const i = e.get(id);
      if (!i || depth > 2) return;
      if (i.type === 'scene') i.p.slots.forEach((s) => add(s, live, depth + 1));
      else if (i.el && i.type !== 'replay' && dims(i)) out.set(i, live || out.get(i) || false);
    };
    if (e.pair?.pic) add(e.pair.pic, true);
    if (e.trans) { add(e.trans.from, true); add(e.trans.to, true); } else add(e.pgm, true);
    add(e.pvw, false);
    return out;
  }
  /** Width of the vertical frame as a part of this picture's width, and where the frame rests when nobody is found. */
  room(i) {
    const [w, h] = dims(i), L = i.look, wide = w / h * L.zoom / 100, crop = Math.min(1, 9 / 16 / wide);
    let rest = 0.5 + (+this.eng.set.vertX - 50) / 100 * (1 - crop) - L.x / 100 * (16 / 9) / wide;
    if (L.flip) rest = 1 - rest;
    return { crop, rest: Math.min(1 - crop / 2, Math.max(crop / 2, rest)) };
  }

  tick(now) {
    const dt = Math.min(0.1, (now - this.at) / 1000); this.at = now;
    const on = this.eng.set.follow && !this.error, list = on ? this.targets() : new Map();
    for (const i of this.eng.inputs.values()) if (i.cam !== undefined && !list.has(i)) { delete i.cam; delete i.fol; }
    if (!on) return;
    for (const i of list.keys()) this.move(i, now, dt);
    if (this.busy || now - this.last < 70) return;
    if (!this.watching && !['clip', 'vertical', 'pair-v'].some((n) => this.eng.feeds.has(n))) return;
    // The live picture is looked at about ten times a second, and the preview less often.
    let next = null, due = 0;
    for (const [i, live] of list) { const d = (now - i.fol.looked) / (live ? 90 : 400); if (d >= 1 && d > due) { due = d; next = i; } }
    if (next) this.look(next, now);
  }

  move(i, now, dt) {
    const { crop, rest } = this.room(i);
    const f = i.fol ||= { people: [], cur: null, lock: null, looked: -1e9, lost: -1e9, goal: null, v: 0, fresh: now + 700, moving: false, bigger: 0 };
    if (i.cam === undefined) i.cam = rest;
    let goal = this.choose(f, now, crop), speed = 3.6, dead = crop * 0.1;
    if (goal === null) { if (now - f.lost < HOLD) goal = f.goal ?? rest; else { goal = rest; speed = 1.3; dead = 0; f.lock = null; } }
    goal = Math.min(1 - crop / 2, Math.max(crop / 2, goal));
    // How fast the person is walking, so the frame keeps up instead of trailing behind them.
    const step = goal - (f.goal ?? goal), pace = Math.abs(step) > 0.08 || !dt ? 0 : step / dt;
    f.pace = (f.pace || 0) + (Math.max(-0.4, Math.min(0.4, pace)) - (f.pace || 0)) * Math.min(1, dt / 0.35);
    f.goal = goal;
    if (f.snap) { i.cam = goal; f.v = 0; f.moving = false; f.snap = false; return; }
    const off = goal - i.cam;
    if (!f.moving && Math.abs(off) <= dead) return;
    // A smooth start and a smooth stop, without swinging past the person.
    f.moving = true;
    f.v += (speed * speed * off - 2 * speed * (f.v - f.pace)) * dt; i.cam += f.v * dt;
    if (Math.abs(off) < 0.002 && Math.abs(f.v) < 0.004) { f.moving = false; f.v = 0; }
  }

  /** Who the frame should be on. Returns the middle of them, or null when nobody is there. */
  choose(f, now, crop) {
    const ok = f.people.filter((p) => p.hits > 1 || now < f.fresh);
    if (f.lock) return ok.includes(f.lock) ? (f.cur = f.lock).x : null;
    if (!ok.length) return null;
    const big = ok.reduce((a, b) => (area(b) > area(a) ? b : a));
    if (!ok.includes(f.cur)) f.cur = big;
    // Someone else has to be clearly closer, for a while, before the frame leaves the current person.
    const more = area(big) / area(f.cur);
    if (now < f.fresh && more > 1.3) { f.cur = big; f.bigger = 0; f.snap = true; } // just after a cut, the closest person wins at once
    else if (more > 1.8) { f.bigger ||= now; if (now - f.bigger > (more > 3 ? 400 : 1500)) { f.cur = big; f.bigger = 0; } } else f.bigger = 0;
    let lo = f.cur.x - f.cur.w * 0.75, hi = f.cur.x + f.cur.w * 0.75;
    // People standing together are kept together when they fit.
    for (const p of ok.filter((q) => q !== f.cur && q.w > f.cur.w * 0.6).sort((a, b) => Math.abs(a.x - f.cur.x) - Math.abs(b.x - f.cur.x))) {
      const a = Math.min(lo, p.x - p.w * 0.75), b = Math.max(hi, p.x + p.w * 0.75);
      if (b - a > crop) break;
      lo = a; hi = b;
    }
    return (lo + hi) / 2;
  }
  /** Follow the person at this spot in the picture (0 to 1), or go back to the main person. */
  pick(i, x, y) {
    const f = i?.fol; if (!f) return false;
    if (x === undefined) { f.lock = f.cur = null; return true; }
    const p = f.people.filter((q) => Math.abs(q.x - x) < q.w && Math.abs(q.y - y) < q.h * 1.2).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    if (p) f.lock = p;
    return !!p;
  }

  async look(i, now) {
    this.busy = true; this.last = now; i.fol.looked = now;
    try {
      const t = performance.now(), [w, h] = dims(i), k = 640 / Math.max(w, h), W = Math.round(w * k / 2) * 2, H = Math.round(h * k / 2) * 2;
      const cv = this.cv ||= new OffscreenCanvas(W, H);
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      const c = this.cx ||= cv.getContext('2d', { alpha: false });
      c.drawImage(i.el, 0, 0, W, H);
      // Read back in the background, so the live picture never waits.
      const vf = new VideoFrame(cv, { timestamp: 0 }), px = new Uint8Array(vf.allocationSize()), [lay] = await vf.copyTo(px).finally(() => vf.close());
      const grey = new Uint8Array(W * H), small = new Float32Array(144);
      for (let y = 0, n = 0; y < H; y++) for (let x = 0, p = lay.offset + y * lay.stride; x < W; x++, p += 4, n++) {
        const g = grey[n] = (px[p] + 2 * px[p + 1] + px[p + 2]) >> 2;
        small[(y * 9 / H | 0) * 16 + (x * 16 / W | 0)] += g;
      }
      const read = performance.now() - t, boxes = await studio.call('faces', { w: W, h: H, data: grey });
      this.stats.looks++; this.stats.read = read; this.stats.ms = performance.now() - t;
      if (i.fol) this.found(i.fol, boxes.map(([x, y, bw, bh]) => ({ x: (x + bw / 2) / W, y: (y + bh / 2) / H, w: bw / W, h: bh / H })), small.map((v) => v * 144 / (W * H)), this.eng.now());
    } catch (e) {
      // Pictures that are still loading cannot be read yet. Only a missing face finder turns following off.
      const m = /FACES: (.*)/.exec(e.message); if (m) { this.error = m[1]; this.eng.emit('follow-error', this.error); }
    } finally { this.busy = false; }
  }

  /** Matches the faces just found with the people already known. */
  found(f, boxes, small, now) {
    const near = (p, b) => Math.abs(p.x - b.x) < Math.max(p.w, b.w) * 1.3 && Math.abs(p.y - b.y) < Math.max(p.h, b.h) * 1.3 && b.w < p.w * 1.9 && p.w < b.w * 1.9;
    const diff = f.small ? small.reduce((a, v, n) => a + Math.abs(v - f.small[n]), 0) / 144 : 0; f.small = small;
    const known = f.lock || f.cur;
    // The picture changed completely: a cut to another camera. Start again and jump, because a slide would look wrong.
    if (diff > 14 && !(known && boxes.some((b) => near(known, b)))) { f.people = []; f.cur = f.lock = null; f.fresh = now + 700; f.lost = -1e9; f.goal = null; f.snap = !boxes.length; }
    const left = [...boxes];
    for (const p of [...f.people].sort((a, b) => (b === known) - (a === known) || area(b) - area(a))) {
      const b = left.filter((q) => near(p, q)).sort((a, c) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(c.x - p.x, c.y - p.y))[0];
      if (!b) continue;
      left.splice(left.indexOf(b), 1);
      p.x += (b.x - p.x) * 0.6; p.y += (b.y - p.y) * 0.6; p.w += (b.w - p.w) * 0.3; p.h += (b.h - p.h) * 0.3; p.hits++; p.seen = now;
    }
    const started = f.people.some((p) => p.hits > 1);
    for (const b of left) {
      const p = { ...b, hits: 1, seen: now };
      // The chosen person came back near where they were lost.
      if (f.lock && !f.people.includes(f.lock) && Math.abs(b.x - f.lock.x) < 0.2) { p.hits = 2; f.lock = p; }
      f.people.push(p);
    }
    if (!started && now < f.fresh && left.length && (f.goal === null || !f.met)) f.snap = true;
    f.met = started || left.length > 0;
    f.people = f.people.filter((p) => now - p.seen < 1000);
    if (f.people.length) f.lost = now;
  }
}
