// Engine: frame clock, transitions, audio mixer, encoders, data control, replay.
import { drawInput, isOverlayType, insideOf, vertical } from './inputs.js';
import { Follower } from './follow.js';

const { studio } = window;
export const CODECS = {
  av1: { label: 'AV1', str: 'av01.0.13M.08', key: 'av1', q: { best: 80, balanced: 115, saver: 145 }, max: 255 },
  hevc: { label: 'HEVC', str: 'hvc1.1.6.L153.B0', key: 'hevc', q: { best: 23, balanced: 28, saver: 32 }, max: 51 },
  h264: { label: 'H.264', str: 'avc1.640033', key: 'avc', q: { best: 21, balanced: 26, saver: 30 }, max: 51 },
};
export const TRANSITIONS = { fade: 'Fade', wipe: 'Wipe', slide: 'Slide', zoom: 'Zoom', black: 'Dip to black', blur: 'Blur' };

export class Engine extends EventTarget {
  constructor() {
    super();
    this.inputs = new Map();
    this.pgm = null; this.pvw = null;
    this.trans = null; // {from,to,start,dur,type,t}
    this.ftb = 0; this.ftbTarget = 0;
    this.overlays = [null, null, null, null].map(() => ({ id: '', on: false, a: 0 }));
    this.set = { res: 2160, fps: 30, codec: 'hevc', quality: 'balanced', cap: 14, compatCap: 4.5, vertCap: 4.5, vertX: 50, follow: true, audioK: 160, transType: 'fade', transMs: 500, hold: 10, clips: true, replay: true };
    this.feeds = new Map();
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.pcanvas = Object.assign(document.createElement('canvas'), { width: 960, height: 540 });
    this.pctx = this.pcanvas.getContext('2d', { alpha: false });
    this.get = (id) => this.inputs.get(id);
    this.stats = { frames: 0, late: 0, ms: 0, fps: 0 };
    this.follower = new Follower(this);
    this.resize();
    this.audio();
    this.t0 = performance.now(); this.idx = -1;
    // Timers in a worker keep running at full speed when the window is hidden.
    this.clock = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),4)'], { type: 'text/javascript' })));
    this.clock.onmessage = () => this.tick();
  }
  emit(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }
  get shared() { return ['main', 'compat', 'vertical'].some((n) => this.feeds.has(n)); }
  get busy() { return this.shared || !!this.pair; }
  resize() {
    const h = +this.set.res;
    this.canvas.width = h * 16 / 9; this.canvas.height = h;
  }
  now() { return performance.now() - this.t0; }

  // ---------- frame loop ----------
  tick() {
    const now = this.now(), fps = +this.set.fps;
    const due = Math.floor(now * fps / 1000);
    if (due <= this.idx) return;
    if (this.idx >= 0 && this.feedCount && due - this.idx > 1) this.stats.late += due - this.idx - 1;
    this.idx = due;
    const t = performance.now();
    this.at = now; this.follower.tick(now); this.render(now);
    this.encode(due, fps);
    if (due % 2 === 0) this.preview(now);
    this.stats.frames++;
    this.stats.ms = this.stats.ms * 0.95 + (performance.now() - t) * 0.05;
    if (t - (this.fpsT || 0) > 1000) { this.stats.fps = Math.round((this.stats.frames - (this.fpsN || 0)) * 1000 / (t - (this.fpsT || t - 1000))); this.fpsT = t; this.fpsN = this.stats.frames; }
  }
  fpsReset() { this.t0 = performance.now(); this.idx = -1; this.audioOff = null; }

  /** Draws the programme. The vertical version is composed separately, with step = false so animations advance once. */
  render(now, c = this.ctx, W = this.canvas.width, H = this.canvas.height, step = true) {
    vertical.x = +this.set.vertX;
    const draw = (id) => drawInput(c, this.get(id), W, H, this.get, now);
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
      if (step && p >= 1 && T.start !== null) { this.trans = null; this.emit('change'); }
    } else draw(this.pgm);
    for (const o of this.overlays) {
      const goal = o.on ? 1 : 0, ti = this.get(o.id), third = ti?.type === 'title' ? ti : null;
      const secs = !third ? 0.35 : third.p.anim === 'none' ? 0.001 : third.p.anim === 'template' ? 0.8 : 0.4;
      if (step) o.a += Math.sign(goal - o.a) * Math.min(Math.abs(goal - o.a), 1 / (this.set.fps * secs));
      if (third) { if (o.a > 0) drawInput(c, third, W, H, this.get, now, 0, o.a); continue; }
      if (o.a > 0 && o.id) { const e = o.a * o.a * (3 - 2 * o.a); c.save(); c.globalAlpha = e; c.translate(0, (1 - e) * H * 0.04); draw(o.id); c.restore(); }
    }
    if (step) this.ftb += Math.sign(this.ftbTarget - this.ftb) * Math.min(Math.abs(this.ftbTarget - this.ftb), 1 / (this.set.fps * 0.8));
    if (this.ftb > 0) { c.globalAlpha = this.ftb; c.fillStyle = '#000'; c.fillRect(0, 0, W, H); c.globalAlpha = 1; }
    if (this.ac) this.duck.gain.value = 1 - this.ftb;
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
  preview(now) {
    const c = this.pctx; c.fillStyle = '#000'; c.fillRect(0, 0, 960, 540);
    drawInput(c, this.get(this.pvw), 960, 540, this.get, now);
  }

  // ---------- switching ----------
  begin(type, start) {
    if (!this.pvw || this.pvw === this.pgm || this.trans) return false;
    const from = this.pgm, to = this.pvw;
    this.trans = { from, to, type, start, dur: +this.set.transMs, t: 0 };
    this.pgm = to; this.pvw = from;
    this.onAir(to); this.emit('change');
    return true;
  }
  auto(type = this.set.transType) { return this.begin(type, this.now()); }
  cut() {
    if (!this.pvw || this.pvw === this.pgm) return;
    this.trans = null;
    [this.pgm, this.pvw] = [this.pvw, this.pgm];
    this.onAir(this.pgm); this.emit('change');
  }
  /** Manual fader: 0..1 */
  tbar(v) {
    if (!this.trans && v > 0 && v < 1) this.begin(this.set.transType, null);
    if (this.trans && this.trans.start === null) {
      this.trans.t = v;
      if (v >= 1) { this.trans = null; this.emit('change'); }
      else if (v <= 0) { [this.pgm, this.pvw] = [this.trans.from, this.trans.to]; this.trans = null; this.emit('change'); }
    }
  }
  take(id) { if (!this.get(id) || id === this.pgm) return; const keep = this.pvw; this.pvw = id; this.cut(); if (keep && keep !== id) this.pvw = keep; this.emit('change'); }
  onAir(id) {
    // Start this video and any video showing inside it.
    for (const x of this.shown([id])) { const i = this.get(x); if (i?.type === 'media' && i.mediaEl) { if (i.mediaEl.ended) i.mediaEl.currentTime = 0; i.mediaEl.play().catch(() => {}); } }
    this.mix();
  }

  // ---------- audio ----------
  audio() {
    const ac = (this.ac = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' }));
    ac.resume();
    this.bus = ac.createGain();
    this.duck = ac.createGain();
    const lim = ac.createDynamicsCompressor();
    Object.entries({ threshold: -3, knee: 2, ratio: 20, attack: 0.002, release: 0.15 }).forEach(([k, v]) => { lim[k].value = v; });
    this.meter = ac.createAnalyser(); this.meter.fftSize = 1024;
    this.dest = new MediaStreamAudioDestinationNode(ac, { channelCount: 2 });
    this.bus.connect(this.duck).connect(lim).connect(this.meter).connect(this.dest);
    // Listening on this PC is a separate player, so its device can change without touching the stream.
    this.listen = Object.assign(new Audio(), { srcObject: this.dest.stream, muted: true });
    // Constant silence keeps the audio track flowing when nothing is playing.
    const s = ac.createConstantSource(); s.offset.value = 0; s.connect(this.bus); s.start();
    this.readAudio();
  }
  /** Turns listening on or off, on a chosen output ('' is the Windows default). */
  async setListen(on, deviceId = '') {
    const a = this.listen;
    if (a.sinkId !== deviceId) await a.setSinkId(deviceId);
    a.muted = !on;
    if (on) await a.play(); else a.pause();
  }
  async readAudio() {
    const rd = new MediaStreamTrackProcessor({ track: this.dest.stream.getAudioTracks()[0] }).readable.getReader();
    for (;;) {
      const { value, done } = await rd.read();
      if (done) return;
      if (this.aenc && this.aenc.state === 'configured') {
        const off = this.now() * 1000 - value.timestamp;
        if (this.audioOff == null || Math.abs(off - this.audioOff) > 90000) this.audioOff = off;
        try { this.aenc.encode(value); } catch (e) { this.fail('audio', e); }
      }
      value.close();
    }
  }
  attach(i) {
    this.detach(i);
    const ac = this.ac;
    let src;
    if (i.stream?.getAudioTracks().length) src = ac.createMediaStreamSource(new MediaStream(i.stream.getAudioTracks()));
    else if (i.mediaEl) src = ac.createMediaElementSource(i.mediaEl);
    else if (i.audioOut) src = i.audioOut;
    if (!src) return;
    const n = { src, delay: ac.createDelay(2), gain: ac.createGain(), an: ac.createAnalyser(), lvl: -90 };
    n.an.fftSize = 1024;
    let head = src;
    if (i.type === 'mic' && i.p.clean) {
      const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85;
      const co = ac.createDynamicsCompressor(); co.threshold.value = -24; co.ratio.value = 3;
      head = src.connect(hp).connect(co);
    }
    head.connect(n.delay).connect(n.an);
    n.delay.connect(n.gain).connect(this.bus);
    i.node = n; this.linkPair(); this.mix();
  }
  detach(i) { if (i.node) { i.node.src.disconnect(); i.node.delay.disconnect(); i.node.gain.disconnect(); i.node = null; } }
  /** These inputs plus everything visible inside them. */
  shown(ids) {
    const seen = new Set();
    const walk = (id, d) => { const i = this.get(id); if (!i || d > 3) return; seen.add(id); insideOf(i).forEach((s) => walk(s, d + 1)); };
    ids.forEach((id) => walk(id, 0));
    return seen;
  }
  get airing() { return this.shown([this.pgm, ...this.overlays.filter((o) => o.on).map((o) => o.id)]); }
  mix() {
    for (const i of this.inputs.values()) {
      if (!i.node) continue;
      // Sound on means heard, whether or not the picture is live.
      i.node.gain.gain.setTargetAtTime(i.audio.mute ? 0 : (i.audio.vol / 100) ** 2, this.ac.currentTime, 0.04);
      i.node.delay.delayTime.value = i.audio.delay / 1000;
    }
    const s = this.pair && this.get(this.pair.snd);
    if (s) this.pair.tap.gain.setTargetAtTime((s.audio.vol / 100) ** 2, this.ac.currentTime, 0.04);
  }
  level(an) {
    const b = this.lb ||= new Float32Array(1024);
    an.getFloatTimeDomainData(b);
    let s = 0; for (const v of b) s += v * v;
    return Math.max(-90, 10 * Math.log10(s / b.length + 1e-9));
  }

  // ---------- one input recorded with one chosen sound ----------
  /** pic: input id, or '' for the live output. snd: input id, or '*' for everything viewers hear. */
  startPair(pic, snd) {
    if (this.pair) return;
    const ac = this.ac, p = (this.pair = { pic, snd, tap: ac.createGain(), off: null, desc: null, from: null });
    const lim = ac.createDynamicsCompressor();
    Object.entries({ threshold: -3, knee: 2, ratio: 20, attack: 0.002, release: 0.15 }).forEach(([k, v]) => { lim[k].value = v; });
    p.dest = new MediaStreamAudioDestinationNode(ac, { channelCount: 2 });
    p.hush = ac.createConstantSource(); p.hush.offset.value = 0; p.hush.connect(lim); p.hush.start();
    p.tap.connect(lim).connect(p.dest);
    this.linkPair(); this.mix();
    p.enc = new AudioEncoder({
      error: (e) => this.fail('recording sound', e),
      output: (c, m) => {
        const d = m?.decoderConfig?.description, feeds = [...this.feeds.values()].filter((f) => f.spec.pair);
        if (d) { p.desc = bytes(d); feeds.forEach((f) => f.announce()); }
        const b = new Uint8Array(c.byteLength); c.copyTo(b);
        for (const f of feeds) studio.chunk(f.name, 2, Math.max(0, c.timestamp + p.off), true, b);
      },
    });
    p.enc.configure({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: this.set.audioK * 1000 });
    (async () => {
      const rd = new MediaStreamTrackProcessor({ track: p.dest.stream.getAudioTracks()[0] }).readable.getReader();
      for (;;) {
        const { value, done } = await rd.read();
        if (done) return;
        if (p.enc.state === 'configured') {
          const off = this.now() * 1000 - value.timestamp;
          if (p.off === null || Math.abs(off - p.off) > 90000) p.off = off;
          try { p.enc.encode(value); } catch (e) { this.fail('recording sound', e); }
        }
        value.close();
      }
    })();
  }
  /** Connects the chosen sound. Runs again when that input reconnects. */
  linkPair() {
    const p = this.pair; if (!p) return;
    const from = p.snd === '*' ? this.bus : this.get(p.snd)?.node?.delay;
    if (from === p.from) return;
    try { p.from?.disconnect(p.tap); } catch { /* that input was already disconnected */ }
    // Taken before the Sound on/off switch, so a sound can be recorded without viewers hearing it.
    p.from = from; from?.connect(p.tap);
  }
  stopPair() {
    const p = this.pair; if (!p) return;
    this.pair = null;
    try { p.from?.disconnect(p.tap); } catch { /* already gone */ }
    p.hush.stop(); p.dest.stream.getTracks().forEach((t) => t.stop());
    if (p.enc.state !== 'closed') p.enc.close();
  }
  /** Draws one input on its own, filling the frame. */
  drawPic(c, W, H, id) {
    vertical.x = +this.set.vertX;
    c.globalAlpha = 1; c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    drawInput(c, this.get(id), W, H, this.get, this.now());
  }

  // ---------- encoding ----------
  fail(where, e) { this.emit('failure', { where, msg: e.message || String(e) }); }
  get feedCount() { return this.feeds.size; }
  startAudio() {
    if (this.aenc) return;
    this.audioOff = null; this.audioDesc = null;
    this.aenc = new AudioEncoder({
      error: (e) => this.fail('audio', e),
      output: (c, m) => {
        const d = m?.decoderConfig?.description;
        if (d) { this.audioDesc = bytes(d); for (const f of this.feeds.values()) f.announce(); }
        const b = new Uint8Array(c.byteLength); c.copyTo(b);
        if (this.feeds.has('clip')) {
          this.clipSound.push([c.timestamp + this.audioOff, b]);
          while (this.clipSound[0][0] < c.timestamp + this.audioOff - 124e6) this.clipSound.shift();
        }
        if (this.shared) studio.chunk('*', 2, Math.max(0, c.timestamp + this.audioOff), true, b);
      },
    });
    this.aenc.configure({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: this.set.audioK * 1000 });
  }
  feedSpec(name) {
    const s = this.set, H = +s.res, fps = +s.fps;
    if (name === 'main') return { codec: s.codec, w: H * 16 / 9, h: H, fps, step: 1, cap: s.cap, keySec: 4 };
    if (name === 'pair') return { codec: s.codec, w: H * 16 / 9, h: H, fps, step: 1, cap: s.cap, keySec: 4, pair: true };
    const step = fps > 30 ? 2 : 1;
    if (name === 'pair-v') return { ...this.feedSpec('vertical'), pair: true };
    // Kept in memory only, so the last two minutes can be saved after something happens.
    if (name === 'clip') return { codec: 'h264', w: 1080, h: 1920, fps: fps / step, step, cap: 8, keySec: 1, local: true, keep: 122 };
    if (name === 'compat') return { codec: 'h264', w: 1920, h: 1080, fps: fps / step, step, cap: s.compatCap, keySec: 2 };
    if (name === 'vertical') return { codec: 'h264', w: 1080, h: 1920, fps: fps / step, step, cap: s.vertCap, keySec: 2 };
    return { codec: 'h264', w: 1920, h: 1080, fps: fps / step, step, cap: 12, keySec: 1, local: true };
  }
  async startFeed(name) {
    if (this.feeds.has(name)) return this.feeds.get(name);
    const f = new Feed(this, name, this.feedSpec(name));
    this.feeds.set(name, f);
    try { await f.open(); } catch (e) { this.feeds.delete(name); throw e; }
    if (name === 'clip') { this.clipSound = []; this.startAudio(); }
    if (!f.spec.local) { if (!f.spec.pair) this.startAudio(); f.announce(); }
    return f;
  }
  stopFeed(name) {
    const f = this.feeds.get(name);
    if (!f) return;
    this.feeds.delete(name); f.close();
    if (!f.spec.local) studio.call('feedStop', name);
    if (![...this.feeds.values()].some((x) => x.spec.pair)) this.stopPair();
    if (!this.shared && !this.feeds.has('clip') && this.aenc) { this.aenc.close(); this.aenc = null; }
  }
  encode(idx, fps) { for (const f of this.feeds.values()) if (idx % f.spec.step === 0) f.push(idx, Math.round(idx * 1e6 / fps)); }

  // ---------- clips ----------
  /** Saves the last seconds of the vertical picture with its sound. Returns the file name and its real length. */
  async saveClip(secs) {
    const f = this.feeds.get('clip'), end = f?.ring.at(-1)?.timestamp;
    let s = f ? f.ring.findLastIndex((c) => c.type === 'key' && c.timestamp <= end - secs * 1e6) : -1;
    if (s < 0) s = f ? f.ring.findIndex((c) => c.type === 'key') : -1;
    if (s < 0 || end - f.ring[s].timestamp < 1e6 || !this.audioDesc) throw new Error('Nothing to save yet. Give it a few seconds.');
    const base = f.ring[s].timestamp, d = f.decoderConfig.description, sp = f.spec;
    const all = [...f.ring.slice(s).map((c) => [1, c.timestamp, c.type === 'key', c]), ...this.clipSound.filter(([ts]) => ts >= base && ts <= end).map(([ts, b]) => [2, ts, true, b])].sort((a, b) => a[1] - b[1]);
    const id = await studio.call('clipStart', { secs, info: { codec: sp.codec, width: sp.w, height: sp.h, fps: sp.fps, videoDesc: bytes(d), audioDesc: this.audioDesc, sampleRate: 48000, channels: 2 } });
    // Handed over in small parts, so the live picture never waits for a long clip.
    for (let n = 0; n < all.length;) {
      const list = []; let len = 0;
      for (; n < all.length && len < 1e6; n++) { const [track, ts, key, x] = all[n]; list.push([track, ts - base, key, x.byteLength, x]); len += x.byteLength; }
      const data = new Uint8Array(len); let at = 0;
      for (const l of list) { const x = l.pop(); if (l[0] === 1) x.copyTo(data.subarray(at)); else data.set(x, at); at += l[3]; }
      await studio.call('clipData', { id, list, data });
    }
    return { file: await studio.call('clipEnd', id), secs: Math.round((end - base) / 1e6) };
  }

  // ---------- instant replay ----------
  async playReplay(input, secs, speed) {
    const f = this.feeds.get('replay');
    if (!f || !f.ring.length) throw new Error('Nothing to replay yet. Give it a few seconds.');
    const end = f.ring.at(-1).timestamp;
    let s = f.ring.findLastIndex((c) => c.type === 'key' && c.timestamp <= end - secs * 1e6);
    if (s < 0) s = f.ring.findIndex((c) => c.type === 'key');
    const clip = f.ring.slice(s), first = clip[0].timestamp;
    this.stopReplay(input);
    const run = (input.run = { q: [], live: true });
    const dec = (run.dec = new VideoDecoder({ output: (v) => (run.live ? run.q.push(v) : v.close()), error: (e) => this.fail('replay', e) }));
    dec.configure({ ...f.decoderConfig, hardwareAcceleration: 'prefer-hardware' });
    const back = this.pgm;
    this.take(input.id);
    let n = 0, t0 = null;
    const step = () => {
      if (!run.live) return;
      while (n < clip.length && dec.decodeQueueSize + run.q.length < 8) dec.decode(clip[n++]);
      if (n === clip.length && !run.fl) { run.fl = true; dec.flush().then(() => { run.end = true; }).catch(() => {}); }
      if (run.q.length && t0 === null) t0 = performance.now();
      const at = first + (performance.now() - t0) * 1000 * speed;
      while (run.q.length && run.q[0].timestamp <= at) { input.el?.close(); input.el = run.q.shift(); }
      if (run.end && !run.q.length) {
        if (this.pgm === input.id && back && back !== input.id) { this.pvw = back; this.auto(); }
        setTimeout(() => { if (input.run === run) this.stopReplay(input); }, +this.set.transMs + 200);
        return;
      }
      setTimeout(step, 5);
    };
    step();
  }
  stopReplay(input) {
    const r = input.run; if (!r) return;
    r.live = false; input.run = null;
    if (r.dec.state !== 'closed') r.dec.close();
    r.q.forEach((v) => v.close()); input.el?.close(); input.el = null;
  }

  // ---------- auto director: follow whoever is speaking ----------
  direct(o) {
    if (!o.on || this.trans || this.ftbTarget) return;
    const now = performance.now();
    let best = null, cur = -90;
    for (const i of this.inputs.values()) {
      if (!i.auto.on) continue;
      const n = (this.get(i.auto.mic) || i).node;
      if (!n) continue;
      if (i.id === this.pgm) cur = n.lvl;
      if (n.lvl > o.gate && (!best || n.lvl > best.lvl)) best = { id: i.id, lvl: n.lvl };
    }
    const want = best && best.id !== this.pgm && best.lvl > cur + 5 ? best.id : null;
    if (want !== this.dirWant) { this.dirWant = want; this.dirSince = now; }
    if (want && now - this.dirSince > 500 && now - (this.dirLast || 0) > o.hold * 1000) { this.dirLast = now; this.pvw = want; this.auto(); }
  }
}

const bytes = (d) => (d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength)).slice();

/** Builds the AV1 configuration record from the first key frame. */
export function av1Config(data) {
  let p = 0;
  while (p < data.length) {
    const start = p, type = (data[p] >> 3) & 15, ext = data[p] & 4, sized = data[p] & 2;
    p += ext ? 2 : 1;
    let len = 0;
    if (sized) { let sh = 0, b; do { b = data[p++]; len += (b & 127) * 2 ** sh; sh += 7; } while (b & 128); } else len = data.length - p;
    if (type === 1) {
      let bit = p * 8;
      const rd = (n) => { let v = 0; while (n--) { v = v * 2 + ((data[bit >> 3] >> (7 - (bit & 7))) & 1); bit++; } return v; };
      const profile = rd(3); rd(1);
      let level = 13, tier = 0;
      if (rd(1)) level = rd(5);
      else if (!rd(1)) { rd(1); rd(5); rd(12); level = rd(5); if (level > 7) tier = rd(1); }
      const obu = data.slice(start, p + len);
      const out = new Uint8Array(4 + obu.length);
      out.set([0x81, (profile << 5) | level, (tier << 7) | 0x0c, 0]); out.set(obu, 4);
      return out;
    }
    p += len;
  }
  return null;
}

/** One encoded version of the programme. Any number of destinations share it. */
class Feed {
  constructor(eng, name, spec) {
    Object.assign(this, { eng, name, spec, full: 0, ring: [], sentBits: 0, factor: 1, wantKey: true, lastKey: -1e9, skipped: 0, qNow: 0, rate: 0, win: [] });
    this.c = CODECS[spec.codec];
    if (name !== 'main' && !(name === 'pair' && !eng.pair.pic)) { this.cv = new OffscreenCanvas(spec.w, spec.h); this.cx = this.cv.getContext('2d', { alpha: false }); }
  }
  async open() {
    const s = this.spec;
    // The GPU reports a 30 fps limit at 4K; in constant-quality mode it accepts faster input.
    const base = { codec: this.c.str, width: s.w, height: s.h, framerate: s.h > 1080 && s.w > 1920 ? 30 : s.fps, latencyMode: 'realtime' };
    const tries = [
      { ...base, bitrateMode: 'quantizer', hardwareAcceleration: 'prefer-hardware' },
      { ...base, bitrateMode: 'variable', bitrate: s.cap * 1e6, hardwareAcceleration: 'prefer-hardware' },
      { ...base, bitrateMode: 'variable', bitrate: s.cap * 1e6 },
    ];
    let cfg;
    for (const t of tries) if ((await VideoEncoder.isConfigSupported(t).catch(() => ({}))).supported) { cfg = t; break; }
    if (!cfg) throw new Error(`This PC cannot encode ${this.c.label} at ${s.w}x${s.h}. Choose another codec or a lower resolution.`);
    this.mode = cfg.bitrateMode; this.hw = cfg.hardwareAcceleration === 'prefer-hardware';
    this.enc = new VideoEncoder({ output: (c, m) => this.out(c, m), error: (e) => { this.eng.fail(this.name, e); } });
    this.enc.configure(cfg);
  }
  get capBps() { return (this.name === 'main' ? this.eng.set.cap : this.name === 'compat' ? this.eng.set.compatCap : this.name === 'vertical' ? this.eng.set.vertCap : this.spec.cap) * 1e6 * this.factor; }
  push(idx, ts) {
    if (this.enc?.state !== 'configured') return;
    if (this.enc.encodeQueueSize > 6) { this.skipped++; return; }
    const s = this.spec;
    if (this.mode === 'quantizer' && this.full > this.capBps * 0.9) {
      // Compression is already at its limit: skip a picture rather than exceed the data limit.
      this.full -= this.capBps / s.fps; this.saved = (this.saved || 0) + 1;
      return;
    }
    let src = this.eng.canvas;
    if (this.cv) {
      this.cx.imageSmoothingQuality = 'high';
      if (s.pair && this.eng.pair?.pic) this.eng.drawPic(this.cx, s.w, s.h, this.eng.pair.pic);
      else if (s.h > s.w) this.eng.render(this.eng.at, this.cx, s.w, s.h, false);
      else this.cx.drawImage(src, 0, 0, s.w, s.h);
      src = this.cv;
    }
    const f = new VideoFrame(src, { timestamp: ts, duration: Math.round(1e6 / s.fps) });
    const key = this.wantKey || ts - this.lastKey >= s.keySec * 1e6;
    if (key) { this.lastKey = ts; this.wantKey = false; }
    const o = { keyFrame: key };
    if (this.mode === 'quantizer') {
      // Constant quality, with a virtual buffer that raises compression only near the cap.
      const q = this.c.q[this.eng.set.quality], over = Math.max(0, this.full / this.capBps - 0.2);
      this.full = Math.max(0, this.full - this.capBps / s.fps);
      this.qNow = Math.round(Math.min(this.c.max, q + (this.c.max - q) * over * 1.6));
      o[this.c.key] = { quantizer: this.qNow };
    }
    try { this.enc.encode(f, o); } catch (e) { this.eng.fail(this.name, e); }
    f.close();
  }
  out(c, m) {
    const bits = c.byteLength * 8;
    this.full = Math.min(this.full + bits, this.capBps * 4);
    this.sentBits += bits;
    const t = performance.now();
    this.win.push([t, bits]);
    while (this.win.length && t - this.win[0][0] > 4000) this.win.shift();
    this.rate = this.win.reduce((a, b) => a + b[1], 0) / 4;
    if (this.spec.local) {
      if (m?.decoderConfig) this.decoderConfig = m.decoderConfig;
      this.ring.push(c);
      while (this.ring.length && c.timestamp - this.ring[0].timestamp > (this.spec.keep || 40) * 1e6) this.ring.shift();
      return;
    }
    const b = new Uint8Array(c.byteLength); c.copyTo(b);
    if (!this.desc) {
      const d = m?.decoderConfig?.description;
      this.desc = d ? bytes(d) : this.spec.codec === 'av1' ? av1Config(b) : null;
      this.announce();
    }
    studio.chunk(this.name, 1, c.timestamp, c.type === 'key', b, this.capBps);
  }
  announce() {
    const sound = this.spec.pair ? this.eng.pair?.desc : this.eng.audioDesc;
    if (this.sent || !this.desc || !sound || this.spec.local) return;
    this.sent = true;
    const s = this.spec;
    studio.header(this.name, { codec: s.codec, width: s.w, height: s.h, fps: s.fps, videoDesc: this.desc, audioDesc: sound, sampleRate: 48000, channels: 2 });
  }
  close() { if (this.enc && this.enc.state !== 'closed') this.enc.close(); this.ring = []; }
}
