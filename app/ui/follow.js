// Keeps the person in the vertical frame. Windows finds the faces, on this PC; this decides where the frame goes.
// Each picture gets i.cam: the part of its width (0 to 1) that belongs in the middle of a vertical frame.
import { dims } from './inputs.js';
import { lookOf, alike } from './who.js';

const { studio } = window;
const HOLD = 3000; // how long the frame waits where it is after the face is lost
const LEAD = 1700, LAP = 1e9; // how far ahead files are read, and room for each time a file repeats (ms)
const settle = (ahead) => (ahead ? 1300 : 700); // how long after a cut the frame may still jump to the right person
const AWAY = 2000; // how long the main person can be missed before the frame goes to someone else
const SURE = 0.82, LIKELY = 0.78, NOT = 0.66; // how alike a face must be to the main person. Measured on a real church service.
const area = (p) => p.w * p.h;
/** The exact time of the picture a video is showing, in ms. */
function stamp(v, keep) { try { const vf = new VideoFrame(v), at = vf.timestamp / 1000; if (!keep) vf.close(); return { at, vf }; } catch { return null; } }

export class Follower {
  constructor(eng) { this.eng = eng; this.last = -1e9; this.at = 0; this.busy = false; this.error = ''; this.watching = false; this.main = null; this.lead = true; this.stats = { looks: 0, ms: 0, read: 0 }; }

  /** Every picture that is on air, or about to be. Scenes are opened up. */
  targets() {
    const e = this.eng, out = new Map();
    const add = (id, live, depth = 0) => {
      const i = e.get(id);
      if (!i || depth > 2) return;
      if (i.type === 'scene') i.p.slots.forEach((s) => add(s, live, depth + 1));
      else if (i.el && i.type !== 'replay' && i.type !== 'slides' && dims(i)) out.set(i, live || out.get(i) || false);
    };
    if (e.pair?.pic) add(e.pair.pic, true);
    if (e.trans) { add(e.trans.from, true); add(e.trans.to, true); } else add(e.pgm, true);
    for (const m of e.mixes) if (m !== e.main && e.feeds.has(m.id + ':vertical')) { add(m.pgm, true); if (m.trans) add(m.trans.from, true); }
    add(e.cur.pvw, false);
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
    for (const i of this.eng.inputs.values()) if ((i.cam !== undefined || i.scout) && !list.has(i)) { delete i.cam; delete i.fol; delete i.fview; this.unscout(i); }
    if (!on) return;
    const wanted = this.watching || [...this.eng.feeds.values()].some((f) => f.spec.h > f.spec.w);
    for (const [i, live] of list) {
      const v = i.el;
      // Files can be read ahead, so the frame is already in place when a cut inside the video arrives.
      if (this.lead && live && wanted && i.type === 'media' && v === i.mediaEl && !v.paused && !v.ended && v.duration > 3 && isFinite(v.duration)) this.ahead(i);
      else { if (i.scout) { this.unscout(i); i.fol = null; } i.cam = this.move(i, now, dt); }
    }
    if (this.busy || !wanted || now - this.last < 70) return;
    // The live picture is looked at about ten times a second, and the preview less often.
    let next = null, due = 0;
    for (const [i, live] of list) { if (!i.fol || (i.scout && i.scout.k < 0)) continue; const d = (now - i.fol.looked) / (live ? 90 : 400); if (d >= 1 && d > due) { due = d; next = i; } }
    if (next) this.look(next, now);
  }
  unscout(i) { const s = i.scout; if (!s) return; i.scout = null; delete i.fview; s.v.pause(); s.v.removeAttribute('src'); s.v.load(); }

  /** Plays a silent second copy of a file about a second ahead, plans where the frame goes, and uses the plan when the real picture gets there. */
  ahead(i) {
    const v = i.el, len = v.duration * 1000;
    let s = i.scout;
    if (s && s.src !== v.src) { this.unscout(i); s = null; }
    if (!s) {
      s = i.scout = { v: Object.assign(document.createElement('video'), { src: v.src, muted: true, preload: 'auto', playsInline: true }), src: v.src, T: -1, q: Promise.resolve() };
      this.jump(i, s, v.currentTime * 1000);
    }
    const at = stamp(v)?.at ?? v.currentTime * 1000, sv = s.v;
    if (s.T >= 0 && (at < s.T - 500 || at > s.T + 1500)) { if (v.loop && s.T > len - 2000 && at < 2000) s.lap++; else this.jump(i, s, at); }
    s.T = at; sv.loop = v.loop;
    const key = s.lap * LAP + at;
    if (!sv.seeking && sv.readyState >= 2) {
      const fr = stamp(sv, true);
      if (fr) {
        if (s.S >= 0 && fr.at < s.S - 500) s.slap++;
        const k = s.slap * LAP + fr.at; s.S = fr.at;
        if (k !== s.k) {
          const dt = s.k < 0 || k - s.k > 1000 ? 0.033 : Math.min(0.1, (k - s.k) / 1000);
          s.k = k;
          const cam = this.move(i, k, dt), f = i.fol;
          s.path.push({ t: k, cam, shot: f.shot, cur: f.cur, main: f.main, people: f.people.map((p) => ({ ...p, ref: p })) });
          this.compare(i, s, fr.vf, k);
        }
        fr.vf.close();
      }
      const lead = s.slap > s.lap ? s.S + len - at : s.S - at, rate = v.playbackRate * (lead < LEAD - 250 ? 2 : lead > LEAD + 250 ? 0.7 : 1);
      if (s.S >= 0 && (lead < -300 || lead > 4000)) this.jump(i, s, at);
      else { if (sv.playbackRate !== rate) sv.playbackRate = rate; if (sv.paused && !sv.ended) sv.play().catch(() => {}); }
    }
    let e = null, n = null;
    for (const p of s.path) { if (p.t <= key) e = n = p; else if (e && p.shot === e.shot && p.t <= key + 200) n = p; }
    if (e) { i.cam = n.cam; i.fview = e; while (s.path.length > 1 && s.path[1].t < key - 500) s.path.shift(); }
    else if (i.cam === undefined) i.cam = this.room(i).rest;
  }
  /** Starts reading ahead again, after a start or a move of the playhead. */
  jump(i, s, at) {
    Object.assign(s, { path: [], lap: 0, slap: 0, S: -1, k: -1, small: null, usual: 3 }); delete i.fview; i.fol = null;
    s.v.currentTime = Math.min(at + 200, i.el.duration * 1000 - 50) / 1000;
  }
  /** Spots a cut on the exact picture where it happens. */
  compare(i, s, vf, k) {
    const cv = s.cv ||= new OffscreenCanvas(32, 18), c = s.cx ||= cv.getContext('2d', { alpha: false }), fol = i.fol;
    c.drawImage(vf, 0, 0, 32, 18);
    const w = new VideoFrame(cv, { timestamp: 0 }), px = new Uint8Array(w.allocationSize());
    const read = w.copyTo(px).finally(() => w.close());
    s.q = s.q.then(async () => {
      const [lay] = await read, g = new Float32Array(576);
      for (let n = 0; n < 576; n++) { const p = lay.offset + (n / 32 | 0) * lay.stride + n % 32 * 4; g[n] = (px[p] + 2 * px[p + 1] + px[p + 2]) / 4; }
      if (i.scout !== s || i.fol !== fol) return;
      if (s.small) {
        const d = g.reduce((a, v, n) => a + Math.abs(v - s.small[n]), 0) / 576;
        if (d > 11 && d > s.usual * 3) this.cut(fol, k, s); else s.usual += (d - s.usual) * 0.15;
      }
      s.small = g;
    }).catch(() => {});
  }
  /** Another picture starts at this moment: forget who was where, and jump instead of sliding. */
  cut(f, now, s) {
    Object.assign(f, { shot: f.shot + 1, shotAt: now, people: [], cur: null, main: null, away: -1e9, fresh: now + settle(s), lost: -1e9, curAt: -1e9, on: null, goal: null, met: false, snap: true, small: null, looked: -1e9 });
    if (s) for (const p of s.path) if (p.t >= now) p.shot = f.shot;
  }
  /** What is known about the picture that is showing right now. */
  view(i) { return i?.fview || i?.fol; }

  move(i, now, dt) {
    const { crop, rest } = this.room(i);
    const f = i.fol ||= { people: [], cur: null, main: null, away: -1e9, looked: -1e9, lost: -1e9, goal: null, v: 0, cam: i.cam ?? rest, shot: 0, shotAt: now, fresh: now + settle(i.scout), curAt: -1e9, on: null, moving: false, bigger: 0 };
    let goal = this.choose(f, now, crop), speed = 3.6, dead = crop * 0.1;
    if (goal === null) { if (now - f.lost < HOLD) goal = f.goal ?? rest; else { goal = rest; speed = 1.3; dead = 0; } }
    goal = Math.min(1 - crop / 2, Math.max(crop / 2, goal));
    // How fast the person is walking, so the frame keeps up instead of trailing behind them.
    const step = goal - (f.goal ?? goal), pace = Math.abs(step) > 0.08 || !dt ? 0 : step / dt;
    f.pace = (f.pace || 0) + (Math.max(-0.4, Math.min(0.4, pace)) - (f.pace || 0)) * Math.min(1, dt / 0.35);
    f.goal = goal;
    if (f.snap) {
      f.cam = goal; f.v = 0; f.pace = 0; f.moving = false; f.snap = false; f.on = f.cur;
      // Planned ahead, so the whole shot so far can still be put right before anyone sees it.
      if (i.scout) for (const p of i.scout.path) if (p.shot === f.shot) p.cam = goal;
      return f.cam;
    }
    const old = f.on, other = f.cur && old && f.cur !== old; f.on = f.cur;
    if (other && Math.abs(goal - f.cam) > crop * 0.5) {
      f.cam = goal; f.v = f.pace = 0; f.moving = false;
      // Read ahead, so the switch can happen when the last person was lost, not after waiting for them.
      if (i.scout && old.seen < now - 300) for (const p of i.scout.path) if (p.shot === f.shot && p.t > old.seen + 200) {
        const x = p.people.find((q) => q.ref === f.cur)?.x ?? goal;
        p.cam = Math.min(1 - crop / 2, Math.max(crop / 2, x));
      }
      return f.cam;
    }
    const off = goal - f.cam;
    if (!f.moving && Math.abs(off) <= dead) return f.cam;
    // A smooth start and a smooth stop, without swinging past the person.
    f.moving = true;
    f.v += (speed * speed * off - 2 * speed * (f.v - f.pace)) * dt; f.cam += f.v * dt;
    if (Math.abs(off) < 0.002 && Math.abs(f.v) < 0.004) { f.moving = false; f.v = 0; }
    return f.cam;
  }

  /** Who the frame should be on. Returns the middle of them, or null when nobody is there. */
  choose(f, now, crop) {
    const ok = f.people.filter((p) => p.hits > 1 || now < f.fresh);
    if (this.main) {
      if (ok.includes(f.main)) return (f.cur = f.main).x;
      if (now < f.away) return null; // probably just turned away, so wait a moment
    }
    if (!ok.length) return null;
    if (f.cur && !ok.includes(f.cur) && now >= f.fresh && now < f.curAt + 1800 && !this.main) return null;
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
  /** Makes the person at this spot in the picture (0 to 1) the main person. They are looked for in every picture from now on. */
  pick(i, x, y) {
    const f = i?.fol, seen = this.view(i); if (!f) return false;
    const p = seen.people.filter((q) => q.look && Math.abs(q.x - x) < q.w && Math.abs(q.y - y) < q.h * 1.2).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    if (!p) return false;
    this.clearMain();
    const photo = Object.assign(document.createElement('canvas'), { width: 96, height: 96 }), [w, h] = dims(i), s = Math.max(p.w * w, p.h * h) * 1.7;
    photo.getContext('2d').drawImage(i.el, p.x * w - s / 2, p.y * h - s / 2, s, s, 0, 0, 96, 96);
    this.main = { looks: [p.look], others: seen.people.filter((q) => q !== p && q.look).map((q) => q.look), since: performance.now(), photo };
    const own = p.ref || p;
    if (f.people.includes(own)) { own.like = 1; own.hits = Math.max(2, own.hits); f.main = own; }
    return true;
  }
  /** Back to following whoever is closest to the camera. */
  clearMain() { this.main = null; for (const i of this.eng.inputs.values()) if (i.fol) { i.fol.main = i.fol.cur = null; for (const p of i.fol.people) delete p.like; } }
  /** Looks for the main person among the faces just seen. */
  recognise(f, now) {
    const m = this.main; if (!m) return;
    const seen = f.people.filter((p) => p.seen === now && p.look && p.w * 640 > 15);
        for (const p of seen) {
      p.now = Math.max(...m.looks.map((l) => alike(l, p.look)));
      // Looks more like someone who once stood beside the main person, so it is not them.
      if (m.others.some((l) => alike(l, p.look) > p.now)) p.now = Math.min(p.now, 0.6);
      p.like = p.like === undefined ? p.now : p.like * 0.65 + p.now * 0.35;
    }
    const best = seen.reduce((a, b) => (!a || b.like > a.like ? b : a), null);
    if (f.main && !f.people.includes(f.main)) f.main = null;
    // The picture faded to someone else in the same place, or two people crossed.
    if (f.main && (f.main.like < NOT || (best && best !== f.main && best.like > LIKELY && best.like > f.main.like + 0.06))) { f.main = null; f.away = -1e9; }
    if (!f.main && best && (best.now >= SURE || (best.like >= LIKELY && best.hits > 1))) { f.main = best; best.hits = Math.max(2, best.hits); if (now < f.fresh) f.snap = true; }
    if (f.main?.seen !== now) return;
    f.away = now + AWAY;
    // Learns new angles while following, but only from looks that clearly belong to the same person.
    const n = f.main.now, me = f.main, rest = seen.filter((p) => p !== me);
    if (n >= SURE) for (const p of rest) if (p.hits > 1 && p.now < n - 0.06 && !m.others.some((l) => alike(l, p.look) > 0.88)) { m.others.push(p.look); if (m.others.length > 20) m.others.shift(); }
    if (rest.some((p) => Math.abs(p.x - me.x) < (p.w + me.w) * 1.1)) return; // too close together to tell whose clothes are whose
    if (n < 0.9 && n >= (performance.now() - m.since < 3000 ? 0.7 : SURE) && m.looks.length < 14 && performance.now() - (m.learned || 0) > 300) { m.looks.push(f.main.look); m.learned = performance.now(); }
  }
  async look(i, now) {
    this.busy = true; this.last = now; i.fol.looked = now;
    try {
      const t = performance.now(), [w, h] = dims(i), src = i.scout ? i.scout.v : i.el, f = i.fol, when = i.scout ? i.scout.k : null, k = Math.min(1, 960 / Math.max(w, h)), W = Math.round(w * k / 2) * 2, H = Math.round(h * k / 2) * 2;
      const cv = this.cv ||= new OffscreenCanvas(W, H);
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      const c = this.cx ||= cv.getContext('2d', { alpha: false });
      c.drawImage(src, 0, 0, W, H);
      // Read back in the background, so the live picture never waits.
      const vf = new VideoFrame(cv, { timestamp: 0 }), rb = vf.format[0] === 'B' ? 2 : 0, px = new Uint8Array(vf.allocationSize()), [lay] = await vf.copyTo(px).finally(() => vf.close());
      const grey = new Uint8Array(W * H), small = new Float32Array(144);
      for (let y = 0, n = 0; y < H; y++) for (let x = 0, p = lay.offset + y * lay.stride; x < W; x++, p += 4, n++) {
        const g = grey[n] = (px[p] + 2 * px[p + 1] + px[p + 2]) >> 2;
        small[(y * 9 / H | 0) * 16 + (x * 16 / W | 0)] += g;
      }
      const read = performance.now() - t, boxes = await studio.call('faces', { w: W, h: H, data: grey });
      this.stats.looks++; this.stats.read = read; this.stats.ms = performance.now() - t;
      const im = { px, grey, W, H, off: lay.offset, stride: lay.stride, r: rb, b: 2 - rb };
      // A look from before a cut says nothing about the new picture.
      if (f && i.fol === f && (when === null || when >= f.shotAt)) this.found(f, boxes.map(([x, y, bw, bh]) => ({ look: lookOf(im, { x: x + bw / 2, y: y + bh / 2, w: bw, h: bh }), x: (x + bw / 2) / W, y: (y + bh / 2) / H, w: bw / W, h: bh / H })), small.map((v) => v * 144 / (W * H)), when ?? this.eng.now(), i.scout);
    } catch (e) {
      // Pictures that are still loading cannot be read yet. Only a missing face finder turns following off.
      const m = /FACES: (.*)/.exec(e.message); if (m) { this.error = m[1]; this.eng.emit('follow-error', this.error); }
    } finally { this.busy = false; }
  }

  /** Matches the faces just found with the people already known. */
  found(f, boxes, small, now, s) {
    const near = (p, b) => Math.abs(p.x - b.x) < Math.max(p.w, b.w) * 1.3 && Math.abs(p.y - b.y) < Math.max(p.h, b.h) * 1.3 && b.w < p.w * 1.9 && p.w < b.w * 1.9;
    const diff = f.small ? small.reduce((a, v, n) => a + Math.abs(v - f.small[n]), 0) / 144 : 0; f.small = small;
    const known = f.main || f.cur;
    // The picture changed completely: a cut to another camera. Start again and jump, because a slide would look wrong.
    if (diff > 14 && !(known && boxes.some((b) => near(known, b)))) { this.cut(f, now, s); f.small = small; }
    const left = [...boxes];
    for (const p of [...f.people].sort((a, b) => (b === known) - (a === known) || area(b) - area(a))) {
      const b = left.filter((q) => near(p, q)).sort((a, c) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(c.x - p.x, c.y - p.y))[0];
      if (!b) continue;
      left.splice(left.indexOf(b), 1);
      p.x += (b.x - p.x) * 0.6; p.y += (b.y - p.y) * 0.6; p.w += (b.w - p.w) * 0.3; p.h += (b.h - p.h) * 0.3; p.hits++; p.seen = now; p.look = b.look;
    }
    const started = f.people.some((p) => p.hits > 1);
    for (const b of left) {
      const p = { ...b, hits: 1, seen: now };
      f.people.push(p);
    }
    if (!started && now < f.fresh && left.length && (f.goal === null || !f.met)) f.snap = true;
    f.met = started || left.length > 0;
    f.people = f.people.filter((p) => now - p.seen < 1000);
    if (f.people.length) f.lost = now;
    if (f.cur?.seen === now) f.curAt = now;
    this.recognise(f, now);
  }
}
