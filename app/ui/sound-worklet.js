// Sound processing that runs on the audio thread, so a busy screen never disturbs it.
const dB = (x) => 20 * Math.log10(x + 1e-9), lin = (d) => 10 ** (d / 20), pole = (ms) => Math.exp(-1 / (sampleRate * ms / 1000));

/** Noise gate, de-esser, compressor and automatic level, in that order. Everything that is off passes sound through untouched. */
class Dyn extends AudioWorkletProcessor {
  constructor() {
    super();
    this.p = {}; this.run = true; this.n = 0;
    Object.assign(this, { env: 0, open: 1, hold: 0, hi: 0, all: 0, ess: 1, ms: 0, gr: 0, g: 1, slow: 0, auto: 0 });
    this.z = [[0, 0, 0, 0], [0, 0, 0, 0]];
    // High-pass at 5.5 kHz: the part of a voice where S sounds live.
    const w = 2 * Math.PI * 5500 / sampleRate, c = Math.cos(w), a = Math.sin(w) / Math.SQRT2, k = 1 + a;
    this.b = [(1 + c) / 2 / k, -(1 + c) / k, (1 + c) / 2 / k, -2 * c / k, (1 - a) / k];
    const G = Math.tan(Math.PI * 4000 / sampleRate); this.G = G / (1 + G); this.q = [[0, 0, 0], [0, 0, 0]];
    this.port.onmessage = ({ data: d }) => { if (d === 'stop') this.run = false; else this.p = d; };
  }
  high(ch, x) { const z = this.z[ch], b = this.b, y = b[0] * x + b[1] * z[0] + b[2] * z[1] - b[3] * z[2] - b[4] * z[3]; z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y; return y; }
  one(q, n, x) { const v = (x - q[n]) * this.G, y = v + q[n]; q[n] = y + v; return y; }
  /** Splits at 4 kHz, turns the upper half down and joins them again. The halves stay in step, so nothing hollow is heard. */
  soften(ch, x, g) { const q = this.q[ch], lo = this.one(q, 0, x), hi = x - lo; return this.one(q, 1, lo) - g * (hi - this.one(q, 2, hi)); }
  process([input], [out]) {
    if (!this.run) return false;
    const p = this.p, L = input[0], R = input[1] || L, l = out[0], r = out[1] || out[0];
    if (!L) return true; // outputs start silent
    if (!p.gate && !p.ess && !p.comp && !p.level) {
      l.set(L); if (r !== l) r.set(R); Object.assign(this, { open: 1, ess: 1, gr: 0, g: 1, auto: 0 });
    } else {
      const C = Dyn.c, at = pole(p.attack || 5), rel = pole(p.release || 120), floor = lin(-(p.gateBy || 40)), up = lin(p.gateAt), down = lin(p.gateAt - 4), k = 1 - 0.75 * p.ess / 100, least = lin(-14 * p.ess / 100);
      for (let i = 0; i < L.length; i++) {
        let a = L[i], b = R[i], pk = Math.max(Math.abs(a), Math.abs(b));
        if (p.gate) {
          this.env = Math.max(pk, this.env * C.env);
          if (this.env > up) this.hold = sampleRate * 0.2; else if (this.env > down && this.hold > 0) this.hold = Math.max(this.hold, 1); else this.hold--;
          const t = this.hold > 0 ? 1 : floor; this.open = t + (this.open - t) * (t > this.open ? C.fast : C.close);
          a *= this.open; b *= this.open; pk *= this.open;
        } else this.open = 1;
        if (p.ess) {
          const ha = this.high(0, a), hb = this.high(1, b);
          this.hi = Math.max(Math.abs(ha), Math.abs(hb), this.hi * C.ess); this.all = Math.max(pk, this.all * C.ess);
          const t = this.hi > k * this.all && this.all > 0.003 ? Math.max(least, k * this.all / this.hi) : 1; this.ess = t + (this.ess - t) * (t < this.ess ? C.fast : C.back);
          a = this.soften(0, a, this.ess); b = this.soften(1, b, this.ess);
        } else this.ess = 1;
        if (p.comp || p.level) {
          const sq = Math.max(a * a, b * b);
          this.ms = sq + (this.ms - sq) * C.rms; this.slow = sq + (this.slow - sq) * C.slow;
          if ((i & 3) === 0) {
            let d = 0;
            if (p.comp) {
              const over = 10 * Math.log10(this.ms + 1e-12) - p.at, s = 1 - 1 / p.ratio;
              const t = over <= -3 ? 0 : over >= 3 ? over * s : (over + 3) ** 2 / 12 * s; // eases in around the threshold
              const q = t > this.gr ? at : rel; this.gr = t + (this.gr - t) * q ** 4;
              d = p.makeup - this.gr;
            } else this.gr = 0;
            if (p.level) {
              // Moves slowly towards an even level, and waits while nobody speaks.
              const now = 10 * Math.log10(this.slow + 1e-12);
              if (now > -48) { const t = Math.max(-12, Math.min(12, -20 - now - d)), step = 4 / sampleRate; this.auto += Math.max(-8 * step, Math.min(4 * step, t - this.auto)); }
              d += this.auto;
            } else this.auto = 0;
            this.to = lin(d);
          }
          this.g += (this.to - this.g) * 0.05; a *= this.g; b *= this.g;
        } else { this.g = 1; this.gr = this.auto = 0; }
        l[i] = a; if (r !== l) r[i] = b;
      }
    }
    if (++this.n % 16 === 0) this.port.postMessage([dB(this.open), this.gr, dB(this.ess), this.auto]);
    return true;
  }
}
Dyn.c = { env: pole(40), fast: pole(1.5), close: pole(60), ess: pole(12), back: pole(30), rms: pole(6), slow: pole(600) };
registerProcessor('dyn', Dyn);

/** Loudness as streaming platforms measure it (LUFS, over the last 3 seconds). For 48 kHz, which this app always uses. */
class Loud extends AudioWorkletProcessor {
  constructor() {
    super(); this.s = [0, 1].map(() => [0, 0, 0, 0, 0, 0, 0, 0]); this.sum = 0; this.n = 0; this.blocks = [];
  }
  process([input]) {
    for (let c = 0; c < Math.min(2, input.length); c++) {
      const x = input[c], z = this.s[c];
      for (let i = 0; i < x.length; i++) {
        const v = x[i], y = 1.53512485958697 * v - 2.69169618940638 * z[0] + 1.19839281085285 * z[1] + 1.69065929318241 * z[2] - 0.73248077421585 * z[3];
        z[1] = z[0]; z[0] = v; z[3] = z[2]; z[2] = y;
        const w = y - 2 * z[4] + z[5] + 1.99004745483398 * z[6] - 0.99007225036621 * z[7];
        z[5] = z[4]; z[4] = y; z[7] = z[6]; z[6] = w; this.sum += w * w;
      }
    }
    this.n += 128;
    if (this.n >= 4800) {
      this.blocks.push(this.sum / this.n); if (this.blocks.length > 30) this.blocks.shift(); this.sum = this.n = 0;
      this.port.postMessage(-0.691 + 10 * Math.log10(this.blocks.reduce((a, b) => a + b, 0) / this.blocks.length + 1e-10));
    }
    return true;
  }
}
registerProcessor('loud', Loud);

/** Passes sound on at 16 kHz, a tenth of a second at a time, for speech recognition. */
class Ear extends AudioWorkletProcessor {
  constructor() { super(); this.run = true; this.at = 0; this.n = 0; this.buf = new Float32Array(1600); this.port.onmessage = () => { this.run = false; }; }
  process([input]) {
    const x = input[0];
    for (; this.at < 128; this.at += 3) { this.buf[this.n++] = x ? x[this.at] : 0; if (this.n === 1600) { this.port.postMessage(this.buf); this.n = 0; } }
    this.at -= 128; return this.run;
  }
}
registerProcessor('ear', Ear);