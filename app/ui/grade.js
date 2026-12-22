// Colour grading and green screen, done on the graphics card in one pass.
// Order: green screen, white balance and exposure, tone, saturation, then the LUT.

export const GRADE = { on: true, lut: '', mix: 100, exp: 0, temp: 0, tint: 0, shadows: 0, highs: 0 };

// ---------- ready-made LUTs ----------
export const LUT_GROUPS = { natural: 'Natural', fix: 'Fix the lighting', stage: 'Stage & sports', film: 'Cinematic', mono: 'Black & white' };
// exp: stops, con: contrast, sat: saturation, temp/tint: white balance, lift: raised blacks,
// roll: softer highlights, sh/hi: colour pushed into shadows/highlights, gam: midtones.
export const LUTS = {
  clean: { label: 'Clean broadcast', g: 'natural', con: 1.1, sat: 1.08, roll: 0.15 },
  skin: { label: 'Healthy skin', g: 'natural', con: 1.04, sat: 1.04, temp: 0.05, gam: 1.06, hi: [0.015, 0.004, -0.01], roll: 0.2 },
  airy: { label: 'Bright and airy', g: 'natural', exp: 0.25, con: 0.94, sat: 0.96, gam: 1.12, lift: 0.02, roll: 0.35 },
  soft: { label: 'Soft and gentle', g: 'natural', con: 0.92, sat: 0.92, lift: 0.025, roll: 0.3, temp: 0.03 },
  punch: { label: 'Punchy', g: 'natural', con: 1.22, sat: 1.22, roll: 0.15 },

  flat: { label: 'Flat (log) camera to normal', g: 'fix', log: true },
  warmup: { label: 'Too blue: warm it up', g: 'fix', temp: 0.2, con: 1.03 },
  cooldown: { label: 'Too orange: cool it down', g: 'fix', temp: -0.2, con: 1.03 },
  green: { label: 'Remove green office light', g: 'fix', tint: 0.13, temp: 0.03, con: 1.03 },
  dark: { label: 'Dark room lift', g: 'fix', exp: 0.45, gam: 1.22, sat: 1.05, roll: 0.35 },
  haze: { label: 'Cut through haze', g: 'fix', con: 1.28, sat: 1.18, black: 0.05 },

  stage: { label: 'Tame stage lights', g: 'stage', con: 0.96, sat: 0.78, roll: 0.5, gam: 1.05 },
  worship: { label: 'Warm worship', g: 'stage', con: 1.08, sat: 1.02, temp: 0.08, sh: [0.012, 0, 0.02], hi: [0.03, 0.012, -0.02], roll: 0.3 },
  concert: { label: 'Concert', g: 'stage', con: 1.24, sat: 1.2, sh: [-0.005, -0.005, 0.03], black: 0.02, roll: 0.3 },
  sports: { label: 'Sports vivid', g: 'stage', con: 1.16, sat: 1.28, exp: 0.08, roll: 0.2 },

  teal: { label: 'Teal and orange', g: 'film', con: 1.12, sat: 1.06, sh: [-0.05, 0.015, 0.045], hi: [0.05, 0.012, -0.045], roll: 0.2 },
  filmwarm: { label: 'Warm film', g: 'film', con: 1.08, sat: 0.94, temp: 0.07, lift: 0.03, sh: [0.01, 0.005, 0.015], hi: [0.025, 0.012, -0.03], roll: 0.35 },
  filmcool: { label: 'Cool film', g: 'film', con: 1.1, sat: 0.9, temp: -0.07, lift: 0.025, sh: [-0.015, 0.002, 0.03], roll: 0.3 },
  golden: { label: 'Golden hour', g: 'film', con: 1.04, sat: 1.1, temp: 0.15, hi: [0.04, 0.018, -0.04], roll: 0.3 },
  moody: { label: 'Moody', g: 'film', exp: -0.25, con: 1.2, sat: 0.8, sh: [-0.012, 0.004, 0.02], roll: 0.25 },
  vintage: { label: 'Faded vintage', g: 'film', con: 0.88, sat: 0.78, lift: 0.075, sh: [0.02, 0.005, 0.03], hi: [0.03, 0.015, -0.045], roll: 0.4 },
  bleach: { label: 'Bleach bypass', g: 'film', con: 1.35, sat: 0.5, roll: 0.15 },
  night: { label: 'Night blue', g: 'film', exp: -0.3, con: 1.12, sat: 0.8, temp: -0.18, sh: [-0.02, 0, 0.04] },

  bw: { label: 'Black and white', g: 'mono', sat: 0, con: 1.08 },
  bwhard: { label: 'Black and white, high contrast', g: 'mono', sat: 0, con: 1.45, roll: 0.1 },
  sepia: { label: 'Sepia', g: 'mono', sat: 0, con: 1.02, lift: 0.03, sh: [0.03, 0.01, -0.02], hi: [0.05, 0.015, -0.07], roll: 0.2 },
};

const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const cl = (v) => Math.min(1, Math.max(0, v));
/** Runs one colour (0..1) through a recipe. */
export function recipe(o, r, g, b) {
  let c = [r, g, b];
  // A typical log curve keeps black near 0.09 and white near 0.72: stretch it back and restore colour.
  if (o.log) { c = c.map((v) => { const x = cl((v - 0.09) / 0.63); return x ** 1.25; }); o = { ...o, con: 1.18, sat: 1.45, roll: 0.2 }; }
  const t = o.temp || 0, n = o.tint || 0, wb = [1 + t * 0.55 + n * 0.3, 1 - n * 0.6, 1 - t * 0.75 + n * 0.3];
  const ex = 2 ** ((o.exp || 0) / 2.2), wl = lum(...wb);
  c = c.map((v, k) => v * wb[k] / wl * ex);
  if (o.black) c = c.map((v) => (v - o.black) / (1 - o.black));
  if (o.gam) c = c.map((v) => Math.max(0, v) ** (1 / o.gam));
  const k = o.con ?? 1;
  // S-curve around middle grey for extra contrast, a straight line for less.
  c = c.map((v) => { v = cl(v); if (k <= 1) return 0.45 + (v - 0.45) * k; const p = 0.45, a = 1 + (k - 1) * 1.6; return v < p ? p * (v / p) ** a : 1 - (1 - p) * ((1 - v) / (1 - p)) ** a; });
  const y = lum(...c), s = o.sat ?? 1;
  c = c.map((v) => y + (v - y) * s);
  const lo = (1 - cl(y)) ** 2 * 2, up = cl(y) ** 2 * (1 - cl(y) ** 8) * 1.6, mid = 4 * cl(y) * (1 - cl(y));
  c = c.map((v, i) => v + (o.sh?.[i] || 0) * Math.min(lo, 1) * Math.max(0.35, mid) + (o.hi?.[i] || 0) * up);
  if (o.roll) c = c.map((v) => (v > 0.7 ? 0.7 + (v - 0.7) / (1 + o.roll * (v - 0.7) / 0.3) : v));
  if (o.lift) c = c.map((v) => o.lift + v * (1 - o.lift));
  return c.map(cl);
}
const tables = new Map(); // name -> {n, data}; imported ones are keyed 'file:<path>'
export function build(name) {
  const n = 33, data = new Float32Array(n ** 3 * 4); let p = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) { data.set(recipe(LUTS[name], r / (n - 1), g / (n - 1), b / (n - 1)), p); data[p + 3] = 1; p += 4; }
  return { n, data };
}
function table(name) {
  if (!tables.has(name) && LUTS[name]) tables.set(name, build(name));
  return tables.get(name);
}
/** Call once at startup. */
export function prepareLuts() {
  const w = new Worker('./grade-worker.js', { type: 'module' });
  w.onmessage = ({ data: { name, T } }) => { if (!tables.has(name)) tables.set(name, T); };
}
export const hasLut = (name) => tables.has(name) || name in LUTS;
export const lutLabel = (name) => (name ? LUTS[name]?.label || name.replace(/^file:/, '').split(/[\\/]/).pop() : 'None');

/** Reads a standard 3D .cube file. */
export function addCube(name, textIn) {
  let n = 0; const v = [];
  for (const raw of textIn.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l[0] === '#' || /^TITLE/i.test(l)) continue;
    if (/^LUT_1D_SIZE/i.test(l)) throw new Error('This is a 1D LUT. Please use a 3D .cube LUT.');
    if (/^LUT_3D_SIZE/i.test(l)) { n = parseInt(l.split(/\s+/)[1], 10); continue; }
    if (/^DOMAIN_(MIN|MAX)/i.test(l)) { const want = /MIN/i.test(l) ? 0 : 1; if (l.split(/\s+/).slice(1).some((x) => +x !== want)) throw new Error('This LUT uses an unusual colour range and is not supported.'); continue; }
    if (/^[-+.\d]/.test(l)) { const a = l.split(/\s+/).map(Number); if (a.length < 3 || a.some(Number.isNaN)) throw new Error('This LUT file is damaged.'); v.push(a[0], a[1], a[2], 1); }
  }
  if (!(n >= 2 && n <= 65) || v.length !== n ** 3 * 4) throw new Error('This LUT file is incomplete or not a 3D .cube file.');
  tables.set(name, { n, data: new Float32Array(v) });
}

// ---------- graphics card ----------
const VERT = `#version 300 es
out vec2 uv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); uv=vec2(p.x,1.-p.y); gl_Position=vec4(p*2.-1.,0,1); }`;
const FRAG = `#version 300 es
precision highp float; precision highp sampler3D; in vec2 uv; out vec4 o; uniform sampler2D t; uniform sampler3D lut;
uniform vec4 key; uniform vec3 keyp; uniform vec3 wb; uniform vec3 tone; uniform vec2 sh; uniform vec2 lm;
const vec3 Y=vec3(.2126,.7152,.0722);
vec2 cc(vec3 c){ return vec2(-.1146*c.r-.3854*c.g+.5*c.b, .5*c.r-.4542*c.g-.0458*c.b); }
void main(){
  vec4 c=texture(t,uv); float a=1.;
  if(key.a>.5){ vec2 kc=cc(key.rgb); a=smoothstep(keyp.x,keyp.x+keyp.y+.001,distance(cc(c.rgb),kc));
    float along=max(0.,dot(cc(c.rgb),normalize(kc))); c.rgb=mix(c.rgb,vec3(dot(c.rgb,Y)),clamp(along*keyp.z*(1.5-a)*2.,0.,1.)); }
  vec3 x=c.rgb*wb;                         // white balance and exposure
  x=(x*tone.x-.5)*tone.y+.5;               // brightness and contrast
  float y=clamp(dot(x,Y),0.,1.);
  x+=sh.x*.35*(1.-y)*(1.-y)*y*4.*.6+sh.y*.35*y*y*(1.-y*.35);   // shadows and highlights
  x=mix(vec3(dot(x,Y)),x,tone.z); x=clamp(x,0.,1.);
  if(lm.y>0.) x=mix(x,texture(lut,x*(lm.x-1.)/lm.x+.5/lm.x).rgb,lm.y);
  a*=c.a; o=vec4(x*a,a); }`;

class Card {
  constructor() {
    this.cv = new OffscreenCanvas(16, 16);
    const gl = (this.gl = this.cv.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true }));
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Colour grading could not start: ' + gl.getProgramInfoLog(p));
    gl.useProgram(p);
    this.u = Object.fromEntries(['t', 'lut', 'key', 'keyp', 'wb', 'tone', 'sh', 'lm'].map((n) => [n, gl.getUniformLocation(p, n)]));
    gl.uniform1i(this.u.t, 0); gl.uniform1i(this.u.lut, 1);
    this.luts = new Map();
    this.pic = this.tex(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE1); this.blank = this.tex(gl.TEXTURE_3D);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }
  tex(kind) {
    const gl = this.gl, x = gl.createTexture(); gl.bindTexture(kind, x);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(kind, k, v);
    return x;
  }
  lut(name) {
    const gl = this.gl, T = name && table(name);
    gl.activeTexture(gl.TEXTURE1);
    if (!T) { gl.bindTexture(gl.TEXTURE_3D, this.blank); return 0; }
    let e = this.luts.get(name);
    if (!e || e.T !== T) {
      if (e) gl.deleteTexture(e.x);
      e = { T, x: this.tex(gl.TEXTURE_3D) }; this.luts.set(name, e);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, T.n, T.n, T.n, 0, gl.RGBA, gl.FLOAT, T.data);
    }
    gl.bindTexture(gl.TEXTURE_3D, e.x);
    return T.n;
  }
  run(src, w, h, look, key, g) {
    const { gl, u } = this;
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
    gl.viewport(0, 0, w, h);
    const n = this.lut(g.on ? g.lut : '');
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.pic);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    const k = parseInt((key?.color || '#000000').slice(1), 16);
    gl.uniform4f(u.key, (k >> 16) / 255, ((k >> 8) & 255) / 255, (k & 255) / 255, key?.on ? 1 : 0);
    gl.uniform3f(u.keyp, key?.sim || 0, key?.smooth || 0, key?.spill || 0);
    const on = g.on ? 1 : 0, t = on * g.temp / 100 * 0.35, m = on * g.tint / 100 * 0.25, e = 2 ** (on * g.exp / 2.2);
    const wb = [1 + t * 0.55 + m * 0.3, 1 - m * 0.6, 1 - t * 0.75 + m * 0.3], l = lum(...wb);
    gl.uniform3f(u.wb, wb[0] / l * e, wb[1] / l * e, wb[2] / l * e);
    gl.uniform3f(u.tone, on ? look.bright / 100 : 1, on ? look.contrast / 100 : 1, on ? look.sat / 100 : 1);
    gl.uniform2f(u.sh, on * g.shadows / 100, on * g.highs / 100);
    gl.uniform2f(u.lm, n || 2, n ? g.mix / 100 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.cv;
  }
}
// One canvas per use, so the big output never has to be resized for a thumbnail.
const cards = new Map();
export const isGraded = (look, g) => g.on && (!!(g.lut && hasLut(g.lut) && g.mix) || !!(g.exp || g.temp || g.tint || g.shadows || g.highs) || look.bright !== 100 || look.contrast !== 100 || look.sat !== 100);
/** Returns a canvas holding the processed picture, no larger than it needs to be. */
export function process(src, w, h, need, look, key, g) {
  need = need > 1920 ? 3840 : need > 1000 ? 1920 : need > 400 ? 1000 : 400;
  const s = Math.min(1, need / w), cw = Math.max(2, Math.round(w * s)), ch = Math.max(2, Math.round(h * s));
  const size = cw > 2000 ? 'full' : cw > 1000 ? 'large' : cw > 400 ? 'medium' : 'small';
  if (!cards.has(size)) cards.set(size, new Card());
  return cards.get(size).run(src, cw, ch, look, key, g);
}
