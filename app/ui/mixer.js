// The audio mixer window: a channel for every input with sound, and tools to make each one sound better.
// It floats over the app instead of blocking it, so the show can be switched while it is open.
import { BANDS, FX, PRESETS, usePreset } from './sound.js';

const F = Float32Array.from({ length: 160 }, (_, n) => 25 * 720 ** (n / 159)); // 25 Hz to 18 kHz
const xOf = (f, W) => Math.log(f / 25) / Math.log(720) * W;
const show = (d) => (d <= -89 ? '-∞' : d.toFixed(0));

export class MixerWindow {
  /** ui: the small helpers of the app, and what happens when something changes. */
  constructor(eng, ui) {
    Object.assign(this, { eng, ui, sel: null, bars: new Map() });
    const { h } = ui, box = (this.box = document.getElementById('mixer'));
    this.chans = h('div', { class: 'mxChans' }); this.tools = h('div', { class: 'mxTools' });
    const head = h('div', { class: 'mxHead' }, h('h2', {}, 'Audio mixer'), h('span', {}, 'Drag here to move'), h('button', { title: 'Close the mixer', 'aria-label': 'Close the mixer', onclick: () => this.close() }, '×'));
    head.onpointerdown = (e) => {
      if (e.target.closest('button')) return;
      const r = box.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top; head.setPointerCapture(e.pointerId);
      head.onpointermove = (m) => { box.style.left = Math.max(80 - r.width, Math.min(innerWidth - 80, m.clientX - dx)) + 'px'; box.style.top = Math.max(0, Math.min(innerHeight - 40, m.clientY - dy)) + 'px'; box.style.margin = '0'; };
      head.onpointerup = head.onpointercancel = () => { head.onpointermove = null; };
    };
    box.append(head, h('div', { class: 'mxBody' }, this.chans, this.tools));
    // Keys pressed in here stay in here: Space on a button must never cut the show.
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); e.stopPropagation(); });
  }
  get list() { return [...this.eng.inputs.values()].filter((i) => i.node); }
  open(id) { if (id) this.sel = id; if (!this.box.open) { this.box.show(); this.loop(); } this.refresh(); }
  close() { this.eng.solo(null); this.box.close(); }
  toggle() { if (this.box.open) this.close(); else this.open(); }
  refresh() {
    if (!this.box.open) return;
    // Never redraw under a slider that is being dragged.
    clearTimeout(this.later); if (this.box.querySelector('input[type=range]:active')) { this.later = setTimeout(() => this.refresh(), 200); return; }
    const l = this.list; if (!l.some((i) => i.id === this.sel)) this.sel = l[0]?.id || null;
    this.paintChans(l); this.paintTools();
  }
  /** Redraws a part and puts the keyboard back where it was. */
  redraw(box, kids) {
    const all = () => [...box.querySelectorAll('button,input,select')], n = all().indexOf(document.activeElement);
    box.replaceChildren(...kids); if (n >= 0) all()[n]?.focus({ preventScroll: true });
  }
  paintChans(l = this.list) {
    const { h } = this.ui, { eng } = this, at = this.chans.scrollLeft; this.bars.clear();
    const chan = (id, name, vol, set, ...keys) => {
      const bar = h('i'), peak = h('b'), num = h('span', { class: 'num' }, ''), pct = h('span', { class: 'num' }, Math.round(vol) + '%');
      this.bars.set(id, { bar, peak, num, top: -90, at: 0 });
      return h('div', { class: 'mxChan' + (id === this.sel ? ' cur' : '') + (id === '*' ? ' main' : ''), onclick: (e) => { if (id !== '*' && this.sel !== id && !e.target.closest('button,input')) { this.sel = id; this.refresh(); } } },
        id === '*' ? h('div', { class: 'nm' }, name) : h('button', { class: 'nm', title: 'Show the tools for ' + name, onclick: () => { this.sel = id; this.refresh(); } }, name), num,
        h('div', { class: 'mxFade' }, h('div', { class: 'mxLv' }, bar, peak), h('input', { type: 'range', min: 0, max: 150, value: vol, 'aria-label': name + ' volume', title: 'Double-click for 100%', oninput() { pct.textContent = this.value + '%'; set(+this.value); }, ondblclick() { this.value = 100; this.oninput(); }, onchange: () => this.ui.changed() })), pct, ...keys);
    };
    this.redraw(this.chans, [...l.map((i) => chan(i.id, i.name, i.audio.vol, (v) => { i.audio.vol = v; eng.mix(); this.ui.save(); },
      h('button', { class: i.audio.mute ? 'on' : 'primary', onclick: () => this.ui.setSound(i, i.audio.mute) }, i.audio.mute ? 'Sound off' : 'Sound on'),
      h('button', { class: eng.soloId === i.id ? 'solo' : '', 'aria-pressed': String(eng.soloId === i.id), title: 'Only you hear just this input. Viewers notice nothing.', onclick: () => { eng.solo(eng.soloId === i.id ? null : i.id); if (eng.soloId && !this.ui.hearing()) this.ui.toast('Tick "Hear it on this PC" under Sound to listen. Use headphones if a microphone is on.'); this.paintChans(); } }, 'Only me'),
      h('span', { class: 'fxOn' }, i.audio.fx.on ? 'Tools on' : ''))),
    chan('*', 'Viewers hear', +eng.set.master, (v) => { eng.set.master = v; eng.mix(); this.ui.save(); }, this.loud = h('div', { class: 'mxLoud' }))]);
    this.chans.scrollLeft = at;
  }
  paintTools() {
    const { h, field, range, check, pick, help } = this.ui, i = this.eng.get(this.sel), y = this.tools.scrollTop;
    this.graph = this.gr = null;
    if (!i?.node) { this.tools.replaceChildren(h('p', { class: 'empty' }, 'Add a microphone, video or stream with sound, and its tools appear here.')); return; }
    const fx = i.audio.fx;
    // Moving any tool switches the tools on, so a change is always heard.
    const live = (redraw) => { const was = fx.on; fx.on = true; this.eng.tune(i); this.ui.save(); if (redraw) this.paintTools(); else if (!was) lit(); if (redraw || !was) this.paintChans(); };
    const lit = () => { sw.textContent = fx.on ? 'Tools on' : 'Tools off'; sw.className = fx.on ? 'primary' : ''; sw.setAttribute('aria-pressed', String(fx.on)); };
    const sw = h('button', { title: 'Turn off for a moment to compare with the original sound', onclick: () => { fx.on = !fx.on; this.eng.tune(i); this.ui.save(); lit(); this.paintChans(); } }); lit();
    const set = (k, redraw) => (v) => { fx[k] = v; live(redraw); };
    const sec = (title, ...kids) => h('section', {}, h('h3', {}, title), ...kids);
    this.graph = h('canvas', { width: 640, height: 220, title: 'The line is what the equaliser does. The shape behind it is the sound right now.' });
    const meter = (t) => { const b = h('i'); return [h('div', { class: 'mxGr' }, h('span', {}, t), h('div', {}, b)), b]; }, [m1, b1] = meter('Gate'), [m2, b2] = meter('Compressor'), [m3, b3] = meter('S sounds');
    this.gr = [b1, b2, b3];
    const others = Object.fromEntries(this.list.filter((x) => x.id !== i.id).map((x) => [x.id, x.name]));
    this.redraw(this.tools, [
      h('div', { class: 'mxTop' }, h('b', {}, i.name), sw,
        pick({ '': 'Choose a ready-made sound', ...Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, p.label])) }, '', (k) => { if (!k) return; usePreset(fx, k); live(true); this.ui.toast(`"${PRESETS[k].label}" is on for ${i.name}. Press Set level for me while someone speaks.`); }),
        this.auto = h('button', { title: 'Listens for 5 seconds and sets a good level', onclick: () => this.setLevel(i) }, 'Set level for me'),
        h('button', { onclick: () => { Object.assign(fx, structuredClone(FX)); this.eng.tune(i); this.ui.save(); this.paintTools(); this.paintChans(); } }, 'Reset')),
      h('div', { class: 'mxGrid' },
        sec('Level', field('Input level', range(fx.gain, -20, 30, 0.5, ' dB', set('gain'))), check('Keep the level even by itself', fx.level, set('level')), help('Raises quiet speakers and lowers loud ones, slowly.')),
        sec('Clean up', i.type === 'mic' ? check('Remove steady noise (fans, hum)', i.p.clean, async (v) => { i.p.clean = v; await this.ui.connect(i); this.ui.save(); }) : null,
          field('Cut rumble below', range(fx.cut, 0, 250, 5, ' Hz', set('cut'))), field('Soften S sounds', range(fx.ess, 0, 100, 5, '%', set('ess'))),
          check('Noise gate: silence when nobody speaks', fx.gate, set('gate', true)),
          ...(fx.gate ? [field('Opens above', range(fx.gateAt, -70, -15, 1, ' dB', set('gateAt'))), field('Quieter by', range(fx.gateBy, 5, 60, 1, ' dB', set('gateBy')))] : [])),
        sec('Equaliser', this.graph, ...BANDS.map(([t, , lo, hi], n) => h('div', { class: 'mxBand' }, h('span', {}, t), range(fx.eq[n].g, -15, 15, 0.5, ' dB', (v) => { fx.eq[n].g = v; live(); }), range(fx.eq[n].f, lo, hi, 10, ' Hz', (v) => { fx.eq[n].f = v; live(); })))),
        sec('Compressor', check('Even out loud and quiet words', fx.comp, set('comp', true)),
          ...(fx.comp ? [field('Works above', range(fx.at, -50, 0, 1, ' dB', set('at'))), field('Strength', range(fx.ratio, 1, 12, 0.1, ' : 1', set('ratio'))), field('Reacts in', range(fx.attack, 1, 80, 1, ' ms', set('attack'))), field('Lets go in', range(fx.release, 30, 800, 10, ' ms', set('release'))), field('Make louder', range(fx.makeup, 0, 20, 0.5, ' dB', set('makeup')))] : [help('Makes a voice fuller and easier to follow on phones and TVs.')]),
          m1, m2, m3),
        sec('Placement', field('Channels', pick({ stereo: 'Left and right', mono: 'Mix both to the middle', left: 'Left only, on both sides', right: 'Right only, on both sides', swap: 'Swap left and right' }, fx.mode, set('mode'))),
          field('Side', range(fx.pan, -100, 100, 5, '', set('pan'))), field('Delay', range(i.audio.delay, 0, 1000, 5, ' ms', (v) => { i.audio.delay = v; this.eng.mix(); this.ui.save(); })), help('Use delay when the sound arrives before the picture.')),
        sec('Make room for speech', field('Lower this when', pick({ '': 'Never', '*': 'Any microphone is speaking', ...others }, fx.duck in { '*': 1, ...others } ? fx.duck : '', (v) => { fx.duck = v; this.ui.save(); this.paintTools(); })),
          fx.duck ? field('Lower it by', range(fx.duckBy, 3, 40, 1, ' dB', (v) => { fx.duckBy = v; this.ui.save(); })) : null, help('For background music: it drops while someone talks and comes back afterwards.')))]);
    this.tools.scrollTop = y;
  }
  /** Listens to the raw sound for five seconds, then sets the input level so speech sits where it should. */
  async setLevel(i) {
    const n = i.node, b = this.auto, tap = this.eng.ac.createAnalyser(); tap.fftSize = 2048; n.src.connect(tap);
    b.disabled = true; const l = [];
    for (let k = 50; k > 0; k--) { if (k % 10 === 0) b.textContent = `Speak normally: ${k / 10}`; l.push(this.eng.level(tap)); await new Promise((r) => setTimeout(r, 100)); }
    try { n.src.disconnect(tap); } catch { /* reconnected meanwhile */ }
    b.disabled = false; b.textContent = 'Set level for me';
    if (i.node !== n) return;
    // Only the louder half counts, so pauses between words do not matter.
    const top = l.sort((x, y) => y - x).slice(0, 25), mean = 10 * Math.log10(top.reduce((s, d) => s + 10 ** (d / 10), 0) / top.length);
    if (mean < -62) return this.ui.toast(`Nothing was heard from ${i.name}. Speak while it listens, and check that the microphone is not muted.`);
    const fx = i.audio.fx; fx.gain = Math.max(-20, Math.min(30, Math.round((-22 - mean) * 2) / 2)); fx.on = true;
    this.eng.tune(i); this.ui.save(); this.paintTools(); this.paintChans(); this.ui.toast(`Level set for ${i.name}: ${fx.gain > 0 ? '+' : ''}${fx.gain} dB.`);
  }
  loop() {
    if (!this.box.open) return;
    requestAnimationFrame(() => this.loop());
    const { eng } = this, now = performance.now();
    for (const [id, b] of this.bars) {
      const n = id === '*' ? { an: eng.meter } : eng.get(id)?.node; if (!n) continue;
      const pk = eng.peak(n.an); if (pk > b.top || now - b.at > 1500) { b.top = Math.max(pk, now - b.at > 1500 ? pk : b.top); b.at = now; }
      b.lv = Math.max(pk, (b.lv ?? -90) - 1.2);
      b.bar.style.clipPath = `inset(${100 - Math.max(0, Math.min(100, (b.lv + 60) / 0.6))}% 0 0 0)`; b.peak.style.bottom = Math.max(0, Math.min(99, (b.top + 60) / 0.6)) + '%';
      const t = b.top > -1 && id !== '*' ? 'Too loud' : show(b.top) + ' dB'; if (b.num.textContent !== t) { b.num.textContent = t; b.num.classList.toggle('hot', t === 'Too loud'); }
    }
    if (this.loud) {
      const v = eng.loud, t = v > -60 ? v.toFixed(0) + ' LUFS' : 'Silent', s = v <= -60 ? '' : v > -12 ? 'Too loud' : v < -22 ? 'Quiet for a stream' : 'Good for streaming';
      const x = t + '\n' + s; if (this.loud.textContent !== x) { this.loud.textContent = x; this.loud.className = 'mxLoud ' + (s === 'Good for streaming' ? 'good' : s ? 'bad' : ''); this.loud.title = 'Loudness over the last 3 seconds. Most platforms aim for about -14 to -16.'; }
    }
    const i = eng.get(this.sel), n = i?.node; if (!n || !this.graph) return;
    const red = n.fx && i.audio.fx.on ? n.fx.red : [0, 0, 0, 0]; [-red[0] / 40, red[1] / 20, -red[2] / 14].forEach((v, k) => { this.gr[k].style.transform = `scaleX(${Math.max(0, Math.min(1, v))})`; });
    if ((this.k = (this.k || 0) + 1) % 2) return;
    const c = this.graph.getContext('2d'), W = 640, H = 220, mid = H / 2, y = (d) => mid - d / 18 * mid;
    c.fillStyle = '#0c0e11'; c.fillRect(0, 0, W, H); c.font = '15px "Segoe UI"'; c.lineWidth = 1;
    for (const [f, t] of [[100, '100'], [1000, '1k'], [10000, '10k']]) { const x = xOf(f, W); c.strokeStyle = '#272b33'; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); c.fillStyle = '#707887'; c.fillText(t, x + 4, H - 6); }
    c.strokeStyle = '#343943'; c.beginPath(); c.moveTo(0, mid); c.lineTo(W, mid); c.stroke();
    const s = (this.spec ||= new Float32Array(n.an.frequencyBinCount)); n.an.getFloatFrequencyData(s);
    c.fillStyle = 'rgba(47,174,102,.35)'; c.beginPath(); c.moveTo(0, H);
    for (let x = 0; x <= W; x += 4) { const p = 25 * 720 ** (x / W) / 24000 * s.length, a = Math.min(s.length - 2, Math.floor(p)), v = s[a] + (s[a + 1] - s[a]) * (p - a); c.lineTo(x, H - Math.max(0, (Math.max(-110, v) + 100) / 85) * H); }
    c.lineTo(W, H); c.fill();
    const curve = n.fx.curve(F); c.strokeStyle = i.audio.fx.on ? '#4c8dff' : '#596273'; c.lineWidth = 3; c.beginPath(); curve.forEach((d, k) => c.lineTo(xOf(F[k], W), y(Math.max(-20, d)))); c.stroke();
  }
}
