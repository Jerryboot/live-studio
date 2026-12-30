// The signing character: turns queued words into movement and draws it in 3D.
import { joints, elbow, put, turn, mix, add, HAND } from './hands.js';
import { lookUp, moments, letterMoments, REST } from './signs.js';

export const SKINS = { deep: 'Deep brown', brown: 'Brown', tan: 'Tan', light: 'Light' };
const TONE = { deep: [0.36, 0.2, 0.13], brown: [0.55, 0.33, 0.21], tan: [0.78, 0.54, 0.38], light: [0.94, 0.74, 0.62] };
const rgb = (s) => [1, 3, 5].map((n) => parseInt(s.slice(n, n + 2), 16) / 255);
const smooth = (t) => t * t * (3 - 2 * t);

// ---------- what to sign, and when ----------
const GAP = 0.2, SPELL = 0.17, REST_AFTER = 0.9;
export class Signer {
  constructor() { this.queue = []; this.cur = null; this.pose = REST; this.last = 0; this.idle = 0; this.face = ''; this.mood = {}; this.count = { signed: 0, spelled: 0, missed: 0 }; this.word = ''; this.late = 0; }
  /** Adds one heard word. spell: whether words without a sign are spelled with the fingers. */
  hear(raw, spell = true) {
    const w = lookUp(raw); if (!w) return;
    const now = performance.now();
    if (w.signs) { this.count.signed++; w.signs.forEach((g) => this.queue.push({ ...moments(g), word: g, at: now })); return; }
    const digits = w.spell.every((c) => /\d/.test(c));
    if (!digits && (!spell || w.spell.length > 14)) { this.count.missed++; return; }
    this.count.spelled++;
    // Letters of one word follow each other without a pause. A doubled letter slides aside so it can be seen twice.
    const list = []; let t = 0, was = '', dx = 0;
    for (const c of w.spell) {
      const m = letterMoments(c); dx = c === was ? dx - 0.28 : 0; was = c;
      for (const k of m.list) list.push({ t: t + k.t, r: { ...k.r, at: add(k.r.at, [dx, 0, 0]) } });
      t += m.end + SPELL;
    }
    this.queue.push({ list, end: t - SPELL + 0.06, face: '', word: w.spell.join('-'), spelled: true, at: now });
    (w.after || []).forEach((g) => this.queue.push({ ...moments(g), word: g, at: now }));
  }
  /** Plays one sign by its name, for checking it. */
  show(g) { this.queue.push({ ...moments(g), word: g, at: performance.now() }); }
  clear() { this.queue = []; }
  /** Seconds of signing still waiting. */
  get behind() { return this.queue.reduce((s, x) => s + x.end + GAP + 0.08, 0); }
  step(now) {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000)); this.last = now; if (!dt) return;
    let behind = this.behind;
    // Too far behind to be useful: leave out spelled words first, then the oldest signs, and say so in Settings.
    while (behind > 7 && this.queue.length > 1) { let n = this.queue.findIndex((x) => x.spelled); if (n < 0) n = 0; const [x] = this.queue.splice(n, 1); behind -= x.end + GAP + 0.08; this.count.missed++; this.count[x.spelled ? 'spelled' : 'signed']--; }
    const pace = (this.speed || 1) * (1 + Math.min(0.8, Math.max(0, behind - 1.2) * 0.22));
    if (!this.cur && this.queue.length) { const x = this.queue.shift(); this.cur = { ...x, clock: 0, from: this.pose }; this.word = x.word; this.face = x.face; this.idle = 0; this.late = (performance.now() - x.at) / 1000; }
    const c = this.cur;
    if (c) {
      c.clock += dt * pace; const t = c.clock - GAP;
      if (t < 0) this.pose = blend(c.from, c.list[0], smooth(c.clock / GAP), true);
      else {
        let n = 0; while (n < c.list.length - 1 && c.list[n + 1].t <= t) n++;
        const a = c.list[n], b = c.list[n + 1];
        this.pose = b ? blend(a, b, smooth(Math.min(1, (t - a.t) / (c.spelled ? Math.min(0.1, b.t - a.t) : b.t - a.t)))) : a;
      }
      if (t > c.end + 0.08) { this.cur = null; this.pose = { r: this.pose.r, l: this.pose.l }; }
    } else {
      this.idle += dt; this.word = '';
      if (this.idle > 0.3) this.face = '';
      if (this.idle > REST_AFTER) { this.from ||= this.pose; this.pose = blend(this.from, REST, smooth(Math.min(1, (this.idle - REST_AFTER) / 0.5))); } else this.from = null;
    }
    if (c) this.from = null;
    for (const k of ['smile', 'sad', 'nod', 'shake', 'bow', 'ask', 'wh']) this.mood[k] = (this.mood[k] || 0) + ((this.face === k ? 1 : 0) - (this.mood[k] || 0)) * Math.min(1, dt * 9);
    this.nodAt = (this.nodAt || 0) + dt;
  }
}
const REST_L = REST.l;
function blend(a, b, t, arc) {
  const one = (p, q, left) => {
    const at = mix(p.at, q.at, t); if (arc) at[2] += Math.sin(t * Math.PI) * 0.18 * Math.min(1, Math.hypot(p.at[0] - q.at[0], p.at[1] - q.at[1]));
    return { q: mix(p.q, q.q, t), at, R: turn(p.R, q.R, t, left) };
  };
  return { r: one(a.r, b.r, false), l: one(a.l || REST_L, b.l || REST_L, true) };
}

// ---------- drawing ----------
const VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec4 A; layout(location=2) in vec4 B; layout(location=3) in vec4 C;
uniform vec4 view; uniform float line; out vec3 n; out vec4 c; out vec3 w;
void main(){
  vec3 d=B.xyz-A.xyz; float l=max(length(d),1e-4); vec3 y=d/l; vec3 h=abs(y.y)<.95?vec3(0,1,0):vec3(1,0,0); vec3 x=normalize(cross(h,y)), z=cross(x,y);
  float s=clamp((A.w-B.w)/l,-.98,.98), q=sqrt(1.-s*s); bool top=p.y>0.||(p.y==0.&&gl_VertexID%2==0);
  // The ball at each end meets the cone where both are flat to each other, so no seam shows.
  float a=asin(s), t=p.y>=0.?mix(a,1.5707963,p.y):mix(a,-1.5707963,-p.y); if(C.w>1.5){t=p.y*1.5707963;}
  vec3 o=(x*cos(p.x)+z*sin(p.x))*cos(t)+y*sin(t); bool end=p.z>.5; float r=(end?B.w:A.w)+line;
  w=(end?B.xyz:A.xyz)+o*r; n=o; c=C;
  float k=1./(1.-w.z*.028); gl_Position=vec4((w.x*k+view.x)*view.z,(w.y*k+view.y)*view.w,-w.z*.05,1.);
}`;
const FS = `#version 300 es
precision highp float; in vec3 n; in vec4 c; in vec3 w; uniform float line; out vec4 o;
void main(){
  if(line>0.){ o=vec4(c.rgb*.28,1.); return; }
  vec3 N=normalize(n); float k=max(0.,dot(N,normalize(vec3(-.45,.65,.75)))), f=max(0.,dot(N,normalize(vec3(.8,.1,.5)))), rim=pow(1.-max(0.,N.z),3.);
  vec3 col=c.rgb*(.42+.62*k+.2*f)+rim*.10; float g=c.a>.5?pow(max(0.,dot(N,normalize(vec3(-.25,.4,.95)))),24.)*.10:0.; o=vec4(col+g,1.);
}`;
// Body and head are rings of points joined into a smooth skin: [height, half width, half depth, forward, roundness]
const VM = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 m; uniform vec4 view; uniform mat3 R; uniform vec3 at; uniform vec3 col; uniform float line; out vec3 n; out vec4 c; out vec3 w;
void main(){ n=R*m; w=R*(p+m*line)+at; c=vec4(col,1.); float k=1./(1.-w.z*.028); gl_Position=vec4((w.x*k+view.x)*view.z,(w.y*k+view.y)*view.w,-w.z*.05,1.); }`;
const TORSO = [[0.62, 0.5, 0.5, 0.02], [0.3, 0.56, 0.52, 0.02], [0.12, 0.85, 0.58, 0.03], [-0.08, 1.35, 0.68, 0.04], [-0.35, 1.75, 0.78, 0.06], [-0.8, 1.72, 0.92, 0.1], [-1.5, 1.6, 1.0, 0.12], [-2.4, 1.48, 0.98, 0.12], [-3.4, 1.5, 1.0, 0.12], [-4.6, 1.62, 1.05, 0.1], [-6.5, 1.7, 1.1, 0.1]];
const HEAD = [[-0.13, 0.05, 0.05, 0.42], [-0.1, 0.24, 0.2, 0.42], [0.02, 0.4, 0.4, 0.36], [0.22, 0.54, 0.58, 0.24], [0.5, 0.67, 0.72, 0.13], [0.85, 0.75, 0.82, 0.05], [1.25, 0.8, 0.88, 0], [1.65, 0.82, 0.91, -0.03], [2.0, 0.77, 0.86, -0.05], [2.25, 0.63, 0.72, -0.06], [2.42, 0.42, 0.48, -0.07], [2.5, 0.06, 0.06, -0.07]];
const HAIR = [[0.95, 0.72, 0.55, -0.36], [1.3, 0.87, 0.68, -0.33], [1.65, 0.9, 0.8, -0.24], [1.92, 0.88, 0.96, -0.07], [2.2, 0.76, 0.87, -0.07], [2.42, 0.54, 0.62, -0.08], [2.58, 0.28, 0.32, -0.09], [2.63, 0.03, 0.03, -0.09]];
function loft(rings, N = 48, fine = 5) {
  const at = (n) => rings[Math.max(0, Math.min(rings.length - 1, n))], R = [], P = [], I = [];
  for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < fine; k++) {
    const t = k / fine; R.push([0, 1, 2, 3].map((j) => { const [a, b, c, d] = [at(i - 1)[j], at(i)[j], at(i + 1)[j], at(i + 2)[j]]; return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))); }));
  }
  R.push(rings[rings.length - 1]);
  const pt = (i, a) => { const [y, w, d, z] = R[Math.max(0, Math.min(R.length - 1, i))]; return [Math.cos(a) * Math.max(0.01, w), y, z + Math.sin(a) * Math.max(0.01, d)]; }, up = R[R.length - 1][0] > R[0][0] ? 1 : -1;
  R.forEach((_, i) => { for (let k = 0; k <= N; k++) {
    const a = k / N * 2 * Math.PI, p = pt(i, a), u = pt(i, a + 0.05).map((v, j) => v - p[j]), b = pt(i - 1, a), e = pt(i + 1, a), v = e.map((x, j) => (x - b[j]) * up);
    const n = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]], l = Math.hypot(...n) || 1; P.push(...p, n[0] / l, n[1] / l, n[2] / l);
    if (i < R.length - 1 && k < N) { const q = i * (N + 1) + k, r = q + N + 1; I.push(...(up > 0 ? [q, r, q + 1, q + 1, r, r + 1] : [q, q + 1, r, q + 1, r + 1, r])); }
  } });
  return [new Float32Array(P), new Uint16Array(I)];
}

/** One drawing surface shared by all signing characters. */
let gpu = null;
function start() {
  const cv = new OffscreenCanvas(720, 720), g = cv.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true }); if (!g) throw new Error('This graphics card cannot draw the signing character');
  const prog = (v) => {
    const p = g.createProgram(); for (const [t, s] of [[g.VERTEX_SHADER, v], [g.FRAGMENT_SHADER, FS]]) { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x)); g.attachShader(p, x); }
    g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p));
    return { p, u: new Proxy({}, { get: (o, k) => (o[k] ??= g.getUniformLocation(p, k)) }) };
  };
  // A bone is a ball at each end with a cone between: rows of points from pole to pole, the lower half on the first end.
  const V = [], I = [], N = 20, rows = [-1, -0.75, -0.5, -0.25, 0, 0, 0.25, 0.5, 0.75, 1];
  rows.forEach((y, r) => { for (let k = 0; k <= N; k++) { V.push(k / N * 2 * Math.PI, y, r > 4 ? 1 : 0); if (r < rows.length - 1 && k < N) { const q = r * (N + 1) + k, s = q + N + 1; I.push(q, s, q + 1, s, s + 1, q + 1); } } });
  const buf = (t, d, u = g.STATIC_DRAW) => { const b = g.createBuffer(); g.bindBuffer(t, b); g.bufferData(t, d, u); return b; };
  const bones = g.createVertexArray(); g.bindVertexArray(bones); buf(g.ARRAY_BUFFER, new Float32Array(V)); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 0, 0);
  const inst = buf(g.ARRAY_BUFFER, 400 * 48, g.DYNAMIC_DRAW); [1, 2, 3].forEach((n) => { g.enableVertexAttribArray(n); g.vertexAttribPointer(n, 4, g.FLOAT, false, 48, (n - 1) * 16); g.vertexAttribDivisor(n, 1); });
  buf(g.ELEMENT_ARRAY_BUFFER, new Uint16Array(I)); const count = I.length;
  const mesh = (rings) => { const [P, X] = loft(rings), a = g.createVertexArray(); g.bindVertexArray(a); buf(g.ARRAY_BUFFER, P); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 24, 0); g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 3, g.FLOAT, false, 24, 12); buf(g.ELEMENT_ARRAY_BUFFER, X); return { a, n: X.length }; };
  gpu = { cv, g, bone: prog(VS), skin: prog(VM), bones, inst, count, torso: mesh(TORSO), head: mesh(HEAD), hair: mesh(HAIR) };
  cv.addEventListener('webglcontextlost', () => { gpu = null; });
  return gpu;
}

const data = new Float32Array(400 * 12);
/** Draws the character into a square picture of about size pixels and returns it. Use it before the next call. */
export function render(s, look, size) {
  const G = gpu || start(), { g, cv } = G, px = size > 1100 ? 1600 : size > 560 ? 1080 : size > 280 ? 540 : 270;
  if (cv.width !== px) cv.width = cv.height = px;
  const skin = TONE[look.skin] || TONE.brown, shirt = rgb(look.shirt || '#1d2b45'), hair = look.skin === 'light' ? [0.2, 0.13, 0.09] : [0.07, 0.05, 0.05], M = s.mood; let n = 0;
  const bone = (a, ra, b, rb, c, gloss = 1) => { if (n < 400) data.set([a[0], a[1], a[2], ra, b[0], b[1], b[2], rb, c[0], c[1], c[2], gloss], n++ * 12); };
  const T = s.nodAt || 0, breath = Math.sin(T * 1.7) * 0.02;
  // arms and hands
  for (const left of [false, true]) {
    const h = left ? s.pose.l || REST.l : s.pose.r, sx = left ? 1 : -1, sh = [sx * 1.62, -0.42 + breath, 0.05], [e, wr] = elbow(sh, h.at, 3.0, 2.85, [sx * 0.4, -1, -0.3]);
    const d = [0, 1, 2].map((k) => h.at[k] - wr[k]), J = joints(h.q), P = (p) => add(put(h.R, h.at, p), d, -1);
    bone(sh, 0.5, e, 0.4, shirt, 0); bone(e, 0.4, mix(e, wr, 0.9), 0.29, shirt, 0); bone(mix(e, wr, 0.86), 0.2, P([0, 0.12, 0]), 0.2, skin);
    const palm = skin.map((v) => v * 1.06);
    [0.21, 0.21, 0.2, 0.18].forEach((r, k) => bone(P([[0.16, 0.05, -0.06, -0.15][k], 0.12, 0]), 0.21, P(J[k][0]), r, skin));
    bone(P([0.18, 0.3, 0.08]), 0.2, P([0.16, 0.72, 0.06]), 0.17, palm); bone(P([-0.16, 0.25, 0.08]), 0.17, P([-0.16, 0.66, 0.06]), 0.15, palm);
    J.slice(0, 4).forEach((f, k) => { const r = [0.155, 0.16, 0.15, 0.13][k]; [0, 1, 2].forEach((j) => bone(P(f[j]), r * (1 - j * 0.07), P(f[j + 1]), r * (0.93 - j * 0.07), skin)); });
    const t = J[4]; bone(P(t[0]), 0.21, P(t[1]), 0.175, skin); bone(P(t[1]), 0.175, P(t[2]), 0.155, skin); bone(P(t[2]), 0.155, P(t[3]), 0.13, skin);
  }
  const arms = n;
  // head
  const nod = Math.sin(T * 13) * 0.13 * (M.nod || 0) + 0.28 * (M.bow || 0) + Math.sin(T * 0.9) * 0.012, sh = Math.sin(T * 12) * 0.2 * (M.shake || 0) + Math.sin(T * 0.7) * 0.02, tilt = 0.09 * (M.wh || 0);
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(nod), Math.sin(nod), Math.cos(sh), Math.sin(sh), Math.cos(tilt), Math.sin(tilt)];
  const R = [cy * cz, sz, -sy * cz, -cy * sz * cx + sy * sx, cz * cx, sy * sz * cx + cy * sx, cy * sz * sx + sy * cx, -cz * sx, -sy * sz * sx + cy * cx], at = [0, 0.86 + breath, 0.05];
  const H = (x, y, z) => [R[0] * x + R[3] * y + R[6] * z + at[0], R[1] * x + R[4] * y + R[7] * z + at[1], R[2] * x + R[5] * y + R[8] * z + at[2]];
  const dark = skin.map((v) => v * 0.55), lip = [skin[0] * 0.78 + 0.05, skin[1] * 0.55, skin[2] * 0.55], sad = M.sad || 0, smile = M.smile || 0, ask = M.ask || 0, wh = M.wh || 0, blink = T % 4.1 < 0.13 ? 0.02 : 1;
  bone([0, -0.1, 0], 0.46, [0, 0.95, 0.04], 0.42, skin.map((v) => v * 0.9));
  for (const x of [-1, 1]) {
    bone(H(x * 0.82, 1.0, -0.08), 0.1, H(x * 0.86, 1.3, -0.12), 0.14, skin);
    if (blink === 1) { bone(H(x * 0.36, 1.3, 0.73), 0.125, H(x * 0.29, 1.3, 0.745), 0.125, [0.95, 0.95, 0.94]); bone(H(x * 0.325, 1.3, 0.83), 0.065, H(x * 0.325, 1.3, 0.831), 0.065, [0.12, 0.07, 0.05]); }
    bone(H(x * 0.47, 1.4 - (blink < 1 ? 0.1 : 0), 0.72), 0.045, H(x * 0.2, 1.4 - (blink < 1 ? 0.1 : 0), 0.79), 0.045, dark, 0);
    const up = 0.12 * ask + 0.03 * smile - 0.04 * wh; bone(H(x * 0.54, 1.56 + up - 0.05 * sad, 0.7), 0.04, H(x * 0.18, 1.6 + up - 0.1 * wh + 0.08 * sad, 0.84), 0.055, hair, 0);
  }
  bone(H(0, 1.3, 0.86), 0.075, H(0, 0.96, 0.99), 0.12, skin); bone(H(-0.1, 0.92, 0.9), 0.08, H(0.1, 0.92, 0.9), 0.08, skin);
  const my = 0.56, turnUp = 0.09 * smile - 0.08 * sad, wide = 0.23 + 0.06 * smile;
  for (const x of [-1, 1]) { bone(H(0, my - turnUp * 0.5, 0.85), 0.062, H(x * wide, my + turnUp, 0.79), 0.04, lip, 0); }
  // paint
  const view = [0, 0.42, 0.192, 0.192]; g.viewport(0, 0, px, px); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT); g.enable(g.DEPTH_TEST); g.enable(g.CULL_FACE);
  g.useProgram(G.skin.p); g.uniform4fv(G.skin.u.view, view);
  const solid = (m, rot, pos, col, line) => { g.uniformMatrix3fv(G.skin.u.R, false, rot); g.uniform3fv(G.skin.u.at, pos); g.uniform3fv(G.skin.u.col, col); g.uniform1f(G.skin.u.line, line); g.bindVertexArray(m.a); g.drawElements(g.TRIANGLES, m.n, g.UNSIGNED_SHORT, 0); }, I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (const line of [0, 0.03]) { g.cullFace(line ? g.FRONT : g.BACK); solid(G.torso, I3, [0, breath, 0], shirt, line); solid(G.head, R, at, skin, line); solid(G.hair, R, at, hair, line); }
  g.useProgram(G.bone.p); g.uniform4fv(G.bone.u.view, view); g.bindVertexArray(G.bones); g.bindBuffer(g.ARRAY_BUFFER, G.inst); g.bufferSubData(g.ARRAY_BUFFER, 0, data.subarray(0, n * 12));
  g.uniform1f(G.bone.u.line, 0); g.cullFace(g.BACK); g.drawElementsInstanced(g.TRIANGLES, G.count, g.UNSIGNED_SHORT, 0, n);
  g.uniform1f(G.bone.u.line, 0.034); g.cullFace(g.FRONT); g.drawElementsInstanced(g.TRIANGLES, G.count, g.UNSIGNED_SHORT, 0, arms); // a thin dark edge, so fingers stand out against the face
  return cv;
}

/** Where the character is in its frame: left, top and side of its square. */
function square(p, W, H) { const h = Math.min(W * 0.92, H * p.size / 100); return [p.pos === 'center' ? (W - h) / 2 : p.pos === 'left' ? 40 : W - h - 40, H - h - (p.bg === 'box' ? 40 : 0), h]; }
/** The same as parts of the frame, for moving it as a layer: left, top, width, height. */
export function signerBox(p, V) { if (p.bg === 'full') return [0, 0, 1, 1]; const [W, H] = V ? [900, 1600] : [1920, 1080], [x, y, h] = square(p, W, H); return [x / W, y / H, h / W, h / H]; }

/** Draws the character for one input into a 1920 x 1080 frame (900 x 1600 when vertical). */
export function drawSigner(c, p, now, _prog, V, i) {
  const s = (i.signer ||= new Signer()), [W, H] = V ? [900, 1600] : [1920, 1080], m = c.getTransform(), k = Math.hypot(m.a, m.b);
  if (p.bg === 'full') { c.fillStyle = p.color; c.fillRect(0, 0, W, H); }
  const [x, y, h] = square(p, W, H);
  // Several pictures show it at different sizes. All use one drawing, made before the frame starts (see prepare) at the largest size asked for lately.
  const need = h * k, t = performance.now(); if (need >= (s.want || 0) || t - s.wantAt > 2000) { s.want = need; s.wantAt = t; } s.used = t;
  if (!s.keep) { s.step(now); paint(s, p); }
  c.save(); c.beginPath(); if (p.bg === 'box') { c.roundRect(x, y, h, h, 22); c.fillStyle = p.color; c.fill(); } else c.rect(x, y, h, h); c.clip();
  c.imageSmoothingQuality = 'high'; c.drawImage(s.keep, x, y, h, h);
  if (p.label) { const f = Math.max(26, h * 0.04); c.font = `600 ${f}px "Segoe UI",sans-serif`; const t = 'Automatic signing', w = c.measureText(t).width; c.fillStyle = 'rgba(8,10,14,.78)'; c.beginPath(); c.roundRect(x + h / 2 - w / 2 - f * 0.7, y + h - f * 2, w + f * 1.4, f * 1.6, f * 0.4); c.fill(); c.fillStyle = '#fff'; c.textAlign = 'center'; c.fillText(t, x + h / 2, y + h - f * 0.88); }
  c.restore();
}
function paint(s, p) {
  const cv = render(s, p, s.want || 300); s.keep ||= new OffscreenCanvas(cv.width, cv.height); if (s.keep.width !== cv.width) s.keep.width = s.keep.height = cv.width;
  const q = s.keep.getContext('2d'); q.globalCompositeOperation = 'copy'; q.drawImage(cv, 0, 0);
}
/** Moves every signing character on and draws it once, before any picture is put together. Drawing in 3D halfway through a picture made it blink. */
export function prepare(inputs, now) {
  for (const i of inputs) if (i.type === 'signer' && i.signer) { const s = i.signer; s.speed = i.p.speed / 100; s.step(now); if (performance.now() - (s.used ?? -1e9) < 1500) paint(s, i.p); }
}