// Inputs: everything that can appear on screen or be heard, and how it is drawn.
import { drawThird, upgradeTitle } from './lowerthirds.js';
import { makeFx } from './sound.js';
import { drawSigner, signerBox } from './signer.js';
import { GRADE, isGraded, process, hasLut } from './grade.js';

/** Texts are written for Windows. On a Mac this swaps in the right words. */
export const os = (t) => (window.studio.mac ? t.replace(/Windows Firewall/g, 'the macOS firewall').replace(/\bWindows\b/g, 'macOS').replace(/\b([Tt]his|[Tt]he) PC\b/g, '$1 Mac') : t);

export const TYPES = {
  camera: { label: 'Camera / capture card', live: true },
  screen: { label: 'Screen or window', live: true },
  media: { label: 'Video, audio or picture file' },
  slides: { label: 'PDF or PowerPoint slides' },
  net: { label: 'Network stream (RTSP, SRT, RTMP, HLS)', live: true },
  ndi: { label: 'NDI source', live: true },
  web: { label: 'Web page', live: true },
  mic: { label: 'Microphone / audio device', live: true },
  title: { label: 'Lower third / title' },
  ticker: { label: 'News ticker' },
  score: { label: 'Scoreboard' },
  timer: { label: 'Clock / countdown' },
  signer: { label: 'Sign language character (ASL)' },
  scene: { label: 'Scene (several inputs together)' },
  color: { label: 'Colour background' },
  test: { label: 'Test pattern' },
  replay: { label: 'Instant replay' },
};

export const DEFAULTS = {
  title: { line1: 'Your name', line2: 'Role or topic', style: 'bar', pos: 'left' },
  ticker: { text: 'Welcome to the live stream   •   Edit this text in Settings', speed: 120, accent: '#e5484d' },
  score: { home: 'HOME', away: 'AWAY', a: 0, b: 0, info: '1st half', homeColor: '#2f6fed', awayColor: '#e5484d' },
  timer: { mode: 'countdown', minutes: 5, label: 'Starting soon', bg: true, fill: 100, file: '', dark: 50, end: 0 },
  signer: { hear: '', spell: true, speed: 100, skin: 'brown', shirt: '#1d2b45', pos: 'right', size: 46, bg: 'none', clear: true, color: '#e6ecf4', label: true },
  scene: { layout: 'pip-br', slots: ['', '', '', ''], gap: 1.5, bg: '#101216' },
  color: { c1: '#14304f', c2: '#0b1220' },
  test: {},
  camera: { label: '', res: '2160', fps: 30 },
  mic: { label: '', clean: true },
  media: { loop: true },
  slides: { file: '', page: 1, auto: 0 },
  net: { url: '', listen: false },
  ndi: { source: '', low: false },
  web: { url: 'https://', w: 1920, h: 1080 },
  screen: { source: '', sys: false },
  replay: {},
};

export const LAYOUTS = {
  'pip-br': { label: 'Small picture, bottom right', r: [[0, 0, 100, 100], [70, 68, 27, 27]] },
  'pip-tr': { label: 'Small picture, top right', r: [[0, 0, 100, 100], [70, 5, 27, 27]] },
  'pip-bl': { label: 'Small picture, bottom left', r: [[0, 0, 100, 100], [3, 68, 27, 27]] },
  side: { label: 'Side by side', r: [[0, 0, 50, 100], [50, 0, 50, 100]] },
  'side-7030': { label: 'Large left, small right', r: [[0, 0, 70, 100], [70, 0, 30, 100]] },
  stack3: { label: 'One large, two small', r: [[0, 0, 66.67, 100], [66.67, 0, 33.33, 50], [66.67, 50, 33.33, 50]] },
  three: { label: 'Three columns', r: [[0, 0, 33.33, 100], [33.33, 0, 33.34, 100], [66.67, 0, 33.33, 100]] },
  quad: { label: 'Four squares', r: [[0, 0, 50, 50], [50, 0, 50, 50], [0, 50, 50, 50], [50, 50, 50, 50]] },
};

const FONT = '"Segoe UI Variable Display","Segoe UI",sans-serif';

// ---------- layers: other inputs shown on top of this one ----------
export const LAYERS = 15;
export const LAYER_POS = { full: 'Full screen', br: 'Bottom right', bl: 'Bottom left', tr: 'Top right', tl: 'Top left', center: 'Centre', custom: 'Custom' };
/** Top-left corner of a layer, in percent of the frame. */
export function layerXY(l) {
  const far = 96 - l.size;
  return { full: [0, 0], tl: [4, 4], tr: [far, 4], bl: [4, far], br: [far, far], center: [50 - l.size / 2, 50 - l.size / 2] }[l.pos] || [l.x, l.y];
}
/** The part of its frame an input fills when it is a layer: left, top, width, height, from 0 to 1. */
export const pictureBox = (i, V) => (i.type === 'signer' ? signerBox(i.p, V) : [0, 0, 1, 1]);
/** Inputs that show inside this one. With all=true, also layers that are switched off. */
export const insideOf = (i, all) => [...(i?.type === 'scene' ? i.p.slots : []), ...(i?.layers || []).filter((l) => all || l.on).map((l) => l.input)].filter(Boolean);
const changed = new WeakMap(); // layer -> moment it was switched, for a short fade
export function switchLayer(l, on = !l.on) { l.on = on; changed.set(l, performance.now()); }
function drawLayers(c, i, W, H, get, now, depth, prog) {
  for (const l of i.layers) {
    if (!l.input) continue;
    const t = Math.min(1, (performance.now() - (changed.get(l) ?? -1e9)) / 250), a = l.on ? t : 1 - t;
    if (a <= 0) continue;
    const child = get(l.input), [x, y] = layerXY(l), s = l.size / 100;
    if (!child) continue;
    c.save();
    c.globalAlpha *= a * prog * l.opacity / 100;
    if (H > W) {
      if (child.type === 'signer' && child.p.bg !== 'full' && l.pos !== 'full') { // keeps its place and stays readable
        const a = pictureBox(child), b = pictureBox(child, true), side = Math.min(0.92 * W, a[3] * s * H), f = (v, len) => Math.min(1, Math.max(0, len >= 0.99 ? 0.5 : v / (1 - len))), k = side / (b[3] * H);
        c.translate(f(x / 100 + a[0] * s, a[2] * s) * (W - side) - b[0] * W * k, f(y / 100 + a[1] * s, a[3] * s) * (H - side) - b[1] * H * k); c.scale(k, k); drawInput(c, child, W, H, get, now, depth + 1);
      } else if (l.pos === 'full' || l.size >= 92) drawInput(c, child, W, H, get, now, depth + 1);
      else { const [X, Y, w, h] = tallBox(x, y, l.size, W, H); c.translate(X, Y); c.beginPath(); c.rect(0, 0, w, h); c.clip(); drawInput(c, child, w, h, get, now, depth + 1); }
      c.restore(); continue;
    }
    c.translate(x / 100 * W, y / 100 * H); c.scale(s, s);
    c.beginPath(); c.rect(0, 0, W, H); c.clip();
    drawInput(c, child, W, H, get, now, depth + 1);
    c.restore();
  }
}

// ---------- input object ----------
let nextNo = 1;
export function makeInput(type, saved = {}) {
  const id = saved.id || 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const p = { ...structuredClone(DEFAULTS[type]), ...(saved.p || {}) };
  if (type === 'title') upgradeTitle(p);
  if (type === 'signer' && saved.p && !saved.p.clear) { p.bg = 'none'; p.clear = true; } // shows made before the see-through background change over once
  return {
    id, type, no: nextNo++, status: '',
    name: saved.name || TYPES[type].label.split(' (')[0],
    p,
    look: { bright: 100, contrast: 100, sat: 100, zoom: 100, x: 0, y: 0, fit: 'contain', flip: false, ...(saved.look || {}) },
    key: { on: false, color: '#00b140', sim: 0.12, smooth: 0.08, spill: 0.6, ...(saved.key || {}) },
    grade: { ...GRADE, ...(saved.grade || {}) },
    audio: { vol: 100, mute: type === 'screen', delay: 0, ...(saved.audio || {}), fx: makeFx(saved.audio?.fx) },
    auto: { on: false, mic: '', ...(saved.auto || {}) },
    layers: Array.from({ length: LAYERS }, (_, n) => ({ on: false, input: '', pos: '', x: 0, y: 0, size: 100, opacity: 100, ...(saved.layers?.[n] || {}) })),
    el: null, stream: null,
  };
}
export const saveInput = (i) => ({ id: i.id, type: i.type, name: i.name, p: i.p, look: i.look, key: i.key, grade: i.grade, audio: i.audio, auto: i.auto, layers: i.layers });

const el = (tag, props) => Object.assign(document.createElement(tag), props);

/** Connects an input to its hardware, file or address. Throws a readable error. */
export async function openInput(i, onChange, ac) {
  await closeInput(i);
  i.closed = false;
  const { studio } = window;
  const playStream = async (stream) => {
    i.stream = stream;
    if (stream.getVideoTracks().length) {
      i.el = el('video', { srcObject: new MediaStream(stream.getVideoTracks()), muted: true, playsInline: true });
      await i.el.play();
    }
    for (const t of stream.getTracks()) t.onended = () => { i.status = 'Disconnected'; onChange(i); };
    i.status = '';
  };
  if (i.type === 'camera' || i.type === 'mic') {
    const kind = i.type === 'camera' ? 'videoinput' : 'audioinput';
    const dev = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind && !d.label.startsWith('Live Studio Camera'));
    const same = dev.filter((d) => d.label === i.p.label), hit = same[i.p.nth || 0] || same[0] || (i.p.label ? null : dev[0]); // nth tells two cameras of the same model apart
    if (!hit) throw new Error(i.p.label ? `"${i.p.label}" is not connected` : os(`No ${i.type === 'camera' ? 'camera or capture card' : 'microphone'} found on this PC`));
    const h = +i.p.res;
    await playStream(await navigator.mediaDevices.getUserMedia(i.type === 'camera'
      ? { video: { deviceId: { exact: hit.deviceId }, width: { ideal: Math.round(h * 16 / 9) }, height: { ideal: h }, frameRate: { ideal: +i.p.fps } } }
      : { audio: { deviceId: { exact: hit.deviceId }, echoCancellation: false, noiseSuppression: !!i.p.clean, autoGainControl: false } }));
  } else if (i.type === 'screen') {
    const list = await studio.call('sources');
    const s = list.find((x) => x.id === i.p.source) || list.find((x) => x.name === i.p.sourceName);
    if (!s) throw new Error('That window is no longer open');
    const mandatory = { chromeMediaSource: 'desktop', chromeMediaSourceId: s.id };
    await playStream(await navigator.mediaDevices.getUserMedia({
      audio: i.p.sys ? { mandatory: { chromeMediaSource: 'desktop' } } : false,
      video: { mandatory: { ...mandatory, maxWidth: 3840, maxHeight: 2160, maxFrameRate: 60 } } }));
  } else if (i.type === 'media') {
    const m = await studio.call('openMedia', { id: i.id, file: i.p.file });
    if (m.type === 'image') {
      i.el = el('img', { src: m.url });
      await i.el.decode().catch(() => { throw new Error('This picture could not be opened'); });
    } else {
      const v = el(m.type === 'audio' ? 'audio' : 'video', { src: m.url, loop: i.p.loop, preload: 'auto', playsInline: true });
      await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('This file format is not supported. Convert it to MP4 (H.264, HEVC or AV1).')); });
      i.mediaEl = v;
      if (m.type === 'video') i.el = v;
      v.onended = v.onplay = v.onpause = () => onChange(i);
    }
  } else if (i.type === 'slides') {
    i.status = 'Opening the slides'; onChange(i);
    const turn = (i.slideTurn = {}), s = await studio.call('openSlides', { id: i.id, file: i.p.file });
    if (i.closed || i.slideTurn !== turn) return;
    Object.assign(i, { status: '', pages: s.pages, slideUrl: s.url, pics: new Map(), onSlide: () => onChange(i) });
    await goSlide(i, i.p.page);
    i.liveTimer = setInterval(() => { sharpen(i); if (i.p.auto && i.want === i.p.page && performance.now() - i.slideAt >= i.p.auto * 1000) goSlide(i, i.p.page % i.pages + 1).catch(() => {}); }, 100);
  } else if (i.type === 'net') {
    const url = await studio.call('openNet', { id: i.id, url: i.p.url, listen: i.p.listen });
    i.status = i.p.listen ? 'Waiting for a sender' : 'Connecting';
    const v = el('video', { playsInline: true });
    i.el = i.mediaEl = v;
    let n = 0;
    const connect = () => {
      if (i.closed || i.el !== v) return;
      i.abort?.abort(); i.abort = new AbortController();
      const run = i.abort;
      pump(v, url + '?' + n++, run.signal).catch(() => {}).then(() => { if (i.abort === run) again(); });
    };
    const again = () => { if (i.closed) return; i.status = i.p.listen ? 'Waiting for a sender' : 'Reconnecting'; onChange(i); clearTimeout(i.rt); i.rt = setTimeout(connect, 1000); };
    v.onplaying = () => { i.status = ''; onChange(i); };
    // Stay close to live: gently speed up when a buffer builds.
    i.liveTimer = setInterval(() => {
      if (!v.buffered.length) return;
      const lag = v.buffered.end(v.buffered.length - 1) - v.currentTime;
      if (lag > 2.5 || v.currentTime < v.buffered.start(v.buffered.length - 1)) v.currentTime = v.buffered.end(v.buffered.length - 1) - 0.4;
      else v.playbackRate = lag > 0.8 ? 1.08 : 1;
    }, 500);
    connect();
  } else if (i.type === 'ndi') {
    await openNdi(i, onChange, ac);
  } else if (i.type === 'web') {
    i.el = document.createElement('canvas');
    i.el.width = i.p.w; i.el.height = i.p.h;
    await studio.call('openWeb', { id: i.id, url: i.p.url, w: +i.p.w, h: +i.p.h });
  } else if (i.type === 'timer') {
    i.p.end ||= Date.now() + i.p.minutes * 6e4;
    await setBack(i, i.p.file);
  }
  onChange(i);
}

// i.pics holds the pages near the one on screen: number -> { base: loading, pic: fitted to 4K, sharp: drawn larger for a zoomed input, zoom }
const drawSlide = async (i, k, zoom = 1) => { const r = await fetch(`${i.slideUrl}${k}?zoom=${zoom}`); if (!r.ok) throw new Error(`Slide ${k} could not be drawn`); return createImageBitmap(await r.blob()); };
const dropSlide = (e) => e.base.then(() => { e.pic.close(); e.sharp?.close(); }, () => {});
/** Shows a slide. The one on screen stays until the new one is ready, and the ones beside it are prepared so the next click is instant. */
export async function goSlide(i, n) {
  if (!i.pics) return;
  n = i.want = Math.max(1, Math.min(i.pages, Math.round(n) || 1));
  const pics = i.pics, get = (k) => {
    if (k < 1 || k > i.pages) return null;
    if (!pics.has(k)) {
      const e = { pic: null, sharp: null, zoom: 1 };
      e.base = drawSlide(i, k).then((b) => { e.pic = b; return e; });
      pics.set(k, e); e.base.catch(() => pics.delete(k));
    }
    return pics.get(k).base;
  };
  let e, err;
  try { e = await get(n); } catch (x) { err = x; }
  if (i.pics !== pics || i.want !== n) return; // moved on, or closed, while it was drawn
  if (err) { i.want = i.p.page; throw err; }
  i.el = e.sharp || e.pic; i.p.page = n; i.slideAt = performance.now(); i.onSlide();
  for (const [k, x] of pics) if (Math.abs(k - n) > 2) { pics.delete(k); dropSlide(x); } else if (Math.abs(k - n) > 1 && x.sharp) { x.sharp.close(); x.sharp = null; x.zoom = 1; }
  for (const k of [n + 1, n - 1]) await get(k)?.catch(() => {});
}
/** How much larger than the 4K frame a page must be drawn to look sharp, within what a graphics card can hold. */
function slideZoom(L, b) {
  const x = 3840 / b.width, y = 2160 / b.height, want = (L.fit === 'cover' ? Math.max(x, y) / Math.min(x, y) : 1) * L.zoom / 100;
  const z = Math.min(Math.ceil(want * 4) / 4, 8192 / Math.max(b.width, b.height), Math.sqrt(40e6 / (b.width * b.height)));
  return z < 1.1 ? 1 : Math.floor(z * 100) / 100;
}
/** Redraws the page on screen, then the ones beside it, when the input is zoomed. Waits until the zoom has stopped moving. */
async function sharpen(i) {
  const L = i.look, now = performance.now(), key = L.fit + L.zoom, pics = i.pics;
  if (i.lookKey !== key) { if (i.lookKey) i.lookAt = now; i.lookKey = key; }
  if (!pics || i.sharpening || i.want !== i.p.page || now - (i.lookAt || -1e9) < 250) return;
  const k = [0, 1, -1].map((d) => i.p.page + d).find((n) => { const e = pics.get(n); return e?.pic && slideZoom(L, e.pic) !== e.zoom; });
  if (!k) return;
  const e = pics.get(k), zoom = slideZoom(L, e.pic); i.sharpening = true;
  try {
    const b = zoom > 1 ? await drawSlide(i, k, zoom).catch(() => null) : null;
    if (i.pics !== pics || pics.get(k) !== e) { b?.close(); return; }
    const old = e.sharp; e.sharp = b; e.zoom = zoom;
    if (i.p.page === k) i.el = b || e.pic;
    old?.close();
  } finally { i.sharpening = false; }
}
/** A page changes rarely, so its colour work is done once for each size it is shown at, and only for the part that can be seen. */
function drawSlideColour(c, i, W, H, X, Y, pw, ph) {
  const L = i.look, m = c.getTransform(), k = Math.hypot(m.a, m.b), cw = Math.max(2, Math.min(3840, Math.round(W * k))), ch = Math.max(2, Math.round(cw * H / W));
  if (i.madeFrom !== i.el) { i.madeFrom = i.el; i.made = new Map(); }
  const key = JSON.stringify([cw, ch, X, Y, pw, ph, L.flip, L.bright, L.contrast, L.sat, i.key, i.grade, hasLut(i.grade.lut)]);
  let cv = i.made.get(key);
  if (!cv) {
    cv = new OffscreenCanvas(cw, ch); const q = cv.getContext('2d'), z = cw / W;
    q.setTransform(L.flip ? -z : z, 0, 0, z, X * z, Y * z); q.imageSmoothingQuality = 'high'; q.drawImage(i.el, -pw / 2, -ph / 2, pw, ph);
    const out = process(cv, cw, ch, cw, L, i.key, i.grade);
    q.clearRect(-pw / 2, -ph / 2, pw, ph); q.beginPath(); q.rect(-pw / 2, -ph / 2, pw, ph); q.clip(); q.resetTransform(); q.drawImage(out, 0, 0, cw, ch);
  }
  i.made.delete(key); i.made.set(key, cv); // the ones used last are kept
  if (i.made.size > 8) i.made.delete(i.made.keys().next().value);
  c.drawImage(cv, 0, 0, W, H);
}
/** Puts a video or picture behind a clock. The old one stays until the new one can be shown, so nothing flashes on air. */
let backNo = 0;
export async function setBack(i, file) {
  const turn = (i.backTurn = ++backNo), key = `${i.id}-back${turn}`;
  let b = null;
  if (file) {
    const m = await window.studio.call('openMedia', { id: key, file }), name = file.split(/[\\/]/).pop();
    b = { key, el: el(m.type === 'image' ? 'img' : 'video', m.type === 'image' ? { src: m.url } : { src: m.url, loop: true, muted: true, preload: 'auto', playsInline: true }) };
    try {
      if (m.type === 'image') await b.el.decode();
      else { await new Promise((ok, no) => { b.el.onloadeddata = ok; b.el.onerror = no; }); if (!b.el.videoWidth) throw 0; await b.el.play(); }
    } catch { dropBack(b); throw new Error(`"${name}" could not be used as a background. Choose a picture, or an MP4 video (H.264, HEVC or AV1).`); }
    if (i.backTurn !== turn || i.closed) return dropBack(b); // replaced or closed while it was loading
  }
  dropBack(i.back); i.back = b;
}
/** The picture to draw now. A repeating video has none for a moment as it starts again, so its last picture is held. */
function backPicture(b) {
  const v = b.el;
  if (v.tagName !== 'VIDEO') return v;
  if (v.readyState < 2) return b.last;
  if (!b.last || v.duration - v.currentTime < 0.3) {
    b.last ||= el('canvas', { width: v.videoWidth, height: v.videoHeight });
    b.last.getContext('2d').drawImage(v, 0, 0, b.last.width, b.last.height);
  }
  return v;
}
function dropBack(b) {
  if (!b) return;
  if (b.el.tagName === 'VIDEO') { b.el.onerror = b.el.onloadeddata = null; b.el.pause(); b.el.removeAttribute('src'); b.el.load(); }
  window.studio.call('closeInput', b.key);
}

async function openNdi(i, onChange, ac) {
  if (!i.p.source) throw new Error('Choose an NDI source in Settings');
  const url = await window.studio.call('openNdi', { id: i.id, source: i.p.source, low: i.p.low });
  const say = (s) => { if (i.status !== s) { i.status = s; onChange(i); } };
  const w = (i.worker = new Worker('ndi-worker.js'));
  const out = (i.audioOut = ac.createGain());
  let next = 0, last = 0;
  i.status = 'Waiting for ' + i.p.source;
  w.onmessage = ({ data: d }) => {
    if (i.worker !== w) { d.frame?.close(); return; }
    if (d.frame) {
      w.postMessage('ok');
      last = performance.now();
      // Sound passes through a 50 ms cushion, so the picture waits about as long to stay in step.
      setTimeout(() => {
        if (i.worker !== w) { d.frame.close(); return; }
        if (i.el) i.el.close();
        i.el = d.frame; i.fps = d.fps; say('');
      }, 65);
    } else if (d.pcm) {
      last = performance.now();
      const b = ac.createBuffer(d.channels, d.samples, d.rate);
      for (let c = 0; c < d.channels; c++) b.copyToChannel(new Float32Array(d.pcm, c * d.samples * 4, d.samples), c);
      const s = ac.createBufferSource(); s.buffer = b; s.connect(out);
      // Play blocks back to back with a small cushion; start again if it runs dry or drifts.
      const now = ac.currentTime;
      if (next < now + 0.005 || next > now + 0.25) { next = now + 0.05; i.gaps = (i.gaps || 0) + 1; }
      s.start(next); next += d.samples / d.rate;
    } else if (d.idle && performance.now() - last > 2000) {
      if (i.el) { i.el.close(); i.el = null; }
      say('Waiting for ' + i.p.source);
    } else if (d.closed) {
      say('NDI connection closed, reconnecting');
      i.rt = setTimeout(() => { if (i.worker === w) i.reopen?.(); }, 2000);
    }
  };
  w.postMessage(url);
}

/** Feeds a live fragmented MP4 into a video element, so it can always jump to "now". */
async function pump(v, url, signal) {
  const ms = new MediaSource();
  v.src = URL.createObjectURL(ms);
  await new Promise((r) => ms.addEventListener('sourceopen', r, { once: true }));
  URL.revokeObjectURL(v.src);
  const rd = (await fetch(url, { signal })).body.getReader();
  const idle = (sb) => new Promise((ok, no) => { sb.onupdateend = ok; sb.onerror = () => no(new Error('append')); });
  const find = (b, s) => { outer: for (let p = 0; p <= b.length - s.length; p++) { for (let k = 0; k < s.length; k++) if (b[p + k] !== s.charCodeAt(k)) continue outer; return p; } return -1; };
  let head = new Uint8Array(0), sb = null;
  for (;;) {
    const { value, done } = await rd.read();
    if (done) return;
    let data = value;
    if (!sb) {
      const j = new Uint8Array(head.length + value.length); j.set(head); j.set(value, head.length); head = j;
      if (find(head, 'moof') < 0) continue;
      const codecs = [], at = find(head, 'avcC');
      if (at >= 0) codecs.push('avc1.' + [...head.subarray(at + 5, at + 8)].map((x) => x.toString(16).padStart(2, '0')).join(''));
      if (find(head, 'mp4a') >= 0) codecs.push('mp4a.40.2');
      sb = ms.addSourceBuffer(`video/mp4; codecs="${codecs.join(',')}"`);
      data = head;
      v.play().catch(() => {});
    }
    sb.appendBuffer(data); await idle(sb);
    if (sb.buffered.length && v.currentTime - sb.buffered.start(0) > 15) { sb.remove(0, v.currentTime - 5); await idle(sb); }
  }
}

export async function closeInput(i) {
  i.closed = true; i.stopHear?.();
  clearTimeout(i.rt); clearInterval(i.liveTimer); i.abort?.abort(); i.abort = null;
  i.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
  if (i.worker) { i.worker.terminate(); i.worker = null; i.el?.close(); }
  i.audioOut = null;
  const m = i.mediaEl;
  if (m) { m.onended = m.onerror = m.onplaying = m.onplay = m.onpause = null; m.pause(); m.removeAttribute('src'); m.load(); }
  dropBack(i.back); i.back = null; i.backTurn = 0;
  i.pics?.forEach(dropSlide); i.pics = i.slideTurn = i.made = i.madeFrom = null;
  i.stream = i.el = i.mediaEl = null;
  if (['media', 'net', 'web', 'ndi', 'slides'].includes(i.type)) await window.studio.call('closeInput', i.id);
}

export function webFrame(i, f) {
  if (!i?.el) return;
  if (i.el.width !== f.w || i.el.height !== f.h) { i.el.width = f.w; i.el.height = f.h; }
  const vf = new VideoFrame(f.data, { format: 'BGRA', codedWidth: f.w, codedHeight: f.h, timestamp: 0 });
  const c = i.el.getContext('2d');
  c.clearRect(0, 0, f.w, f.h);
  c.drawImage(vf, 0, 0);
  vf.close();
}

// ---------- drawing ----------
export function dims(i, e = i.el) {
  if (!e) return null;
  if (e.tagName === 'VIDEO') return e.readyState >= 2 && e.videoWidth ? [e.videoWidth, e.videoHeight] : null;
  if (e.tagName === 'IMG') return e.naturalWidth ? [e.naturalWidth, e.naturalHeight] : null;
  if (e instanceof VideoFrame) return e.format !== null || e.codedWidth ? [e.displayWidth, e.displayHeight] : null;
  return e.width ? [e.width, e.height] : null;
}

function text(c, s, x, y, max) { c.fillText(s, x, y, max); }
function round(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); }

const GFX = {
  // Drawn in a 1920x1080 space, scaled to the real output so text stays sharp in 4K.
  // V is true for a vertical frame, which is 900x1600 instead.
  title(c, p, _now, prog, V) { drawThird(c, p, prog, V); },
  ticker(c, p, now, _k, V) {
    if (V) c.translate(0, 400);
    c.fillStyle = 'rgba(10,12,16,.92)'; c.fillRect(0, 1000, 1920, 80);
    c.fillStyle = p.accent; c.fillRect(0, 994, 1920, 6);
    c.font = `600 42px ${FONT}`; c.fillStyle = '#fff';
    const s = p.text + '        ', w = Math.max(50, c.measureText(s).width);
    for (let x = -((now / 1000 * p.speed) % w); x < 1920; x += w) text(c, s, x, 1055);
  },
  score(c, p, _now, _k, V) {
    if (V) c.translate(40, 90);
    const y = 50;
    c.fillStyle = 'rgba(10,12,16,.92)'; round(c, 60, y, 700, 96, 10);
    c.fillStyle = p.homeColor; c.fillRect(60, y + 10, 10, 76);
    c.fillStyle = p.awayColor; c.fillRect(750, y + 10, 10, 76);
    c.fillStyle = '#fff'; c.font = `700 46px ${FONT}`;
    text(c, p.home, 90, y + 64, 210);
    c.textAlign = 'right'; text(c, p.away, 730, y + 64, 210);
    c.textAlign = 'center'; c.font = `800 56px ${FONT}`; text(c, `${p.a} : ${p.b}`, 410, y + 68, 190);
    if (p.info) {
      c.font = `600 26px ${FONT}`;
      const w = c.measureText(p.info).width + 40;
      c.fillStyle = 'rgba(10,12,16,.92)'; c.fillRect(410 - w / 2, y + 100, w, 40);
      c.fillStyle = '#fff'; text(c, p.info, 410, y + 129);
    }
  },
  timer(c, p, _now, _k, V, i) {
    const [W, H] = V ? [900, 1600] : [1920, 1080];
    const pic = i.back && backPicture(i.back), d = pic && dims(i, pic);
    if (d) { const s = Math.max(W / d[0], H / d[1]), w = W / s, h = H / s; c.imageSmoothingQuality = 'high'; c.drawImage(pic, (d[0] - w) / 2, (d[1] - h) / 2, w, h, 0, 0, W, H); }
    if (d && p.dark) { c.fillStyle = `rgba(0,0,0,${p.dark / 100})`; c.fillRect(0, 0, W, H); } // keeps the eye on the time
    if (p.bg || (p.file && !d)) { const g = c.createLinearGradient(0, 0, W, H), was = c.globalAlpha; g.addColorStop(0, '#14304f'); g.addColorStop(1, '#0b1220'); c.globalAlpha = was * (p.file && !d ? 100 : p.fill) / 100; c.fillStyle = g; c.fillRect(0, 0, W, H); c.globalAlpha = was; }
    let s;
    if (p.mode === 'clock') s = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    else {
      const t = Math.max(0, Math.ceil((p.end - Date.now()) / 1000)), z = (n) => String(n).padStart(2, '0');
      s = (t >= 3600 ? Math.floor(t / 3600) + ':' : '') + z(Math.floor(t / 60) % 60) + ':' + z(t % 60);
    }
    c.textAlign = 'center'; c.fillStyle = '#fff'; c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 20;
    const dy = V ? 260 : 0;
    const line = (str, weight, size, y) => {
      c.font = `${weight} ${size}px ${FONT}`;
      if (V) c.font = `${weight} ${Math.min(size, size * 780 / Math.max(1, c.measureText(str).width))}px ${FONT}`;
      text(c, str, W / 2, y + dy, V ? 800 : 1800);
    };
    line(p.label, 400, 72, 400); line(s, 700, 300, 700);
  },
  signer: drawSigner,
  color(c, p, _now, _k, V) { const W = V ? 900 : 1920, H = V ? 1600 : 1080, g = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, p.c1); g.addColorStop(1, p.c2); c.fillStyle = g; c.fillRect(0, 0, W, H); },
  test(c, _p, now) {
    ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'].forEach((k, n) => { c.fillStyle = k; c.fillRect(n * 1920 / 7, 0, 1920 / 7 + 1, 800); });
    const g = c.createLinearGradient(0, 0, 1920, 0); g.addColorStop(0, '#000'); g.addColorStop(1, '#fff'); c.fillStyle = g; c.fillRect(0, 800, 1920, 280);
    c.fillStyle = '#fff'; c.beginPath(); c.arc(960 + 700 * Math.sin(now / 900), 940, 60, 0, 7); c.fill();
    c.fillStyle = '#000a'; c.fillRect(660, 340, 600, 120); c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = `700 72px ${FONT}`;
    text(c, new Date().toLocaleTimeString([], { hour12: false }), 960, 425);
  },
};
/** Graphics that are meant to sit over a picture rather than fill the frame. */
export const isOverlayType = (i) => ['title', 'ticker', 'score', 'signer'].includes(i.type);

/** Side-to-side position of video in a vertical frame, 0 to 100. 50 is the middle. */
export const vertical = { x: 50 };
/** Where a small window from the wide picture goes in a vertical frame: same corner, larger, fully visible. */
function tallBox(x, y, size, W, H) {
  const w = Math.min(0.92, size / 100 * 1.6) * W, h = w * 9 / 16, m = 0.04 * W, f = (v) => Math.min(1, Math.max(0, size >= 100 ? 0.5 : v / (100 - size)));
  return [m + f(x) * (W - 2 * m - w), m + f(y) * (H - 2 * m - h), w, h];
}
/** Moves the picture inside a part of a vertical scene, so the followed person stays in it. */
function slotShift(i, wide, w2) {
  const d = i.cam !== undefined && dims(i); if (!d) return 0;
  const L = i.look, s = (L.fit === 'cover' ? Math.max(1920 / d[0], 1080 / d[1]) : Math.min(1920 / d[0], 1080 / d[1])) * L.zoom / 100;
  const at = 0.5 + L.x / 100 + ((L.flip ? 1 - i.cam : i.cam) - 0.5) * d[0] * s / 1920, m = Math.max(0, wide - w2) / 2;
  return Math.max(-m, Math.min(m, (0.5 - at) * wide));
}
const drawing = []; // guards against an input that ends up inside itself
export function drawInput(c, i, W, H, get, now, depth = 0, prog = 1) {
  if (!i || depth > 3 || drawing.includes(i)) return;
  drawing.push(i);
  try { drawBase(c, i, W, H, get, now, depth, prog); drawLayers(c, i, W, H, get, now, depth, prog); } finally { drawing.pop(); }
}
function drawBase(c, i, W, H, get, now, depth, prog) {
  c.save();
  const L = i.look, V = H > W;
  if (GFX[i.type]) {
    if (V && i.type === 'test') { c.translate((W - H * 16 / 9) / 2, 0); c.scale(H / 1080, H / 1080); }
    else c.scale(W / (V ? 900 : 1920), H / (V ? 1600 : 1080));
    GFX[i.type](c, i.p, now, prog, V, i);
  } else if (i.type === 'scene') {
    c.fillStyle = i.p.bg; c.fillRect(0, 0, W, H);
    const g = i.p.gap / 200, pip = i.p.layout.startsWith('pip');
    LAYOUTS[i.p.layout].r.forEach(([x, y, w, h], n) => {
      // Columns become rows in a vertical frame, so nobody is cut in half.
      if (V && !pip && i.p.layout !== 'quad') [x, y, w, h] = [y, x, h, w];
      if (V && pip && n) { const b = tallBox(x, y, w, W, H); [x, y, w, h] = [b[0] / W * 100, b[1] / H * 100, b[2] / W * 100, b[3] / H * 100]; }
      const ch = get(i.p.slots[n]);
      if (!ch || ch === i) return;
      const full = w === 100 && h === 100, m = full ? 0 : g * W;
      const X = x / 100 * W + m, Y = y / 100 * H + m, w2 = w / 100 * W - 2 * m, h2 = h / 100 * H - 2 * m;
      c.save();
      c.beginPath(); c.roundRect(X, Y, w2, h2, full ? 0 : W * 0.005); c.clip();
      // Slots are filled edge to edge, so scale the child up and centre it.
      const [cw, chh] = V && !full ? [1920, 1080] : [W, H], s = Math.max(w2 / cw, h2 / chh);
      c.translate(X + (w2 - cw * s) / 2 + (V && !full ? slotShift(ch, cw * s, w2) : 0), Y + (h2 - chh * s) / 2);
      c.scale(s, s);
      drawInput(c, ch, cw, chh, get, now, depth + 1);
      c.restore();
    });
  } else {
    const d = dims(i);
    if (d) {
      const [w, h] = d;
      const s = ((V && i.type !== 'slides') || L.fit === 'cover' ? Math.max(W / w, H / h) : Math.min(W / w, H / h)) * L.zoom / 100;
      const m = c.getTransform(); // how many real pixels the picture will cover
      const need = Math.ceil(w * s * Math.hypot(m.a, m.b));
      const work = i.key.on || isGraded(L, i.grade), page = i.type === 'slides', src = work && !page ? process(i.el, w, h, need, L, i.key, i.grade) : i.el;
      const spare = Math.max(0, w * s - W), side = V ? (50 - vertical.x) / 100 * spare : 0;
      // i.cam is where the followed person is. It never shows past the edge of the picture.
      const X = V && i.cam !== undefined && spare ? Math.max(-spare / 2, Math.min(spare / 2, (0.5 - (L.flip ? 1 - i.cam : i.cam)) * w * s)) : side + L.x / 100 * (V ? H * 16 / 9 : W);
      if (page && work) drawSlideColour(c, i, W, H, W / 2 + X, H / 2 + L.y / 100 * H, w * s, h * s);
      else {
      c.translate(W / 2 + X, H / 2 + L.y / 100 * H);
      if (L.flip) c.scale(-1, 1);
      c.imageSmoothingQuality = 'high';
      c.drawImage(src, -w * s / 2, -h * s / 2, w * s, h * s);
      }
    } else if (i.type !== 'replay' && depth === 0) {
      c.fillStyle = '#8b93a1'; c.textAlign = 'center'; c.font = `500 ${Math.min(W, H) * 0.05}px ${FONT}`;
      c.fillText(i.status || (i.type === 'mic' || i.mediaEl ? i.name : 'No picture'), W / 2, H / 2, W * 0.9);
    }
  }
  c.restore();
}
