// How a signing hand is built: handshapes, directions and places on the body.
// Space: x to the viewer's right (the signer's left), y up, z towards the viewer. The origin is the base of the neck. One unit is a palm's length.
// Inside a hand: x towards the thumb, y along the fingers, z out of the palm.
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a, b) => add(a, b, -1);
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(...a);
export const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const mix = (a, b, t) => a.map((v, n) => v + (b[n] - v) * t);

export const HAND = 1.08; // drawn slightly large, so fingers read well in a small picture
const BASE = [[0.3, 0.98, 0], [0.1, 1.01, 0.02], [-0.11, 0.96, 0.01], [-0.3, 0.86, -0.02]];
const BONES = [[0.46, 0.28, 0.22], [0.5, 0.32, 0.23], [0.46, 0.3, 0.22], [0.36, 0.21, 0.19]];
const THUMB = [0.3, 0.2, 0.1], T1 = 0.46, T2 = 0.62, RAD = Math.PI / 180;

// A finger is [knuckle bend, middle joint bend, spread towards the thumb], in degrees.
const UP = [0, 4, 0], FIST = [82, 100, 0], fist = [FIST, FIST, FIST, FIST];
const open = (a = 14, b = 4, c = -6, d = -16) => [[0, 4, a], [0, 4, b], [0, 4, c], [0, 4, d]];
const all = (m, p, s = [4, 1, -2, -5]) => s.map((v) => [m, p, v]);
// t is where the tip of the thumb goes: a point in the hand, or a finger (0 index to 3 little) it touches.
const FRONT = [-0.02, 0.86, 0.64], ASIDE = [0.5, 1.12, 0.32], ALONG = [0.55, 1.0, 0.1], OUT = [1.12, 0.72, 0.12];
export const SHAPES = {
  A: { f: fist, t: ASIDE }, S: { f: fist, t: FRONT }, B: { f: all(0, 3), t: [-0.02, 0.62, 0.3] },
  C: { f: all(30, 48, [2, 0, -2, -4]), t: [0.34, 0.72, 0.98] }, D: { f: [UP, [58, 66, 0], [62, 70, 0], [66, 72, 0]], t: 1 },
  E: { f: all(38, 112, [2, 0, -1, -2]), t: [-0.08, 0.66, 0.5] }, F: { f: [[50, 58, 0], [4, 6, 2], [0, 4, -8], [0, 4, -18]], t: 0 },
  G: { f: [UP, FIST, FIST, FIST], t: [0.42, 1.3, 0.38] }, H: { f: [UP, UP, FIST, FIST], t: [-0.02, 0.84, 0.58] },
  I: { f: [FIST, FIST, FIST, [0, 4, -6]], t: FRONT }, K: { f: [[0, 4, 6], [48, 8, 0], FIST, FIST], t: [0.2, 1.26, 0.36] },
  L: { f: [UP, FIST, FIST, FIST], t: [1.2, 0.62, 0.1] }, M: { f: [[76, 74, 0], [76, 74, 0], [76, 74, 0], FIST], t: [-0.2, 0.74, 0.4] },
  N: { f: [[76, 74, 0], [76, 74, 0], FIST, FIST], t: [0, 0.8, 0.42] }, O: { f: all(44, 60, [0, 0, 1, 3]), t: 0 },
  R: { f: [[0, 4, -7], [9, 6, 13], FIST, FIST], t: FRONT }, T: { f: [[72, 78, 0], FIST, FIST, FIST], t: [0.2, 1.14, 0.7] },
  U: { f: [UP, UP, FIST, FIST], t: FRONT }, V: { f: [[0, 4, 13], [0, 4, -9], FIST, FIST], t: FRONT },
  W: { f: [[0, 4, 14], [0, 4, 0], [0, 4, -12], [74, 74, 0]], t: 3 }, X: { f: [[8, 88, 0], FIST, FIST, FIST], t: FRONT },
  Y: { f: [FIST, FIST, FIST, [0, 4, -22]], t: OUT },
  1: { f: [UP, FIST, FIST, FIST], t: FRONT }, 3: { f: [[0, 4, 13], [0, 4, -7], FIST, FIST], t: OUT }, 4: { f: open(), t: [-0.02, 0.62, 0.3] },
  5: { f: open(), t: OUT }, 7: { f: [[0, 4, 14], [0, 4, 2], [66, 62, 0], [0, 4, -20]], t: 2 }, 8: { f: [[0, 4, 14], [58, 60, 0], [0, 4, -8], [0, 4, -20]], t: 1 },
  flat: { f: all(0, 3, [2, 0, -1, -3]), t: ALONG }, bent: { f: all(78, 6, [1, 0, -1, -2]), t: ALONG }, claw: { f: all(18, 62, [14, 4, -6, -16]), t: [0.95, 0.85, 0.6] },
  flatO: { f: all(62, 14, [1, 0, 0, 2]), t: 1 }, mid: { f: [[0, 4, 12], [58, 10, 0], [0, 4, -8], [0, 4, -18]], t: OUT }, thumb: { f: fist, t: [0.72, 1.3, 0.12] },
  bentV: { f: [[10, 80, 12], [10, 80, -8], FIST, FIST], t: FRONT }, pinch: { f: [[52, 48, 0], FIST, FIST, FIST], t: 0 }, cup: { f: all(26, 26, [2, 0, -1, -3]), t: [0.55, 0.95, 0.42] },
  bent3: { f: [[10, 80, 13], [10, 80, -7], FIST, FIST], t: OUT },
  soft: { f: [[14, 22, 5], [18, 26, 1], [22, 28, -2], [24, 30, -6]], t: [0.58, 0.98, 0.42] }, tips2: { f: [[46, 30, 0], [46, 30, 0], FIST, FIST], t: 0 },
};
SHAPES.P = SHAPES.K; SHAPES.Q = SHAPES.G; SHAPES.Z = SHAPES[1]; SHAPES.J = SHAPES.I; SHAPES[2] = SHAPES.V; SHAPES[6] = SHAPES.W; SHAPES[9] = SHAPES.F; SHAPES[0] = SHAPES.O; SHAPES[10] = SHAPES.thumb;

function finger(n, [m, p, s]) {
  const at = [BASE[n]]; let a = 0;
  [m, p, p * 0.62].forEach((bend, k) => {
    a += bend * RAD; const c = Math.cos(a), l = BONES[n][k], sp = s * RAD;
    at.push(add(at[k], [Math.sin(sp) * c, Math.cos(sp) * c, Math.sin(a)], l));
  });
  return at;
}
/** The joint between two bones that must reach from a to b, bending towards pole. */
export function elbow(a, b, l1, l2, pole) {
  let d = sub(b, a), D = len(d); const max = (l1 + l2) * 0.998;
  if (D > max) { b = add(a, d, max / D); d = sub(b, a); D = max; }
  const u = unit(d), x = (l1 * l1 - l2 * l2 + D * D) / (2 * D), y = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  return [add(add(a, u, x), unit(add(pole, u, -dot(pole, u))), y), b];
}
/** Joint positions of one hand, in the hand's own space: four fingers of four points, then the thumb. */
export function joints(q) {
  const f = [0, 1, 2, 3].map((n) => finger(n, [q[n * 3], q[n * 3 + 1], q[n * 3 + 2]])), t = q.slice(12, 15);
  const [k, tip] = elbow(THUMB, t, T1, T2, [1, 0.1, -0.35]), out = sub(k, mix(THUMB, tip, 0.5));
  return [...f, [THUMB, k, add(mix(k, tip, 0.55), unit(out), 0.05), tip]];
}
const numbers = new Map();
/** A handshape as 15 numbers, so two can be blended. */
export function shape(name) {
  if (numbers.has(name)) return numbers.get(name);
  const s = SHAPES[name]; if (!s) throw new Error('No handshape ' + name);
  const t = typeof s.t === 'number' ? add(finger(s.t, s.f[s.t])[3], [0.03, -0.1, 0.1]) : s.t, q = [...s.f.flat(), ...t];
  numbers.set(name, q); return q;
}
export function anchor(name, q) {
  const j = joints(q), fixed = { wrist: [0, 0, 0], palm: [0, 0.58, 0.24], back: [0, 0.62, -0.2], edge: [-0.44, 0.62, 0], side: [0.44, 0.75, 0], heel: [0, 0.05, 0.16], knuckles: [0, 1.05, 0.3] };
  if (fixed[name]) return fixed[name];
  return { index: j[0][3], tip: j[1][3], ring: j[2][3], little: j[3][3], thumb: j[4][3], tips: mix(j[0][3], j[1][3], 0.5), all: mix(j[1][3], j[2][3], 0.5) }[name];
}

const DIR = { up: [0, 1, 0], down: [0, -1, 0], out: [0, 0, 1], in: [0, 0, -1], left: [1, 0, 0], right: [-1, 0, 0] };
/** "up-left" and so on, from the signer's side. The first word counts most. */
export const dir = (s) => unit(s.split('-').reduce((a, w, n) => add(a, DIR[w], n ? 0.62 : 1), [0, 0, 0]));

export const PLACES = {
  forehead: [-0.2, 2.72, 1.02], temple: [-0.78, 2.5, 0.7], brow: [0, 2.5, 1.06], eyes: [-0.12, 2.16, 1.2], eye: [-0.36, 2.12, 1.1], nose: [0, 1.86, 1.28], cheek: [-0.62, 1.62, 0.82], ear: [-0.92, 2.0, 0.2],
  mouth: [0, 1.4, 1.14], chin: [0, 0.98, 1.08], under: [0, 0.8, 0.92], jaw: [-0.6, 1.2, 0.72], neck: [0, 0.35, 0.75], chest: [0, -1.1, 1.2], heart: [0.3, -1.1, 1.2], upchest: [0, -0.6, 1.1],
  rchest: [-0.75, -0.85, 1.1], lchest: [0.75, -0.85, 1.1], rshoulder: [-1.35, -0.25, 0.85], lshoulder: [1.35, -0.25, 0.85], belly: [0, -2.7, 1.25], hip: [-0.9, -3.2, 1.2],
  space: [-0.9, -1.5, 2.5], mid: [0, -1.4, 2.5], high: [-1.4, 0.5, 2.1], far: [-0.7, -0.9, 3.3], spell: [-1.75, -0.35, 1.8], lspace: [0.9, -1.5, 2.5], base: [0.35, -1.75, 2.3],
};

// ---------- turning ----------
/** Rows are where the hand's own x, y and z point. For a left hand x is still the thumb side. */
export function frame(fingers, palm, left) {
  const y = unit(fingers); let z = add(palm, y, -dot(palm, y)); if (len(z) < 1e-3) z = cross(y, [1, 0.01, 0]);
  z = unit(z); const x = cross(y, z);
  return [left ? x.map((v) => -v) : x, y, z];
}
export const put = (R, at, p, k = HAND) => [0, 1, 2].map((n) => at[n] + k * (R[0][n] * p[0] + R[1][n] * p[1] + R[2][n] * p[2]));
/** Between two hand directions along the shortest turn. */
export function turn(A, B, t, left) {
  const S = left ? -1 : 1, a = quat([A[0].map((v) => v * S), A[1], A[2]]), b = quat([B[0].map((v) => v * S), B[1], B[2]]);
  let d = a.reduce((s, v, n) => s + v * b[n], 0); const g = d < 0 ? -1 : 1; d = Math.abs(d);
  let p = 1 - t, q = t; if (d < 0.9995) { const w = Math.acos(d), s = Math.sin(w); p = Math.sin((1 - t) * w) / s; q = Math.sin(t * w) / s; }
  const c = a.map((v, n) => v * p + b[n] * q * g), l = Math.hypot(...c), [x, y, z, w] = c.map((v) => v / l);
  const R = [[1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)], [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)], [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]];
  return [R[0].map((v) => v * S), R[1], R[2]];
}
function quat([X, Y, Z]) {
  const t = X[0] + Y[1] + Z[2];
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; return [(Y[2] - Z[1]) / s, (Z[0] - X[2]) / s, (X[1] - Y[0]) / s, s / 4]; }
  if (X[0] > Y[1] && X[0] > Z[2]) { const s = Math.sqrt(1 + X[0] - Y[1] - Z[2]) * 2; return [s / 4, (Y[0] + X[1]) / s, (Z[0] + X[2]) / s, (Y[2] - Z[1]) / s]; }
  if (Y[1] > Z[2]) { const s = Math.sqrt(1 + Y[1] - X[0] - Z[2]) * 2; return [(Y[0] + X[1]) / s, s / 4, (Z[1] + Y[2]) / s, (Z[0] - X[2]) / s]; }
  const s = Math.sqrt(1 + Z[2] - X[0] - Y[1]) * 2; return [(Z[0] + X[2]) / s, (Z[1] + Y[2]) / s, s / 4, (X[1] - Y[0]) / s];
}
