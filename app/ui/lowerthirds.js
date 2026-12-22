// Lower-third library. Everything is drawn in a 1920x1080 space, so it stays sharp in 4K.
// Text stays inside the title-safe area (5% from every edge).
// Each template: draw(c, p, k) where k runs 0 (hidden) to 1 (fully on screen).

const UI = '"Segoe UI Variable Display","Segoe UI",sans-serif';
const COND = 'Bahnschrift,"Arial Narrow","Segoe UI",sans-serif';
const SERIF = 'Georgia,"Times New Roman",serif';
// The stage graphics are laid out on. Wide is 1920x1080; tall (vertical video) is 900x1600.
let L, R, BOTTOM, FW, MID, DY, tall; // safe left, safe right, lowest edge of graphics, full width, centre, shift for centred titles
function stage(v) { tall = v; [L, R, BOTTOM, FW, MID, DY] = v ? [45, 855, 1280, 900, 450, 260] : [96, 1824, 1000, 1920, 960, 0]; }
stage(false);
const DARK = '#11141a';

// ---------- helpers ----------
const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (v) => 1 - (1 - clamp(v)) ** 3;
/** Part of the animation: starts at a, ends at b. */
const part = (k, a, b) => ease((k - a) / (b - a));
const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const alpha = (h, a) => `rgba(${rgb(h).join(',')},${a})`;
/** Black or white text, whichever reads better on the chosen colour. */
const on = (h) => { const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#101216' : '#ffffff'; };
/** Prepares text: shrinks long lines to fit and measures them. */
function T(c, s, weight, size, font, max = 1400) {
  s = String(s || '');
  if (tall && max !== R - L) max = max >= 900 ? 535 : Math.min(max, 170); // a vertical frame has less room
  c.font = `${weight} ${size}px ${font}`;
  let w = c.measureText(s).width;
  if (w > max) { size = Math.max(size * 0.55, size * max / w); c.font = `${weight} ${size}px ${font}`; w = Math.min(max, c.measureText(s).width); }
  return { s, w, font: c.font, max };
}
function put(c, t, x, y, color, align = 'left') { c.font = t.font; c.fillStyle = color; c.textAlign = align; c.fillText(t.s, x, y, t.max); }
const place = (p, w) => (p.pos === 'center' ? MID - w / 2 : p.pos === 'right' ? R - w : L);
function rect(c, x, y, w, h, color, r = 0) { c.fillStyle = color; c.beginPath(); r ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); c.fill(); }
/** Draws inside a box that opens from the side the graphic sits on. */
function wipe(c, p, x, y, w, h, k, fn) {
  if (k <= 0) return;
  const v = w * k, x0 = p.pos === 'right' ? x + w - v : p.pos === 'center' ? x + (w - v) / 2 : x;
  c.save(); c.beginPath(); c.rect(x0, y, v, h); c.clip(); fn(); c.restore();
}
function rise(c, y, h, k, fn) { if (k <= 0) return; c.save(); c.beginPath(); c.rect(0, y, FW, h); c.clip(); c.translate(0, (1 - k) * h); fn(); c.restore(); }
function fade(c, k, fn) { if (k <= 0) return; c.save(); c.globalAlpha *= k; fn(); c.restore(); }
function slant(c, x, y, w, h, color, s = 0.28) { const d = h * s; c.fillStyle = color; c.beginPath(); c.moveTo(x + d, y); c.lineTo(x + w + d, y); c.lineTo(x + w, y + h); c.lineTo(x, y + h); c.fill(); }
const initials = (s) => String(s || '').trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] || '').join('').toUpperCase();
function wrap(c, s, max) {
  const out = []; let line = '';
  for (const w of String(s || '').split(/\s+/)) { const t = line ? line + ' ' + w : w; if (c.measureText(t).width > max && line) { out.push(line); line = w; } else line = t; }
  return line ? [...out, line] : out;
}

// ---------- templates ----------
export const CATEGORIES = { news: 'News', business: 'Business', sports: 'Sports', church: 'Church & events', social: 'Social & creators', simple: 'Simple' };

export const THIRDS = {
  // --- News ---
  'news-classic': { label: 'News classic', cat: 'news', tag: 'LIVE', c1: '#c8102e', c2: '#ffffff', draw(c, p, k) {
    const a = T(c, p.line1, 700, 60, UI), b = T(c, p.line2, 600, 34, UI), g = T(c, p.tag, 700, 28, UI, 500);
    const w = Math.max(a.w, b.w, 420) + 72, x = place(p, w), y = BOTTOM - 156;
    if (p.tag) rise(c, y - 46, 46, part(k, 0.5, 0.9), () => { rect(c, x, y - 46, g.w + 40, 46, p.c1); put(c, g, x + 20, y - 13, on(p.c1)); });
    wipe(c, p, x, y, w, 96, part(k, 0, 0.6), () => { rect(c, x, y, w, 96, p.c2); put(c, a, x + 36, y + 70, on(p.c2)); });
    wipe(c, p, x, y + 96, w, 60, part(k, 0.2, 0.8), () => { rect(c, x, y + 96, w, 60, p.c1); put(c, b, x + 36, y + 138, on(p.c1)); });
  } },
  breaking: { label: 'Breaking news', cat: 'news', tag: 'BREAKING NEWS', wide: true, c1: '#d0021b', c2: '#ffffff', draw(c, p, k) {
    const a = T(c, p.line1, 800, 72, COND, R - L), b = T(c, p.line2, 500, 38, UI, R - L), g = T(c, p.tag, 800, 40, COND, 900), y = BOTTOM - 200;
    wipe(c, { pos: 'left' }, 0, y - 64, L + g.w + 44, 64, part(k, 0, 0.45), () => { rect(c, 0, y - 64, L + g.w + 44, 64, p.c1); put(c, g, L, y - 18, on(p.c1)); });
    wipe(c, { pos: 'left' }, 0, y, FW, 122, part(k, 0.15, 0.75), () => { rect(c, 0, y, FW, 122, p.c2); put(c, a, L, y + 86, on(p.c2)); });
    wipe(c, { pos: 'left' }, 0, y + 122, FW, 78, part(k, 0.35, 1), () => { rect(c, 0, y + 122, FW, 78, DARK); put(c, b, L, y + 174, '#fff'); });
  } },
  'news-split': { label: 'Reporter and place', cat: 'news', tag: 'LONDON', c1: '#0b5cad', c2: '#11141a', draw(c, p, k) {
    const a = T(c, p.line1, 700, 56, UI), b = T(c, p.line2, 400, 34, UI), g = T(c, p.tag, 700, 34, UI, 460);
    const gw = p.tag ? g.w + 60 : 16, w = gw + Math.max(a.w, b.w) + 72, x = place(p, w), y = BOTTOM - 140;
    wipe(c, p, x, y, w, 140, part(k, 0, 0.7), () => { rect(c, x, y, w, 140, alpha(p.c2, 0.94)); rect(c, x, y, gw, 140, p.c1); if (p.tag) put(c, g, x + gw / 2, y + 82, on(p.c1), 'center'); });
    fade(c, part(k, 0.5, 1), () => { put(c, a, x + gw + 36, y + 66, on(p.c2)); put(c, b, x + gw + 36, y + 114, on(p.c2)); });
  } },
  bulletin: { label: 'Bulletin with clock', cat: 'news', wide: true, c1: '#e0a100', c2: '#0d2340', draw(c, p, k) {
    const a = T(c, p.line1, 700, 60, UI, 1400), b = T(c, p.line2, 400, 34, UI, 1400), y = BOTTOM - 140;
    const t = T(c, new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), 700, 54, COND, 260);
    rise(c, y, 140, part(k, 0, 0.7), () => { rect(c, 0, y, FW, 140, alpha(p.c2, 0.95)); rect(c, tall ? FW - 235 : 1580, y, 340, 140, p.c1); put(c, t, R, y + 89, on(p.c1), 'right'); });
    wipe(c, { pos: 'left' }, 0, y - 8, FW, 8, part(k, 0.3, 1), () => rect(c, 0, y - 8, FW, 8, p.c1));
    fade(c, part(k, 0.5, 1), () => { put(c, a, L, y + 68, on(p.c2)); put(c, b, L, y + 114, on(p.c2)); });
  } },

  // --- Business ---
  bar: { label: 'Accent bar', cat: 'business', c1: '#e5484d', c2: '#0a0c10', draw(c, p, k) {
    const a = T(c, p.line1, 700, 64, UI), b = T(c, p.line2, 400, 36, UI), h = p.line2 ? 164 : 116, w = Math.max(a.w, b.w) + 96, x = place(p, w), y = BOTTOM - h;
    rise(c, y, h, part(k, 0, 0.4), () => rect(c, x, y, 14, h, p.c1));
    wipe(c, { pos: 'left' }, x + 14, y, w - 14, h, part(k, 0.25, 1), () => { rect(c, x + 14, y, w - 14, h, alpha(p.c2, 0.9)); put(c, a, x + 50, y + 78, on(p.c2)); put(c, b, x + 50, y + 130, on(p.c2)); });
  } },
  card: { label: 'Card with initials', cat: 'business', c1: '#1f6feb', c2: '#ffffff', draw(c, p, k) {
    const a = T(c, p.line1, 700, 54, UI), b = T(c, p.line2, 400, 34, UI), h = 150, w = h + Math.max(a.w, b.w) + 80, x = place(p, w), y = BOTTOM - h;
    fade(c, part(k, 0, 0.6), () => {
      c.translate(0, (1 - part(k, 0, 1)) * 60);
      c.save(); c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = 30; c.shadowOffsetY = 8; rect(c, x, y, w, h, p.c2, 16); c.restore();
      c.save(); c.beginPath(); c.roundRect(x, y, w, h, 16); c.clip(); rect(c, x, y, h, h, p.c1); c.restore();
      put(c, T(c, initials(p.line1), 700, 62, UI, 120), x + h / 2, y + 97, on(p.c1), 'center');
      put(c, a, x + h + 36, y + 70, on(p.c2)); put(c, b, x + h + 36, y + 118, on(p.c2));
    });
  } },
  underline: { label: 'Drawn underline', cat: 'business', c1: '#00a389', c2: '#ffffff', draw(c, p, k) {
    const a = T(c, p.line1, 700, 68, UI), b = T(c, p.line2, 400, 38, UI), w = Math.max(a.w, b.w), x = place(p, w), y = BOTTOM - 150;
    c.shadowColor = 'rgba(0,0,0,.75)'; c.shadowBlur = 14;
    rise(c, y - 10, 92, part(k, 0.25, 0.8), () => put(c, a, x, y + 62, p.c2));
    wipe(c, p, x, y + 84, w, 6, part(k, 0, 0.5), () => rect(c, x, y + 84, w, 6, p.c1));
    fade(c, part(k, 0.6, 1), () => put(c, b, x, y + 136, p.c2));
  } },
  duo: { label: 'Two-tone corporate', cat: 'business', c1: '#12355b', c2: '#f2f4f7', draw(c, p, k) {
    const a = T(c, p.line1, 600, 54, UI), b = T(c, p.line2, 400, 34, UI), w1 = a.w + 72, w2 = b.w + 72, w = Math.max(w1, w2), x = place(p, w), y = BOTTOM - 150;
    const at = (v) => (p.pos === 'right' ? x + w - v : p.pos === 'center' ? x + (w - v) / 2 : x);
    wipe(c, p, at(w1), y, w1, 90, part(k, 0, 0.65), () => { rect(c, at(w1), y, w1, 90, p.c1); put(c, a, at(w1) + 36, y + 64, on(p.c1)); });
    if (p.line2) wipe(c, p, at(w2), y + 90, w2, 60, part(k, 0.3, 1), () => { rect(c, at(w2), y + 90, w2, 60, p.c2); put(c, b, at(w2) + 36, y + 131, on(p.c2)); });
  } },

  // --- Sports ---
  slant: { label: 'Slanted', cat: 'sports', c1: '#e4002b', c2: '#11141a', draw(c, p, k) {
    const a = T(c, String(p.line1).toUpperCase(), 700, 72, COND), b = T(c, String(p.line2).toUpperCase(), 600, 38, COND), w1 = a.w + 90, w2 = b.w + 90, w = Math.max(w1, w2 + 40) + 34, x = place(p, w), y = BOTTOM - 164;
    c.save(); c.translate((1 - part(k, 0, 0.7)) * (p.pos === 'right' ? 1900 : -1900), 0); slant(c, x, y, w1, 104, p.c1); put(c, a, x + 60, y + 77, on(p.c1)); c.restore();
    if (p.line2) { c.save(); c.translate((1 - part(k, 0.2, 1)) * (p.pos === 'right' ? 1900 : -1900), 0); slant(c, x + 14, y + 104, w2, 60, p.c2); put(c, b, x + 62, y + 148, on(p.c2)); c.restore(); }
  } },
  player: { label: 'Player number', cat: 'sports', tag: '10', c1: '#ffc400', c2: '#0b2a5b', draw(c, p, k) {
    const a = T(c, String(p.line1).toUpperCase(), 700, 68, COND), b = T(c, String(p.line2).toUpperCase(), 500, 36, COND), g = T(c, p.tag, 700, 108, COND, 300);
    const gw = p.tag ? Math.max(150, g.w + 60) : 24, w = gw + Math.max(a.w, b.w) + 130, x = place(p, w), y = BOTTOM - 150;
    wipe(c, { pos: 'left' }, x + gw - 10, y, w - gw + 10, 150, part(k, 0.25, 1), () => { slant(c, x + gw, y, w - gw - 42, 150, alpha(p.c2, 0.96)); put(c, a, x + gw + 62, y + 74, on(p.c2)); put(c, b, x + gw + 56, y + 122, on(p.c2)); });
    rise(c, y, 150, part(k, 0, 0.5), () => { slant(c, x, y, gw, 150, p.c1); if (p.tag) put(c, g, x + gw / 2 + 21, y + 113, on(p.c1), 'center'); });
  } },
  stripes: { label: 'Speed stripes', cat: 'sports', c1: '#00a651', c2: '#ffffff', draw(c, p, k) {
    const a = T(c, String(p.line1).toUpperCase(), 700, 66, COND), b = T(c, String(p.line2).toUpperCase(), 500, 36, COND), w = Math.max(a.w, b.w) + 260, x = place(p, w), y = BOTTOM - 146;
    [0, 1, 2].forEach((n) => { const e = part(k, n * 0.1, 0.5 + n * 0.1); c.save(); c.translate(0, (1 - e) * 260); fade(c, e, () => slant(c, x + n * 34, y, 20, 146, n === 1 ? p.c2 : p.c1)); c.restore(); });
    wipe(c, { pos: 'left' }, x + 100, y, w - 100, 146, part(k, 0.35, 1), () => { slant(c, x + 104, y, w - 146, 146, alpha(DARK, 0.94)); put(c, a, x + 170, y + 72, '#fff'); put(c, b, x + 164, y + 120, '#fff'); });
  } },

  // --- Church & events ---
  elegant: { label: 'Elegant serif', cat: 'church', c1: '#d4af37', c2: '#ffffff', draw(c, p, k) {
    const a = T(c, p.line1, 400, 66, SERIF), b = T(c, p.line2, 'italic 400', 36, SERIF), w = Math.max(a.w, b.w) + 120, x = place(p, w), y = BOTTOM - 180, m = x + w / 2;
    c.shadowColor = 'rgba(0,0,0,.8)'; c.shadowBlur = 16;
    for (const yy of [y, y + 176]) wipe(c, { pos: 'center' }, x, yy, w, 4, part(k, 0, 0.6), () => rect(c, x, yy, w, 3, p.c1));
    fade(c, part(k, 0.35, 0.9), () => { put(c, a, m, y + 88, p.c2, 'center'); put(c, b, m, y + 144, p.c1, 'center'); });
  } },
  scripture: { label: 'Scripture or quote', cat: 'church', wide: true, long: true, c1: '#d4af37', c2: '#0d1424', draw(c, p, k) {
    let size = 50, lines;
    do { c.font = `400 ${size}px ${SERIF}`; lines = wrap(c, p.line1, R - L - 228 + (tall ? 90 : 0)); size -= 3; } while (lines.length > (tall ? 9 : 4) && size > 26);
    lines = lines.slice(0, tall ? 12 : 6);
    const f = c.font, lh = (size + 3) * 1.32, h = lines.length * lh + (p.line2 ? 70 : 0) + 64, y = BOTTOM - h;
    fade(c, part(k, 0, 0.6), () => {
      rect(c, L, y, R - L, h, alpha(p.c2, 0.86), 14); rect(c, L + 40, y + 34, 5, h - 68, p.c1);
      lines.forEach((s, n) => fade(c, part(k, 0.2 + n * 0.1, 0.6 + n * 0.1), () => { c.font = f; c.fillStyle = on(p.c2); c.textAlign = 'left'; c.fillText(s, L + 84, y + 32 + lh * (n + 0.78), R - L - 168 + (tall ? 60 : 0)); }));
      put(c, T(c, p.line2, 700, 36, SERIF, 1500), L + 84, y + h - 36, p.c1);
    });
  } },
  ribbon: { label: 'Soft gradient', cat: 'church', c1: '#5b2a86', c2: '#c06c84', draw(c, p, k) {
    const a = T(c, p.line1, 600, 60, UI), b = T(c, p.line2, 400, 36, UI), w = Math.max(a.w, b.w) + 320, right = p.pos === 'right', mid = p.pos === 'center';
    const x = mid ? MID - w / 2 : right ? FW - w - 0 : 0, y = BOTTOM - 150, tx = mid ? MID : right ? R : L, al = mid ? 'center' : right ? 'right' : 'left';
    const g = c.createLinearGradient(x, 0, x + w, 0);
    if (mid) { g.addColorStop(0, alpha(p.c1, 0)); g.addColorStop(0.25, alpha(p.c1, 0.95)); g.addColorStop(0.75, alpha(p.c2, 0.95)); g.addColorStop(1, alpha(p.c2, 0)); }
    else if (right) { g.addColorStop(0, alpha(p.c2, 0)); g.addColorStop(0.35, alpha(p.c2, 0.95)); g.addColorStop(1, p.c1); }
    else { g.addColorStop(0, p.c1); g.addColorStop(0.65, alpha(p.c2, 0.95)); g.addColorStop(1, alpha(p.c2, 0)); }
    wipe(c, p, x, y, w, 150, part(k, 0, 0.8), () => rect(c, x, y, w, 150, g));
    fade(c, part(k, 0.4, 1), () => { c.shadowColor = 'rgba(0,0,0,.5)'; c.shadowBlur = 8; put(c, a, tx, y + 72, '#fff', al); put(c, b, tx, y + 120, '#fff', al); });
  } },

  // --- Social & creators ---
  handle: { label: 'Social handle', cat: 'social', noLine2: true, tag: '@yourname', c1: '#7c3aed', c2: '#ffffff', draw(c, p, k) {
    const a = T(c, p.line1, 700, 50, UI), b = T(c, p.tag || p.line2, 500, 34, UI), h = 130, w = h + Math.max(a.w, b.w) + 80, x = place(p, w), y = BOTTOM - h;
    const o = h + (w - h) * part(k, 0.3, 1), x0 = p.pos === 'right' ? x + w - o : p.pos === 'center' ? x + (w - o) / 2 : x;
    fade(c, part(k, 0, 0.25), () => {
      c.save(); c.beginPath(); c.roundRect(x0, y, o, h, h / 2); c.clip();
      rect(c, x0, y, o, h, p.c2); put(c, a, x0 + h + 14, y + 62, on(p.c2)); put(c, b, x0 + h + 14, y + 106, on(p.c2)); c.restore();
      c.fillStyle = p.c1; c.beginPath(); c.arc(x0 + h / 2, y + h / 2, (h / 2 - 9) * part(k, 0, 0.35), 0, 7); c.fill();
      fade(c, part(k, 0.2, 0.5), () => put(c, T(c, initials(p.line1), 700, 46, UI, 90), x0 + h / 2, y + h / 2 + 16, on(p.c1), 'center'));
    });
  } },
  neon: { label: 'Neon outline', cat: 'social', c1: '#ff2bd6', c2: '#22e0ff', draw(c, p, k) {
    const a = T(c, p.line1, 700, 58, UI), b = T(c, p.line2, 500, 34, UI), w = Math.max(a.w, b.w) + 96, h = 150, x = place(p, w), y = BOTTOM - h;
    fade(c, part(k, 0, 0.4), () => rect(c, x, y, w, h, 'rgba(8,8,18,.82)', 18));
    const g = c.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, p.c1); g.addColorStop(1, p.c2);
    const len = 2 * (w + h); c.save(); c.strokeStyle = g; c.lineWidth = 5; c.shadowColor = p.c1; c.shadowBlur = 22; c.setLineDash([len * part(k, 0, 1), len]);
    if (k > 0) { c.beginPath(); c.roundRect(x, y, w, h, 18); c.stroke(); } c.restore();
    fade(c, part(k, 0.45, 1), () => { put(c, a, x + 48, y + 72, '#fff'); put(c, b, x + 48, y + 120, p.c2); });
  } },
  gradient: { label: 'Gradient pill', cat: 'social', c1: '#ff5f6d', c2: '#ffc371', draw(c, p, k) {
    const a = T(c, p.line1, 800, 56, UI), b = T(c, p.line2, 500, 34, UI), h = 144, w = Math.max(a.w, b.w) + 130, x = place(p, w), y = BOTTOM - h, e = part(k, 0, 0.8), s = 0.7 + 0.3 * e;
    fade(c, e, () => { c.translate(x + w / 2, y + h / 2); c.scale(s, s); c.translate(-x - w / 2, -y - h / 2);
      const g = c.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, p.c1); g.addColorStop(1, p.c2); rect(c, x, y, w, h, g, h / 2);
      const t = on(p.c2) === on(p.c1) ? on(p.c1) : '#101216'; put(c, a, x + w / 2, y + 68, t, 'center'); put(c, b, x + w / 2, y + 114, t, 'center'); });
  } },

  // --- Simple ---
  plain: { label: 'Text only', cat: 'simple', c1: '#ffffff', c2: '#ffffff', draw(c, p, k) {
    const a = T(c, p.line1, 700, 64, UI), b = T(c, p.line2, 400, 36, UI), x = place(p, Math.max(a.w, b.w)), y = BOTTOM - 150;
    c.shadowColor = 'rgba(0,0,0,.85)'; c.shadowBlur = 16;
    fade(c, part(k, 0, 0.7), () => put(c, a, x, y + 72, p.c1)); fade(c, part(k, 0.3, 1), () => put(c, b, x, y + 126, p.c2));
  } },
  glass: { label: 'Glass panel', cat: 'simple', c1: '#ffffff', c2: '#0a0f1a', draw(c, p, k) {
    const a = T(c, p.line1, 600, 58, UI), b = T(c, p.line2, 400, 34, UI), h = 148, w = Math.max(a.w, b.w) + 96, x = place(p, w), y = BOTTOM - h;
    fade(c, part(k, 0, 0.8), () => { c.translate(0, (1 - part(k, 0, 1)) * 40); rect(c, x, y, w, h, alpha(p.c2, 0.62), 22); c.strokeStyle = alpha(p.c1, 0.45); c.lineWidth = 2; c.stroke(); put(c, a, x + 48, y + 72, p.c1); put(c, b, x + 48, y + 118, p.c1); });
  } },
  tight: { label: 'Highlighted lines', cat: 'simple', c1: '#ffe14d', c2: '#11141a', draw(c, p, k) {
    const a = T(c, p.line1, 800, 58, UI), b = T(c, p.line2, 500, 34, UI), w1 = a.w + 40, w2 = b.w + 40, w = Math.max(w1, w2), x = place(p, w), y = BOTTOM - 146;
    const at = (v) => (p.pos === 'right' ? x + w - v : p.pos === 'center' ? x + (w - v) / 2 : x);
    wipe(c, p, at(w1), y, w1, 84, part(k, 0, 0.6), () => { rect(c, at(w1), y, w1, 84, p.c1); put(c, a, at(w1) + 20, y + 62, on(p.c1)); });
    if (p.line2) wipe(c, p, at(w2), y + 92, w2, 54, part(k, 0.3, 1), () => { rect(c, at(w2), y + 92, w2, 54, p.c2); put(c, b, at(w2) + 20, y + 130, on(p.c2)); });
  } },
  pill: { label: 'Solid block', cat: 'simple', c1: '#e5484d', c2: '#ffffff', draw(c, p, k) {
    const a = T(c, p.line1, 700, 62, UI), b = T(c, p.line2, 400, 36, UI), h = p.line2 ? 160 : 112, w = Math.max(a.w, b.w) + 96, x = place(p, w), y = BOTTOM - h;
    wipe(c, p, x, y, w, h, part(k, 0, 0.8), () => { rect(c, x, y, w, h, p.c1, 28); put(c, a, x + 48, y + 76, on(p.c1)); put(c, b, x + 48, y + 128, on(p.c1)); });
  } },
  full: { label: 'Full-width title', cat: 'simple', wide: true, c1: '#e5484d', c2: '#0a0c10', draw(c, p, k) {
    fade(c, part(k, 0, 0.6), () => { rect(c, 0, 380 + DY, FW, 320, alpha(p.c2, 0.74)); put(c, T(c, p.line1, 700, 110, UI, R - L), MID, 520 + DY, on(p.c2), 'center'); put(c, T(c, p.line2, 400, 48, UI, R - L), MID, 605 + DY, on(p.c2), 'center'); });
    wipe(c, { pos: 'center' }, MID - 100, 640 + DY, 200, 6, part(k, 0.4, 1), () => rect(c, MID - 100, 640 + DY, 200, 6, p.c1));
  } },
};

export const ANIMATIONS = { template: 'Made for this style', fade: 'Fade', up: 'Slide up', none: 'None' };

/** Titles saved before the library existed have one colour called "accent". */
export function upgradeTitle(p) {
  if (!THIRDS[p.style]) p.style = 'bar';
  const t = THIRDS[p.style];
  p.c1 ||= p.accent && p.style !== 'plain' ? p.accent : t.c1; p.c2 ||= t.c2;
  p.tag ??= t.tag || ''; p.anim ||= 'template'; p.size ||= 100;
  delete p.accent;
  return p;
}
/** Applies a style and its colours, keeping the words already typed. */
export function applyStyle(p, id) {
  const old = THIRDS[p.style], t = THIRDS[id];
  if (!p.tag || p.tag === old?.tag) p.tag = t.tag || '';
  return Object.assign(p, { style: id, c1: t.c1, c2: t.c2 });
}

export function drawThird(c, p, prog = 1, vertical = false) {
  stage(vertical);
  const t = THIRDS[p.style] || THIRDS.bar;
  if (prog <= 0) return;
  c.save();
  const s = t.wide ? 1 : Math.min(tall ? 1 : 9, (p.size || 100) / 100);
  if (s !== 1) { const ax = p.pos === 'center' ? MID : p.pos === 'right' ? R : L; c.translate(ax, BOTTOM); c.scale(s, s); c.translate(-ax, -BOTTOM); }
  let k = prog;
  if (p.anim === 'none') k = 1;
  else if (p.anim === 'fade' || p.anim === 'up') { const e = ease(prog); c.globalAlpha *= e; if (p.anim === 'up') c.translate(0, (1 - e) * 220); k = 1; }
  t.draw(c, p, k);
  c.restore();
}
