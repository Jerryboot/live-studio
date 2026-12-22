// Remembers how a person looks (clothes, headwear, skin tone, face pattern), so they can be found again after a camera cut.
// This compares looks, it does not identify anyone, and nothing leaves this PC.
const BINS = 20; // 12 colours, 4 pale or dark versions, 4 greys
/** Colour make-up of a part of the picture. px has 4 bytes a pixel, r and b are the places of red and blue. */
function colours(px, W, H, off, stride, r, b, x0, y0, x1, y1) {
  x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0); x1 = Math.min(W, x1 | 0); y1 = Math.min(H, y1 | 0);
  const out = new Float32Array(BINS), sx = Math.max(1, (x1 - x0) / 24 | 0), sy = Math.max(1, (y1 - y0) / 24 | 0); let n = 0;
  for (let y = y0; y < y1; y += sy) for (let x = x0; x < x1; x += sx) {
    const p = off + y * stride + x * 4, R = px[p + r], G = px[p + 1], B = px[p + b], hi = Math.max(R, G, B), d = hi - Math.min(R, G, B), sat = hi ? d / hi : 0;
    const col = Math.max(0, Math.min(1, (sat - 0.15) / 0.25)) * Math.min(1, hi / 60);
    if (col > 0) { let h = d ? (hi === R ? (G - B) / d + 6 : hi === G ? (B - R) / d + 2 : (R - G) / d + 4) % 6 * 2 : 0; const a = Math.floor(h) % 12, f = h - Math.floor(h); out[a] += col * (1 - f); out[(a + 1) % 12] += col * f; }
    const g = Math.min(2.999, hi / 85), a = Math.floor(g), f = g - a; out[16 + a] += (1 - col) * (1 - f); out[17 + a] += (1 - col) * f;
    n++;
  }
  if (n < 12) return null;
  for (let i = 0; i < BINS; i++) out[i] = Math.sqrt(out[i] / n);
  return out;
}
/** Pattern of the face: which pixels are brighter than their neighbours, in 4 x 4 parts. Lighting changes matter little. */
function pattern(grey, W, H, b) {
  const N = 50, g = new Float32Array(N * N), x0 = b.x - b.w * 0.42, y0 = b.y - b.h * 0.42, kx = b.w * 0.84 / N, ky = b.h * 0.84 / N;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const X = Math.max(0, Math.min(W - 1.001, x0 + x * kx)), Y = Math.max(0, Math.min(H - 1.001, y0 + y * ky)), a = X | 0, c = Y | 0, f = X - a, e = Y - c, i = c * W + a;
    g[y * N + x] = (grey[i] * (1 - f) + grey[i + 1] * f) * (1 - e) + (grey[i + W] * (1 - f) + grey[i + W + 1] * f) * e;
  }
  const out = new Float32Array(16 * 16), D = 2;
  for (let y = D; y < N - D; y++) for (let x = D; x < N - D; x++) {
    const i = y * N + x, m = g[i], k = (g[i - D] > m ? 1 : 0) | (g[i + D] > m ? 2 : 0) | (g[i - D * N] > m ? 4 : 0) | (g[i + D * N] > m ? 8 : 0);
    out[((y - D) * 4 / (N - 2 * D) | 0) * 64 + ((x - D) * 4 / (N - 2 * D) | 0) * 16 + k]++;
  }
  for (let c = 0; c < 256; c += 16) { let s = 0; for (let k = 0; k < 16; k++) s += out[c + k]; for (let k = 0; k < 16; k++) out[c + k] = Math.sqrt(out[c + k] / s); }
  return out;
}
/** The look of the person whose face is at b (middle and size, in pixels). */
export function lookOf(im, b) {
  const { px, grey, W, H, off, stride, r, b: bl } = im, C = (x0, y0, x1, y1) => colours(px, W, H, off, stride, r, bl, b.x + x0 * b.w, b.y + y0 * b.h, b.x + x1 * b.w, b.y + y1 * b.h);
  return { top: C(-0.45, -1.05, 0.45, -0.45), skin: C(-0.28, -0.2, 0.28, 0.35), body: C(-0.75, 0.95, 0.75, 2.3), face: pattern(grey, W, H, b) };
}
const dot = (a, b, k = 1) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s / k; };
/** How alike two looks are, 0 to 1. Clothes and headwear count most. */
export function alike(a, b) {
  let s = 0, n = 0;
  const add = (v, w) => { s += v * w; n += w; };
  if (a.top && b.top) add(dot(a.top, b.top), 0.35);
  if (a.skin && b.skin) add(dot(a.skin, b.skin), 0.1);
  if (a.body && b.body) add(dot(a.body, b.body), 0.35);
  add(Math.max(0, (dot(a.face, b.face, 16) - 0.8) / 0.2), 0.2);
  return s / n;
}