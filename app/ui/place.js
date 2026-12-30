// Moving and resizing layers with the mouse, on a picture of the input they belong to.
import { drawInput, layerXY, pictureBox } from './inputs.js';

const round = (v) => Math.round(v * 10) / 10, MIN = 5, MAX = 400, CORNERS = [[0, 0], [1, 0], [0, 1], [1, 1]];

/**
 * A canvas showing an input, where its layers can be dragged and resized.
 * o.input(): the input. o.active(): number of the chosen layer, or -1. o.choose(n): a layer was clicked.
 * o.get, o.now: the engine's. o.moving(): something moved. o.done(): the mouse was let go.
 */
export function placer(width, o) {
  const cv = Object.assign(document.createElement('canvas'), { className: 'layPrev', width, height: width * 9 / 16, tabIndex: 0 }), c = cv.getContext('2d');
  cv.setAttribute('role', 'application'); cv.setAttribute('aria-label', 'Layer position. Drag to move, drag a corner to resize. Arrow keys move, plus and minus resize.');
  let drag = null;
  const layer = (n) => { const l = o.input()?.layers[n]; return l && l.input && o.get(l.input) ? l : null; };
  /** Where the visible part of a layer is, in percent of the frame: left, top, width, height. */
  const area = (l) => { const [x, y] = layerXY(l), b = pictureBox(o.get(l.input)); return [x + b[0] * l.size, y + b[1] * l.size, b[2] * l.size, b[3] * l.size]; };
  const at = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 100, (e.clientY - r.top) / r.height * 100, 1000 / r.width, 1000 / r.height]; }; // the last two are 10 screen pixels
  const corner = (l, [x, y, dx, dy]) => { const a = area(l); return CORNERS.findIndex(([h, v]) => Math.abs(x - spot(a[0] + a[2] * h)) < dx && Math.abs(y - spot(a[1] + a[3] * v)) < dy); };
  const spot = (v) => Math.min(99, Math.max(1, v)); // a handle past the edge is shown at the edge, so it can still be reached
  const inside = (l, [x, y]) => { const a = area(l); return x >= a[0] && x <= a[0] + a[2] && y >= a[1] && y <= a[1] + a[3]; };
  /** What is under the mouse: the chosen layer first, then the smallest one, so a full-screen title does not get in the way. */
  function under(p) {
    const n = o.active(), l = layer(n);
    if (l) { const k = corner(l, p); if (k >= 0) return { n, k }; if (inside(l, p)) return { n, k: -1 }; }
    const hit = o.input().layers.map((x, m) => m).filter((m) => layer(m)?.on && inside(layer(m), p)).sort((a, b) => { const [p1, q] = [area(layer(a)), area(layer(b))]; return p1[2] * p1[3] - q[2] * q[3] || b - a; })[0];
    return hit === undefined ? null : { n: hit, k: -1 };
  }
  const free = (l) => { if (l.pos !== 'custom') { [l.x, l.y] = layerXY(l); l.pos = 'custom'; } };
  /** Puts the visible part at left, top, keeping some of it in the frame. */
  function put(l, left, top, snap) {
    const b = pictureBox(o.get(l.input)), w = b[2] * l.size, h = b[3] * l.size;
    const near = (v, len) => { for (const t of [0, 50 - len / 2, 100 - len]) if (snap && Math.abs(v - t) < 1) return t; return Math.min(100 - Math.min(8, len / 2), Math.max(Math.min(8, len / 2) - len, v)); };
    l.x = round(near(left, w) - b[0] * l.size); l.y = round(near(top, h) - b[1] * l.size);
  }
  function resize(l, size, from, k) {
    const b = pictureBox(o.get(l.input)), [h, v] = CORNERS[k]; l.size = round(Math.min(MAX, Math.max(MIN, size)));
    const w = b[2] * l.size, t = b[3] * l.size; // the opposite corner stays where it is
    l.x = round((h ? from[0] : from[0] + from[2] - w) - b[0] * l.size); l.y = round((v ? from[1] : from[1] + from[3] - t) - b[1] * l.size);
  }
  const look = (u) => { cv.style.cursor = !u ? 'default' : u.k < 0 ? 'move' : u.k === 0 || u.k === 3 ? 'nwse-resize' : 'nesw-resize'; };
  cv.onpointerdown = (e) => {
    if (e.button) return; const p = at(e), u = under(p); if (!u) return;
    e.preventDefault(); cv.focus({ preventScroll: true }); cv.setPointerCapture(e.pointerId); if (u.n !== o.active()) o.choose(u.n);
    const l = layer(u.n); drag = { ...u, l, p, from: area(l), moved: false }; paint();
  };
  cv.onpointermove = (e) => {
    const p = at(e); if (!drag) return look(under(p));
    const { l, k, from } = drag, dx = p[0] - drag.p[0], dy = p[1] - drag.p[1];
    if (!drag.moved && Math.abs(dx) < p[2] * 0.3 && Math.abs(dy) < p[3] * 0.3) return; // a click is not a move
    drag.moved = true; free(l);
    if (k < 0) put(l, from[0] + dx, from[1] + dy, !e.altKey);
    else { const b = pictureBox(o.get(l.input)), [h, v] = CORNERS[k]; resize(l, Math.max((from[2] + (h ? dx : -dx)) / b[2], (from[3] + (v ? dy : -dy)) / b[3]), from, k); }
    o.moving(); paint();
  };
  const end = () => { if (!drag) return; const m = drag.moved; drag = null; o.done(m); paint(); };
  cv.onpointerup = end; cv.onpointercancel = end; cv.onlostpointercapture = end;
  cv.onkeydown = (e) => {
    const l = layer(o.active()), s = e.shiftKey ? 5 : 0.5, m = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key], z = { '+': 1, '=': 1, '-': -1, _: -1 }[e.key]; if (!l || !(m || z)) return;
    e.preventDefault(); e.stopPropagation(); free(l); const a = area(l);
    if (m) put(l, a[0] + m[0], a[1] + m[1]); else { const b = pictureBox(o.get(l.input)); l.size = round(Math.min(MAX, Math.max(MIN, l.size + z * 2))); put(l, a[0] + (a[2] - b[2] * l.size) / 2, a[1] + (a[3] - b[3] * l.size) / 2); }
    o.moving(); o.done(true, true); paint();
  };
  function paint() {
    const i = o.input(), W = cv.width, H = cv.height; if (!i) return;
    c.fillStyle = '#000'; c.fillRect(0, 0, W, H); drawInput(c, i, W, H, o.get, o.now());
    const l = layer(o.active()); if (!l) return;
    const a = area(l), u = W / (cv.clientWidth || W), [x, y, w, h] = [a[0] / 100 * W, a[1] / 100 * H, a[2] / 100 * W, a[3] / 100 * H];
    c.lineWidth = 4 * u; c.strokeStyle = 'rgba(0,0,0,.55)'; c.strokeRect(x, y, w, h); c.lineWidth = 2 * u; c.strokeStyle = '#4c8dff'; if (!l.on) c.setLineDash([6 * u, 4 * u]); c.strokeRect(x, y, w, h); c.setLineDash([]);
    for (const [q, v] of CORNERS) { const r = 5 * u, X = spot(a[0] + a[2] * q) / 100 * W, Y = spot(a[1] + a[3] * v) / 100 * H; c.fillStyle = '#fff'; c.fillRect(X - r, Y - r, 2 * r, 2 * r); c.lineWidth = 2 * u; c.strokeRect(X - r, Y - r, 2 * r, 2 * r); }
  }
  cv.paint = paint; return cv;
}
