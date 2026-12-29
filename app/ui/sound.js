// What the audio mixer can do to the sound of one input.
export const BANDS = [['Bass', 'lowshelf', 40, 300], ['Low middle', 'peaking', 150, 1200], ['Presence', 'peaking', 800, 6000], ['Treble', 'highshelf', 3000, 14000]];
export const FX = { on: false, gain: 0, cut: 0, gate: false, gateAt: -48, gateBy: 40, ess: 0, eq: [{ f: 110, g: 0 }, { f: 350, g: 0 }, { f: 3000, g: 0 }, { f: 8000, g: 0 }],
  comp: false, at: -24, ratio: 3, attack: 8, release: 140, makeup: 0, level: false, mode: 'stereo', pan: 0, duck: '', duckBy: 14 };
const eq = (...g) => FX.eq.map((b, n) => ({ ...b, g: g[n] }));
export const PRESETS = {
  voice: { label: 'Clear voice', cut: 85, eq: eq(-2, -2, 3, 1.5), comp: true, at: -24, ratio: 3, makeup: 4, ess: 30 },
  deep: { label: 'Deep voice, less boomy', cut: 95, eq: eq(-4, -3.5, 3.5, 2), comp: true, at: -24, ratio: 3, makeup: 4, ess: 25 },
  high: { label: 'High voice, warmer', cut: 110, eq: eq(2, 1.5, 1.5, -1), comp: true, at: -24, ratio: 3, makeup: 4, ess: 45 },
  radio: { label: 'Podcast / radio', cut: 75, eq: eq(3, -3, 3, 2), comp: true, at: -28, ratio: 4.5, makeup: 7, ess: 40, level: true },
  sermon: { label: 'Preacher / speaker (loud and quiet)', cut: 90, eq: eq(-1, -2, 3, 1), comp: true, at: -26, ratio: 4, makeup: 5, ess: 25, level: true },
  noisy: { label: 'Noisy room', cut: 120, gate: true, gateAt: -42, gateBy: 30, eq: eq(-4, -2, 3, -1), comp: true, at: -22, ratio: 2.5, makeup: 3, ess: 20 },
  laptop: { label: 'Laptop or phone microphone', cut: 130, gate: true, gateAt: -50, gateBy: 20, eq: eq(3, -4, 2.5, -2), comp: true, at: -26, ratio: 3.5, makeup: 6, ess: 35, level: true },
  singing: { label: 'Singing', cut: 80, eq: eq(0, -2, 2, 2.5), comp: true, at: -20, ratio: 2.5, attack: 15, release: 180, makeup: 3, ess: 25 },
  music: { label: 'Music or video', eq: eq(1.5, 0, 0, 1.5), comp: true, at: -16, ratio: 1.8, attack: 25, release: 250, makeup: 1.5 },
};
export const makeFx = (s = {}) => ({ ...FX, ...s, eq: FX.eq.map((b, n) => ({ ...b, ...(s.eq?.[n] || {}) })) });
/** Loads a preset, but keeps what depends on the room and the cable: input level, channels, side and ducking. */
export function usePreset(fx, name) {
  const { label, ...p } = PRESETS[name] || {}, { gain, mode, pan, duck, duckBy } = fx;
  Object.assign(fx, makeFx(p), { gain, mode, pan, duck, duckBy, on: true });
}

export const loadSound = (ac) => ac.audioWorklet.addModule('sound-worklet.js');

/** The processing for one input: level, low cut, equaliser, gate, de-esser, compressor, channels and side. */
export class Chain {
  constructor(ac) {
    const biq = (type, frequency, Q = 0.9) => new BiquadFilterNode(ac, { type, frequency, Q });
    this.ac = ac; this.red = [0, 0, 0, 0];
    this.in = new GainNode(ac, { channelCount: 2, channelCountMode: 'explicit' }); // one-channel microphones are heard on both sides
    this.cut = [biq('peaking', 80), biq('peaking', 80)];
    this.eq = BANDS.map(([, type], n) => biq(type, FX.eq[n].f));
    try {
      this.dyn = new AudioWorkletNode(ac, 'dyn', { channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2] });
      this.dyn.port.onmessage = (e) => { this.red = e.data; };
    } catch { this.dyn = null; }
    const split = ac.createChannelSplitter(2), join = ac.createChannelMerger(2);
    this.route = [[0, 0], [0, 1], [1, 0], [1, 1]].map(([a, b]) => { const g = ac.createGain(); split.connect(g, a); g.connect(join, 0, b); return g; });
    this.out = ac.createStereoPanner();
    [this.in, ...this.cut, ...this.eq, this.dyn, split].filter(Boolean).reduce((a, b) => a.connect(b));
    join.connect(this.out);
  }
  set(fx) {
    const t = this.ac.currentTime, go = (p, v) => p.setTargetAtTime(v, t, 0.015);
    go(this.in.gain, 10 ** (fx.gain / 20));
    this.cut.forEach((b, n) => { b.type = fx.cut ? 'highpass' : 'peaking'; b.Q.value = fx.cut ? [-5.3, 2.3][n] : 1; if (fx.cut) go(b.frequency, fx.cut); }); // two together fall off evenly and steeply
    this.eq.forEach((b, n) => { go(b.frequency, fx.eq[n].f); go(b.gain, fx.eq[n].g); });
    this.dyn?.port.postMessage({ gate: fx.gate, gateAt: fx.gateAt, gateBy: fx.gateBy, ess: fx.ess, comp: fx.comp, at: fx.at, ratio: fx.ratio, attack: fx.attack, release: fx.release, makeup: fx.makeup, level: fx.level });
    const m = { stereo: [1, 0, 0, 1], mono: [0.5, 0.5, 0.5, 0.5], left: [1, 1, 0, 0], right: [0, 0, 1, 1], swap: [0, 1, 1, 0] }[fx.mode] || [1, 0, 0, 1];
    this.route.forEach((g, n) => go(g.gain, m[n]));
    go(this.out.pan, fx.pan / 100);
  }
  /** How much the equaliser and low cut change each frequency, in dB. */
  curve(freqs) {
    const sum = new Float32Array(freqs.length), mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length);
    for (const b of [...this.cut, ...this.eq]) { b.getFrequencyResponse(freqs, mag, ph); for (let i = 0; i < sum.length; i++) sum[i] += 20 * Math.log10(mag[i] + 1e-6); }
    return sum;
  }
  stop() { this.dyn?.port.postMessage('stop'); this.in.disconnect(); this.out.disconnect(); }
}
