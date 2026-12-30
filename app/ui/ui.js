import { Engine, CODECS, TRANSITIONS } from './engine.js';
import { TYPES, LAYOUTS, makeInput, saveInput, openInput, closeInput, setBack, goSlide, drawInput, webFrame, isOverlayType, insideOf, switchLayer, layerXY, LAYER_POS, dims, os } from './inputs.js';
import { Mix, MAX_MIXES } from './mix.js';
import { Screens } from './screens.js';
import { Vcam, VCAM } from './vcam.js';
import { listenFor, hearing } from './hear.js';
import { SKINS } from './signer.js';
import { SIGNS } from './signs.js';
import { placer } from './place.js';
import { MixerWindow } from './mixer.js';
import { NdiThumbs } from './ndi-thumbs.js';
import { prepareLuts, GRADE, LUTS, LUT_GROUPS, addCube, hasLut, lutLabel, process } from './grade.js';

import { THIRDS, CATEGORIES, ANIMATIONS, applyStyle, upgradeTitle, drawThird } from './lowerthirds.js';

const { studio } = window;
const $ = (id) => document.getElementById(id);
const eng = new Engine();
let openLayer = -1;
const vertPrev = h('canvas', { class: 'vertPrev', width: 270, height: 480 });
const whoPrev = h('canvas', { class: 'whoPrev', width: 480, height: 270, title: 'Click a face to make them the main person', onclick(e) {
  const r = whoPrev.getBoundingClientRect(), i = whoPic(), b = whoBox(i); if (!b) return;
  const x = ((e.clientX - r.left) / r.width * 480 - b[0]) / b[2], y = ((e.clientY - r.top) / r.height * 270 - b[1]) / b[3];
  if (!eng.follower.pick(i, x, y)) toast('Click on a face with a box around it.');
} });
const whoText = h('p', { class: 'help' }), whoFace = h('span', { class: 'whoFace' }), whoAuto = h('button', { hidden: true, onclick: () => eng.follower.clearMain() }, 'Forget main person');
/** The picture being followed: the first one on air. */
const whoPic = () => (eng.set.follow ? [...eng.follower.targets()].find(([, live]) => live)?.[0] : null);
const whoBox = (i) => { const d = i && dims(i); if (!d) return null; const s = Math.min(480 / d[0], 270 / d[1]); return [(480 - d[0] * s) / 2, (270 - d[1] * s) / 2, d[0] * s, d[1] * s]; };
function paintWho() {
  const i = whoPic(), b = whoBox(i), f = eng.follower.view(i), c = whoPrev.getContext('2d'), err = eng.follower.error, m = eng.follower.main;
  whoPrev.hidden = !b || !!err; whoAuto.hidden = !m || !!err; whoFace.hidden = whoAuto.hidden;
  if (m && whoFace.firstChild !== m.photo) whoFace.replaceChildren(m.photo);
  whoText.textContent = err ? err + ', so the vertical picture stays where you set it.' : !b ? 'The live picture has no video to follow.' : m ? (f?.main ? 'Your main person is in the picture, and being followed.' : f?.people.length ? 'Your main person is not in the picture. Following someone else until they come back.' : 'Waiting for your main person. Nobody else was found.') : f?.people.length ? 'Following the closest person. Click a face to make them the main person.' : 'Nobody found. The picture rests where you set it below.';
  if (whoPrev.hidden) return;
  c.fillStyle = '#000'; c.fillRect(0, 0, 480, 270); c.drawImage(i.el, ...b);
  for (const p of f?.people || []) { c.lineWidth = 3; c.strokeStyle = (p.ref || p) === f.cur ? '#4c8dff' : '#fff'; c.strokeRect(b[0] + (p.x - p.w / 2) * b[2], b[1] + (p.y - p.h / 2) * b[3], p.w * b[2], p.h * b[3]); }
}
const clock = (s) => { s = Math.max(0, Math.floor(s)); const m = Math.floor(s / 60) % 60, hr = Math.floor(s / 3600); return (hr ? hr + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
const lines = new Map(); // timeline holder -> function that refreshes it
/** Play button, playhead and time for a video. A locked one only shows the progress. */
function timeline(box, get, locked) {
  let held = false, next = null;
  const el = () => { const m = get()?.mediaEl; return m && isFinite(m.duration) && m.duration > 0 ? m : null; };
  // One jump at a time, always ending on the latest spot, so dragging stays smooth on big files.
  const go = (t) => {
    const m = el(); if (!m) return;
    if (!m.seeking) { m.currentTime = Math.max(0, Math.min(t, m.duration - 0.05)); return; }
    next = t;
    m.addEventListener('seeked', () => { if (next !== null) { const n = next; next = null; go(n); } }, { once: true });
  };
  const play = h('button', { class: 'tlPlay', onclick() { const m = el(); if (!m) return; if (m.paused || m.ended) { if (m.ended) m.currentTime = 0; m.play().catch(() => {}); } else m.pause(); show(); } });
  const bar = h('input', { type: 'range', min: 0, max: 1000, step: 'any', value: 0, 'aria-label': 'Playhead', oninput() { held = true; go(+this.value); text(+this.value); }, onchange() { held = false; },
    onkeydown(e) { const d = { ArrowLeft: -1, ArrowRight: 1, PageUp: 10, PageDown: -10 }[e.key], m = el(); if (d && m) { e.preventDefault(); go(m.currentTime + d * (e.shiftKey ? 5 : 1)); } } });
  const time = h('span', { class: 'num' });
  const text = (t) => { const m = el(); if (m) time.textContent = locked ? `${clock(m.duration - t)} left` : `${clock(t)} / ${clock(m.duration)}`; };
  const show = () => {
    const m = el(); box.classList.toggle('none', !m); if (!m) return;
    const both = eng.cur.pvw === eng.cur.pgm; box.classList.toggle('hot', !locked && box.id === 'pvw-tl' && both);
    const off = !!locked || (box.id === 'pvw-tl' && onAir(get().id) && !both), idle = m.paused || m.ended;
    play.hidden = !!locked; play.disabled = bar.disabled = off; play.textContent = idle ? '▶' : '❚❚';
    play.title = off ? 'This video is live. Use its Settings to move it.' : idle ? 'Play' : 'Pause'; play.setAttribute('aria-label', play.title);
    bar.max = m.duration; if (!held && !m.seeking) { bar.value = m.currentTime; text(m.currentTime); }
  };
  box.replaceChildren(play, bar, time); lines.set(box, show); show();
  return box;
}
/** The speech files a signing character needs, fetched once. */
let speech = { state: 'have' }; const speechEl = h('div', { class: 'speechGet' });
function speechShow(s) {
  const was = speech.state; speech = s; const mb = (n) => Math.round(n / 1e6), pc = s.state === 'getting' ? s.done / s.total : s.part || 0;
  speechEl.replaceChildren(...(s.state === 'have' ? [] : s.state === 'need' ? [
    help(s.error || 'To listen, he needs speech files. It is one download of 464 MB, and needs 1.2 GB of free space while it unpacks. After that he works without the internet, and sound never leaves this computer.'),
    h('button', { class: 'primary', onclick: guard(() => studio.call('speechGet')) }, 'Download (464 MB)')] : [
    help(s.state === 'getting' ? `Downloading: ${mb(s.done)} of ${mb(s.total)} MB${s.wait ? '. Waiting for the internet' : ''}` : 'Checking and unpacking. This takes a minute or two.'),
    h('progress', { max: 1, value: pc, 'aria-label': 'Speech files' }), h('button', { onclick: () => studio.call('speechStop') }, 'Stop')]));
  if (s.state === 'have' && was !== 'have') for (const i of eng.inputs.values()) if (i.type === 'signer') connect(i);
}
studio.on('speech', speechShow);
function speechBox() { studio.call('speechState').then(speechShow); return speechEl; }
/** Layers are placed with the mouse here, and in a bigger window with the same controls. */
const placing = { input: () => eng.get(sel), active: () => openLayer, choose: (n) => { openLayer = n; }, get: eng.get, now: () => eng.now(),
  moving: () => layNums(), done: (moved, keys) => { if (moved) save(); if (keys) return layNums(); const f = document.activeElement; panel(); if (f === layPrev) f.focus({ preventScroll: true }); } };
const layPrev = placer(640, placing), layBig = placer(1280, placing);
function paintLayers() { layPrev.paint(); return layPrev; }
/** Keeps the sliders in step while the mouse moves a layer. */
function layNums() {
  const l = eng.get(sel)?.layers[openLayer]; if (!l) return;
  for (const k of ['size', 'x', 'y']) { const r = document.querySelector(`#panel [data-lay="${k}"]`); if (r) { r.querySelector('input').value = l[k]; r.querySelector('output').textContent = l[k] + '%'; } }
}
function placeBig() {
  dialog('Place layers', layBig, help('Drag a layer to move it. Drag a corner to change its size. It catches on the edges and the middle; hold Alt to stop that. What viewers see changes at once.'), h('div', { class: 'end' }, h('button', { class: 'primary', onclick: close }, 'Done')));
  $('dlg').classList.add('placeDlg'); const go = () => { if (!layBig.isConnected || !$('dlg').open) return; layBig.paint(); setTimeout(() => requestAnimationFrame(go), 30); }; go(); layBig.focus();
}
let tab = 'live', sel = null, dests = [], info = {}, keys = {}, remote = null;
const director = { on: false, hold: 3, gate: -45 };
const plan = { on: false, gb: 10, hours: 2, used: 0, started: 0 };
const listen = { on: false, label: '' };
const sinks = new Map(); // id -> latest status
let usedBase = 0;

const PRESETS = {
  youtube: { name: 'YouTube', kind: 'rtmp', feed: 'main', url: 'rtmps://a.rtmps.youtube.com/live2' },
  facebook: { name: 'Facebook', kind: 'rtmp', feed: 'compat', url: 'rtmps://live-api-s.facebook.com:443/rtmp' },
  twitch: { name: 'Twitch', kind: 'rtmp', feed: 'compat', url: 'rtmp://live.twitch.tv/app' },
  rtmp: { name: 'Other RTMP', kind: 'rtmp', feed: 'compat', url: 'rtmp://' },
  srt: { name: 'SRT', kind: 'srt', feed: 'compat', url: 'srt://' },
};
const FEEDS = { main: 'Main quality', compat: '1080p H.264 (works everywhere)', vertical: 'Vertical 9:16' };

// ---------- small DOM helpers ----------
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v; else if (k in e && k !== 'list') e[k] = v; else if (v !== undefined) e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
const pick = (opts, val, fn) => { const s = h('select', {}, Object.entries(opts).map(([v, t]) => h('option', { value: v }, t))); s.value = val; s.onchange = () => fn(s.value); return s; };
const field = (label, ctl, wide) => h('label', { class: 'f' + (wide ? ' wide' : '') }, h('span', {}, label), ctl);
const range = (val, min, max, step, unit, fn) => {
  const o = h('output', {}, val + unit);
  return h('div', { class: 'rng' }, h('input', { type: 'range', min, max, step, value: val, oninput() { o.textContent = this.value + unit; fn(+this.value); } }), o);
};
const input = (type, val, fn, extra = {}) => h('input', { type, value: val, ...extra, onchange() { fn(type === 'number' ? +this.value : this.value); } });
const typed = (type, val, fn, extra = {}) => h('input', { type, value: val, ...extra, oninput() { fn(type === 'number' ? +this.value : this.value); } });
const check = (label, val, fn) => h('label', { class: 'check', style: 'margin:0 0 9px' }, h('input', { type: 'checkbox', checked: val, onchange() { fn(this.checked); } }), label);
const help = (t) => h('p', { class: 'help' }, t);
/** Rebuilds a scrolling list without moving it under the mouse. */
function refill(box, make) {
  const y = box.scrollTop; // read first: building the new rows reuses parts of the old ones
  box.replaceChildren(...make()); box.scrollTop = y;
}
let toastT;
function toast(m, action, fn) {
  const hide = () => $('toast').classList.remove('show');
  $('toast').replaceChildren(m, ...(action ? [h('button', { onclick: () => { hide(); fn(); } }, action)] : []));
  $('toast').classList.add('show'); clearTimeout(toastT); toastT = setTimeout(hide, action ? 9000 : 5000);
}
const clean = (e) => String(e.message || e).replace(/^Error invoking remote method 'api': (Error: )?/, '');
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(clean(e)); } };

// ---------- saving ----------
let saveT;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => studio.call('saveShow', { v: 1, set: eng.set, inputs: [...eng.inputs.values()].map(saveInput), pgm: eng.pgm, pvw: eng.pvw,
    mixes: eng.mixes.slice(1).map((m) => ({ id: m.id, name: m.name, rec: m.rec, pgm: m.pgm, pvw: m.pvw, overlays: m.overlays.map((o) => o.id) })), screens: screens.save(), vcam: vcam.save(),
    overlays: eng.overlays.map((o) => o.id), dests, listen, pair, director: { ...director }, plan: { on: plan.on, gb: plan.gb, hours: plan.hours } }).catch((e) => toast('Could not save: ' + clean(e))), 400);
}

// ---------- inputs ----------
async function connect(i) {
  await eng.ready;
  try { i.reopen = () => connect(i); await openInput(i, () => { tiles(); if (i.type === 'slides') { save(); markSlide(i); } }, eng.ac); } catch (e) { i.status = clean(e); }
  eng.attach(i);
  if (i.type === 'signer') listenFor(i, eng, tiles).catch((e) => { i.status = clean(e); tiles(); });
  if (i.grade.lut) await loadLut(i.grade.lut).catch((e) => toast(i.name + ': ' + clean(e)));
  if (i.type === 'replay') syncReplay();
  tiles(); strips();
}
async function add(type, p = {}, name) {
  if (type === 'signer' && p.hear === undefined) p = { ...p, hear: [...eng.inputs.values()].find((x) => x.type === 'mic' && !x.audio.mute)?.id || '' }; // a microphone is clearer than speech with music
  const i = makeInput(type, { p, name });
  eng.inputs.set(i.id, i);
  await connect(i);
  if (isOverlayType(i)) { const o = eng.cur.overlays.find((x) => !x.id); if (o) o.id = i.id; }
  else if (type === 'replay' || type === 'mic') { /* used through their own controls */ }
  else if (!eng.cur.pgm) { eng.cur.pgm = i.id; eng.onAir(i.id); } else if (!eng.cur.pvw) eng.cur.pvw = i.id;
  select(i.id); all(); save();
  return i;
}
/** True when this input can be seen: live in any mix, on a screen, in an overlay, or inside a live input. */
const onAir = (id) => eng.airing.has(id);
/** Would showing x inside i put i inside itself? */
const loops = (x, i, seen = new Set()) => x === i || (!seen.has(x) && (seen.add(x), insideOf(eng.get(x), true).some((y) => loops(y, i, seen))));
async function remove(i) {
  if (!eng.inputs.has(i.id)) return;
  if (onAir(i.id)) { const m = eng.mixes.find((x) => eng.shown(x.live).has(i.id)); return toast(`"${i.name}" is ${!m ? 'showing on a screen or the camera' : m === eng.main ? 'on air' : 'live in ' + m.name}. Take it off first, then close it.`); }
  if (eng.pair && (eng.shown([eng.pair.pic]).has(i.id) || eng.pair.snd === i.id)) return toast(`"${i.name}" is being recorded. Stop recording first, then close it.`);
  const copy = structuredClone(saveInput(i)), at = [...eng.inputs.keys()].indexOf(i.id), pvw = eng.mixes.filter((m) => m.pvw === i.id), ov = eng.mixes.flatMap((m) => m.overlays).filter((o) => o.id === i.id);
  if (i.run) eng.stopReplay(i);
  eng.detach(i); eng.inputs.delete(i.id);
  pvw.forEach((m) => { m.pvw = null; }); ov.forEach((o) => { o.id = ''; o.on = false; });
  if (sel === i.id) sel = null;
  all(); save();
  await closeInput(i); syncReplay();
  toast(`Closed "${i.name}"`, 'Undo', async () => {
    const back = makeInput(copy.type, copy), list = [...eng.inputs.entries()];
    list.splice(at, 0, [back.id, back]);
    eng.inputs.clear(); for (const [k, v] of list) eng.inputs.set(k, v);
    pvw.forEach((m) => { m.pvw ||= back.id; }); ov.forEach((o) => { o.id ||= back.id; });
    all(); save(); await connect(back);
  });
}
// ---------- slides ----------
/** The slides that the keyboard and phone turn: the ones on air first, then the ones in Preview. */
function slidesNow(m = eng.cur) {
  const find = (id, seen = new Set()) => { const i = eng.get(id); if (!i || seen.has(id)) return null; seen.add(id); if (i.type === 'slides') return i; for (const x of insideOf(i)) { const s = find(x, seen); if (s) return s; } return null; };
  return find(m.pgm) || m.overlays.filter((o) => o.on).map((o) => find(o.id)).find(Boolean) || find(m.pvw);
}
const turn = guard(async (i, d) => { if (i?.pics) await goSlide(i, i.want + d); });
function markSlide(i) { for (const b of document.querySelectorAll(`[data-slides="${i.id}"] button`)) b.classList.toggle('cur', +b.dataset.n === i.p.page); const t = document.querySelector(`[data-slides="${i.id}"] .cur`); t?.scrollIntoView({ block: 'nearest' }); }
let sub = 'main'; // section open inside an input's settings
function select(id, to = 'main') { sel = id; tab = 'input'; sub = to; panel(); $('panel').scrollTop = 0; }
const layersOn = (i) => i.layers.filter((l) => l.on && eng.inputs.has(l.input)).length;
/** Runs a switch, or says why there is nothing to switch to. */
function swap(go) { const m = eng.cur; if (m.pvw && m.pvw === m.pgm && !m.trans) toast('Preview is showing the live input. Click another input to choose what goes live next.'); else go(); }
/** Clicking an input only ever puts it in Preview, even when it is already live. */
function preview(id, m = eng.cur) { if (!eng.get(id) || m.trans) return; m.pvw = id; names_(); tiles(); save(); }

// ---------- mixes ----------
const screens = (eng.screens = new Screens(eng, {
  plugged: (d) => toast(`${d.name} was plugged in. Showing ${sourceName(screens.source(d.id))} on it.`, 'Turn off', () => screens.hide(d.id)),
  changed: () => { mixBar(); tiles(); if (tab === 'out') panel(); if (screens.ready) save(); },
}));
const vcam = (eng.vcam = new Vcam(eng, (msg) => { mixBar(); tiles(); if (tab === 'out') panel(); if (screens.ready) save(); if (msg) toast(msg); }));
const mixName = (id) => (eng.mixes.find((m) => m.id === id) || eng.main).name;
const sourceName = (s) => (s === 'main' ? 'the main show' : eng.mixes.find((m) => m.id === s)?.name || eng.get(s)?.name || 'the main show');
/** The feed a destination uses: its quality, taken from its mix. */
const feedOf = (d) => (d.mix && eng.mixes.some((m) => m.id === d.mix) ? d.mix + ':' : '') + d.feed;
/** Where a mix goes, in words. */
function goesTo(m) {
  const l = [...dests.filter((d) => (m === eng.main ? !feedOf(d).includes(':') : d.mix === m.id) && (d.on || active(d.id) || dueAt.has(d.id))).map((d) => d.name),
    ...[...screens.open.keys()].filter((id) => screens.source(id) === m.id).map((id) => screens.list.find((d) => d.id === id)?.name || 'a screen'), ...(vcam.used.includes(m.id) ? ['camera'] : []), ...(m.rec ? ['recording'] : [])];
  return l.join(', ');
}
function useMix(m) { eng.cur = m; $('pgm').replaceChildren(m.canvas); $('ftb').classList.toggle('on', !!m.ftbTarget); $('tbar').value = 0; flip = false; all(); }
function addMix(saved) {
  const free = [2, 3, 4].map((n) => 'm' + n).find((id) => !eng.mixes.some((m) => m.id === id));
  if (!saved && (!free || eng.mixes.length >= MAX_MIXES)) return;
  const m = new Mix(eng, saved?.id || free, saved?.name || 'Mix ' + free.slice(1));
  // A new mix starts as a copy of the main one, so nothing goes black when it is put on a screen.
  Object.assign(m, saved ? { rec: !!saved.rec, pgm: eng.get(saved.pgm) ? saved.pgm : null, pvw: eng.get(saved.pvw) ? saved.pvw : null } : { pgm: eng.pgm, pvw: eng.pvw });
  (saved?.overlays || []).forEach((id, n) => { if (eng.get(id)) m.overlays[n].id = id; });
  eng.mixes.push(m); eng.mixes.sort((a, b) => (a === eng.main ? -1 : b === eng.main ? 1 : a.id < b.id ? -1 : 1));
  if (!saved) { useMix(m); save(); }
  return m;
}
function removeMix(m) {
  if (eng.feedsOf(m).length) return toast(`${m.name} is being streamed or recorded. Stop that first.`);
  if (screens.used.includes(m.id)) return toast(`${m.name} is showing on a screen. Choose something else for that screen first.`);
  if (vcam.used.includes(m.id)) return toast(`${m.name} is showing on the camera. Choose something else for the camera first.`);
  const back = dests.filter((d) => d.mix === m.id); back.forEach((d) => { delete d.mix; });
  eng.mixes = eng.mixes.filter((x) => x !== m);
  if (eng.cur === m) useMix(eng.main); else all();
  save();
  const kept = { id: m.id, name: m.name, rec: m.rec, pgm: m.pgm, pvw: m.pvw, overlays: m.overlays.map((o) => o.id) };
  toast(`${m.name} closed.${back.length ? ` ${back.map((d) => d.name).join(' and ')} will now send the main show.` : ''}`, 'Undo', () => {
    if (eng.mixes.length >= MAX_MIXES || eng.mixes.some((x) => x.id === kept.id)) return toast('Another mix has taken its place.');
    const x = addMix(kept); back.forEach((d) => { if (dests.includes(d) && !d.mix && !active(d.id)) d.mix = x.id; }); useMix(x); save();
  });
}
function mixBar() {
  const to = goesTo(eng.cur);
  $('mixes').replaceChildren(...eng.mixes.map((m) => {
    const b = h('button', { 'aria-pressed': String(m === eng.cur), title: goesTo(m) ? 'Goes to ' + goesTo(m) : 'Not sent anywhere yet', onclick: () => useMix(m) }, m.name);
    return m === eng.main ? b : h('span', { class: 'mixTab' }, b, h('button', { class: 'mixX', 'aria-pressed': String(m === eng.cur), title: `Close ${m.name}`, 'aria-label': `Close ${m.name}`, onclick: () => removeMix(m) }, '\u00d7'));
  }),
    ...(eng.mixes.length < MAX_MIXES ? [h('button', { class: 'quiet', title: 'Another live picture, switched separately, for a screen, a stream or a recording', onclick: () => { addMix(); tab = 'out'; panel(); } }, '+ Add mix')] : []),
    ...(eng.mixes.length > 1 || to ? [h('span', { class: 'to' }, to ? `${eng.cur.name} goes to: ${to}` : `${eng.cur.name} is not sent anywhere yet. Choose where in Outputs.`)] : []));
}

const syncReplay = guard(async () => {
  const want = [...eng.inputs.values()].some((i) => i.type === 'replay');
  if (want) await eng.startFeed('replay'); else eng.stopFeed('replay');
});
const CLIPS = { 15: '15 s', 30: '30 s', 60: '60 s', 120: '2 min' };
const syncClips = guard(async () => {
  $('clips').hidden = !eng.set.clips;
  if (eng.set.clips) await eng.startFeed('clip'); else eng.stopFeed('clip');
});
const lengthText = (s) => (s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` : `${s} seconds`);
const saveClip = guard(async (secs) => {
  if (!eng.set.clips) throw new Error('Clips are off. Turn them on in the Go live tab.');
  const r = await eng.saveClip(secs);
  toast(`Clip saved: the last ${lengthText(r.secs)}${r.secs < secs - 1 ? ', which is all there was so far' : ''}`, 'Open folder', () => studio.call('openClips'));
  return r;
});
const replay = guard(async (secs = 8, speed = 0.5) => {
  let i = [...eng.inputs.values()].find((x) => x.type === 'replay');
  if (!i) { i = await add('replay'); return toast('Replay is now recording in the background. Press Replay again after the action.'); }
  await eng.playReplay(i, secs, speed);
});

// ---------- dialogs ----------
function dialog(title, ...body) {
  const d = $('dlg');
  d.classList.remove('wideDlg', 'ndiDlg', 'placeDlg');
  d.replaceChildren(h('h2', {}, title), ...body);
  if (!d.open) d.showModal();
  return d;
}
const close = () => $('dlg').close();
const buttons = (label, fn) => h('div', { class: 'end' }, h('button', { onclick: close }, 'Cancel'), h('button', { class: 'primary', onclick: fn }, label));

/** A menu of connected cameras or sound devices. It keeps itself up to date while it is open. */
function deviceMenu(o) {
  let list = [], asked = false, run = 0;
  const md = navigator.mediaDevices, sel = h('select', { id: o.id, disabled: true, onchange: () => o.picked?.(list[sel.selectedIndex]) }, h('option', {}, o.looking)), note = help('');
  const go = h('button', { class: 'primary', disabled: true, onclick: () => { const c = list[sel.selectedIndex]; if (!c) return; close(); o.add(c); } }, o.button);
  // Live Studio's own camera is left out: its output would show itself forever.
  const devices = async () => (await md.enumerateDevices()).filter((d) => d.kind === o.kind && !['default', 'communications'].includes(d.deviceId) && !d.label.startsWith(VCAM));
  const look = async () => {
    const me = ++run;
    let dev = await devices().catch(() => []);
    // Names stay hidden until a device has been allowed once.
    if (!asked && dev.some((d) => !d.label)) { asked = true; await md.getUserMedia(o.ask).then((s) => s.getTracks().forEach((t) => t.stop())).catch(() => {}); dev = await devices().catch(() => []); }
    if (me !== run || !sel.isConnected) return;
    const was = list[sel.selectedIndex]?.id, seen = {}, total = {};
    for (const d of dev) total[d.label] = (total[d.label] || 0) + 1;
    list = dev.map((d) => {
      const nth = (seen[d.label] = (seen[d.label] ?? -1) + 1), plain = d.label.replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '') || o.unnamed;
      return { id: d.deviceId, label: d.label, nth, name: total[d.label] > 1 ? `${plain} (${nth + 1})` : plain };
    });
    sel.replaceChildren(...(list.length ? list.map((c) => h('option', {}, c.name)) : [h('option', {}, o.none)]));
    sel.selectedIndex = Math.max(0, list.findIndex((c) => c.id === was));
    sel.disabled = go.disabled = !list.length;
    note.textContent = o.note(list.length);
    if (list[sel.selectedIndex]?.id !== was) o.picked?.(list[sel.selectedIndex]);
  };
  const d = dialog(o.title, field(o.label, sel), note, ...o.extra, h('div', { class: 'end' }, h('button', { onclick: close }, 'Cancel'), go));
  const changed = () => { if (sel.isConnected && d.open) look(); else md.removeEventListener('devicechange', changed); };
  md.addEventListener('devicechange', changed);
  look();
}
function chooseCamera() {
  let res = '2160', fps = 30;
  deviceMenu({ kind: 'videoinput', id: 'cam-pick', ask: { video: true }, title: 'Add a camera or capture card', label: 'Camera', looking: 'Looking for cameras...', none: 'No camera found', unnamed: 'Unnamed camera', button: 'Add camera',
    note: (n) => (n ? `${n} ${n === 1 ? 'camera' : 'cameras'} found. Plug in another and it appears in the list by itself.` : 'Plug in a camera or capture card and it appears here by itself. You can also use a phone as a camera through "Network stream".'),
    extra: [field('Resolution', pick({ 2160: '4K if available', 1080: '1080p', 720: '720p' }, res, (v) => (res = v))), field('Frame rate', pick({ 30: '30 fps', 60: '60 fps' }, fps, (v) => (fps = +v)))],
    add: (c) => add('camera', { label: c.label, nth: c.nth, res, fps }, c.name) });
}
function chooseMic(after) {
  const bar = h('i'), lv = h('div', { class: 'lv recLv' }, bar), say = help(''); let run = 0, off = () => {};
  /** Shows the level of the chosen device, so the right one is easy to recognise before it is added. */
  const picked = async (c) => {
    const me = ++run; off(); off = () => {}; say.textContent = ''; if (!c) return;
    const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: c.id }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).catch(() => null);
    if (!s) { if (me === run) say.textContent = 'This device could not be opened. Another program may be using it.'; return; }
    const stop = () => { s.getTracks().forEach((t) => t.stop()); src.disconnect(); bar.style.transform = ''; }, src = eng.ac.createMediaStreamSource(s), an = eng.ac.createAnalyser(); src.connect(an);
    if (me !== run || !bar.isConnected) return stop();
    off = stop; say.textContent = 'Speak or play something. If the bar moves, this is the right one.';
    let l = -90; const t = setInterval(() => { if (me !== run || !bar.isConnected || !$('dlg').open) { clearInterval(t); if (me === run) { run++; off(); off = () => {}; } return; } l = Math.max(eng.level(an), l - 3); bar.style.transform = `scaleX(${Math.max(0, 1 + l / 60)})`; }, 50);
  };
  deviceMenu({ kind: 'audioinput', id: 'mic-pick', ask: { audio: true }, title: 'Add a microphone or audio device', label: 'Audio input', looking: 'Looking for audio devices...', none: 'No audio input found', unnamed: 'Unnamed device', button: 'Add audio input', picked,
    note: (n) => (n ? `${n} audio ${n === 1 ? 'input' : 'inputs'} found. Plug in another and it appears in the list by itself.` : 'Plug in a microphone, mixer or audio interface and it appears here by itself.'),
    extra: [lv, say], add: async (c) => { const i = await add('mic', { label: c.label, nth: c.nth }, c.name.split(' (')[0] + (/ \(\d+\)$/.exec(c.name)?.[0] || '')); after?.(i); return i; } });
}
const chooseScreen = guard(async () => {
  const s = await studio.call('sources');
  let sys = false;
  dialog('Choose a screen or window', studio.mac ? null : check('Also capture the sound playing on this PC', false, (v) => (sys = v)),
    h('div', { class: 'pick' }, s.map((x) => h('button', { onclick: async () => { close(); const i = await add('screen', { source: x.id, sourceName: x.name, sys }, x.name); if (sys) { i.audio.mute = false; eng.mix(); strips(); tiles(); } } }, h('img', { src: x.thumb, alt: '' }), h('span', {}, x.name)))),
    h('div', { class: 'end' }, h('button', { onclick: close }, 'Cancel')));
});
function chooseNet() {
  let url = '', listen = false;
  const ip = info.ips?.[0] || 'this-pc';
  const inp = typed('text', '', (v) => (url = v.trim()), { placeholder: 'rtsp://camera-address/stream', style: 'width:100%' });
  const hint = help('Works with IP cameras (rtsp), SRT and RTMP senders, and web streams (m3u8).');
  dialog('Add a network stream',
    field('How', pick({ pull: 'Connect to an address', rtmp: 'Wait for a phone, drone or OBS (RTMP)', srt: 'Wait for a sender (SRT)' }, 'pull', (v) => {
      listen = v !== 'pull';
      const port = 1935 + Math.floor(Math.random() * 500);
      url = v === 'rtmp' ? `rtmp://0.0.0.0:${port}/live/input` : v === 'srt' ? `srt://0.0.0.0:${port}?mode=listener` : '';
      inp.value = url; inp.disabled = listen;
      hint.textContent = listen ? `In the sending app on the same network, enter: ${v === 'rtmp' ? `rtmp://${ip}:${port}/live/input` : `srt://${ip}:${port}`}   ${os('Windows')} may ask to allow network access.` : 'Works with IP cameras (rtsp), SRT and RTMP senders, and web streams (m3u8).';
      hint.style.userSelect = 'text';
    })), field('Address', inp), hint,
    buttons('Add', guard(async () => { if (!url) throw new Error('Enter an address first.'); close(); const i = await add('net', { url, listen }); if (listen) { i.p.hint = hint.textContent; panel(); save(); } })));
}
const chooseNdi = guard(async (done) => {
  await studio.call('ndiSources'); // starts looking, and says so if NDI is missing
  let low = false, seen = null;
  const list = h('div', { class: 'pick' }), note = help('Click the picture you want to add.'), thumbs = new NdiThumbs(), cards = new Map();
  const title = h('h3', {}, 'Searching for NDI sources'), tip = help('This usually takes a few seconds.');
  const radar = h('div', { class: 'radar', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('b'));
  const search = h('div', { class: 'searching', role: 'status' }, radar, title, tip), began = performance.now();
  const area = h('div', { class: 'ndiArea' }, note, list, search);
  const d = dialog('Choose an NDI source', area,
    field('Quality', pick({ full: 'Full quality', low: 'Low bandwidth preview' }, 'full', (v) => (low = v === 'low'))),
    help(os('Cameras, phones, computers and other vMix or OBS machines that send NDI on the same network appear here by themselves. If Windows asks, allow network access.')),
    h('div', { class: 'end' }, h('button', { onclick: close }, 'Cancel')));
  d.classList.add('ndiDlg');
  const look = async () => {
    if (!d.open || !list.isConnected) return thumbs.close();
    const names = await studio.call('ndiSources').catch(() => []);
    if (!d.open || !list.isConnected) return thumbs.close();
    if (JSON.stringify(names) !== seen) {
      seen = JSON.stringify(names);
      area.classList.toggle('found', names.length > 0);
      thumbs.sync(names);
      for (const n of names) if (!cards.has(n)) {
        const c = thumbs.card(n), [, pc, src] = /^(.*?) \((.+)\)$/.exec(n) || [null, '', n];
        cards.set(n, h('button', { title: n, onclick: () => { thumbs.close(); close(); done(n, low); } }, h('div', { class: 'ndiPic' }, c.cv, c.say), h('b', {}, src), h('span', {}, pc)));
      }
      for (const n of cards.keys()) if (!names.includes(n)) cards.delete(n);
      list.replaceChildren(...names.map((n) => cards.get(n)));
    }
    if (!names.length && performance.now() - began > 10000) { title.textContent = 'Still searching'; tip.textContent = os('Check that the other device is sending NDI and is on the same network, and that Windows Firewall allows Live Studio.'); }
    setTimeout(look, 700);
  };
  d.addEventListener('close', () => thumbs.close(), { once: true });
  look();
});
const addNdi = () => chooseNdi((source, low) => add('ndi', { source, low }, source.replace(/^.*\((.+)\)$/, '$1')));
function chooseWeb() {
  let url = 'https://', size = '1920x1080';
  dialog('Add a web page', field('Address', typed('text', url, (v) => (url = v.trim()))), field('Size', pick({ '1920x1080': '1920 x 1080', '3840x2160': '3840 x 2160', '1280x720': '1280 x 720' }, size, (v) => (size = v))),
    help('Useful for scoreboards, alerts, chat and slides. Pages with a see-through background work as overlays.'),
    buttons('Add', () => { close(); const [w, hh] = size.split('x').map(Number); add('web', { url, w, h: hh }); }));
}
// ---------- LUTs ----------
prepareLuts();
/** A small still of the input (or a sample picture) with one LUT applied. */
function still(i) {
  const cv = h('canvas', { width: 320, height: 180 }), c = cv.getContext('2d'), e = i.el, w = e?.videoWidth || e?.naturalWidth || e?.displayWidth || e?.width || 0, hh = e?.videoHeight || e?.naturalHeight || e?.displayHeight || e?.height || 0;
  if (w && (e.tagName !== 'VIDEO' || e.readyState >= 2)) { const s = Math.max(320 / w, 180 / hh); c.drawImage(e, (320 - w * s) / 2, (180 - hh * s) / 2, w * s, hh * s); return cv; }
  const sky = c.createLinearGradient(0, 0, 0, 120); sky.addColorStop(0, '#5b8fc7'); sky.addColorStop(1, '#cfdfe8'); c.fillStyle = sky; c.fillRect(0, 0, 320, 120);
  c.fillStyle = '#5e7f45'; c.fillRect(0, 115, 320, 65);
  ['#f1c9a5', '#c68642', '#8d5524'].forEach((k, n) => { c.fillStyle = k; c.beginPath(); c.arc(80 + n * 80, 88, 25, 0, 7); c.fill(); c.fillStyle = ['#b03a48', '#e8e4da', '#2b3a55'][n]; c.beginPath(); c.roundRect(50 + n * 80, 118, 60, 70, 14); c.fill(); });
  return cv;
}
function lutThumb(i, lut, mix = 100, src = still(i)) {
  const cv = h('canvas', { width: 320, height: 180 });
  cv.getContext('2d').drawImage(process(src, 320, 180, 320, { bright: 100, contrast: 100, sat: 100 }, null, { ...GRADE, lut, mix }), 0, 0);
  return cv;
}
const loadLut = async (name) => { if (name.startsWith('file:') && !hasLut(name)) addCube(name, await studio.call('readLut', name.slice(5))); };
function lutGallery(i) {
  let grp = 'all', run = 0;
  const src = still(i), grid = h('div', { class: 'thirds' }), tabs = h('div', { class: 'row' });
  const use = (id) => { i.grade.lut = id; i.grade.on = true; if (!i.grade.mix) i.grade.mix = 100; close(); save(); panel(); };
  const show = () => {
    tabs.replaceChildren(...Object.entries({ all: 'All', ...LUT_GROUPS }).map(([k, t]) => h('button', { class: k === grp ? 'primary' : '', 'aria-pressed': String(k === grp), onclick: () => { grp = k; show(); } }, t)));
    const own = [...new Set([...eng.inputs.values()].map((x) => x.grade.lut).filter((n) => n.startsWith('file:') && hasLut(n)))];
    const ids = ['', ...Object.keys(LUTS).filter((k) => grp === 'all' || LUTS[k].g === grp), ...(grp === 'all' ? own : [])];
    const me = ++run, cards = ids.map((id) => h('button', { class: id === i.grade.lut ? 'cur' : '', onclick: () => use(id) }, h('canvas', { width: 320, height: 180 }), h('span', {}, id ? lutLabel(id) : 'No LUT')));
    grid.replaceChildren(...cards);
    // One thumbnail at a time, so a live show is never held up.
    const next = (n) => { if (me !== run || n >= ids.length || !grid.isConnected) return; cards[n].firstChild.replaceWith(lutThumb(i, ids[n], 100, src)); setTimeout(next, 12, n + 1); };
    setTimeout(next, 0, 0);
  };
  show();
  dialog('Choose a LUT', help('Shown on ' + (i.el ? 'your own picture.' : 'a sample picture, because this input has none right now.') + ' You can set the strength afterwards.'), tabs, grid,
    h('div', { class: 'end' }, h('button', { onclick: guard(async () => { const f = await studio.call('pickLut'); if (!f) return; await loadLut('file:' + f); use('file:' + f); }) }, 'Import a .cube LUT'), h('button', { onclick: close }, 'Cancel')));
  $('dlg').classList.add('wideDlg');
}

// ---------- lower-third gallery ----------
function thirdCanvas(id, p, w) {
  const cv = h('canvas', { width: w * 2, height: Math.round(w * 7 / 8) }), t = THIRDS[id];
  const q = id === p.style ? p : applyStyle({ ...p }, id);
  const paint = (k) => {
    const c = cv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0);
    const g = c.createLinearGradient(0, 0, cv.width, cv.height); g.addColorStop(0, '#6b7a8c'); g.addColorStop(1, '#35404d'); c.fillStyle = g; c.fillRect(0, 0, cv.width, cv.height);
    // Zoom in on the part of the frame the graphic uses.
    const vw = t.wide ? 1920 : 1100, vh = vw * 7 / 16, vx = q.pos === 'right' ? 1920 - vw : q.pos === 'center' ? 960 - vw / 2 : 0;
    c.scale(cv.width / vw, cv.width / vw); c.translate(-vx, vh - (t.wide ? 1080 : 1060)); drawThird(c, { ...q, anim: 'template' }, k);
  };
  let run = 0;
  cv.play = () => { const me = ++run, t0 = performance.now(); const f = () => { if (me !== run) return; const k = Math.min(1, (performance.now() - t0) / 800); paint(k); if (k < 1) requestAnimationFrame(f); }; f(); };
  paint(1); cv.title = t.label;
  return cv;
}
function gallery(p, done) {
  let cat = 'all';
  const grid = h('div', { class: 'thirds' }), tabs = h('div', { class: 'row' });
  const show = () => {
    tabs.replaceChildren(...Object.entries({ all: 'All', ...CATEGORIES }).map(([k, t]) => h('button', { class: k === cat ? 'primary' : '', 'aria-pressed': String(k === cat), onclick: () => { cat = k; show(); } }, t)));
    grid.replaceChildren(...Object.entries(THIRDS).filter(([, t]) => cat === 'all' || t.cat === cat).map(([id, t]) => {
      const cv = thirdCanvas(id, p, 280);
      return h('button', { class: id === p.style ? 'cur' : '', onpointerenter: cv.play, onfocus: cv.play, onclick: () => { close(); done(id); } }, cv, h('span', {}, t.label));
    }));
  };
  show();
  dialog('Choose a lower third', help('Point at a style to see it move. Your text is kept, and every colour can be changed afterwards.'), tabs, grid, h('div', { class: 'end' }, h('button', { onclick: close }, 'Cancel')));
  $('dlg').classList.add('wideDlg');
}
const chooseTitle = () => gallery(upgradeTitle({ line1: 'Your name', line2: 'Role or topic', style: '', pos: 'left' }), (id) => add('title', applyStyle({ line1: 'Your name', line2: 'Role or topic' }, id), THIRDS[id].label));

function addDialog() {
  const go = { camera: chooseCamera, mic: () => chooseMic(), screen: chooseScreen, title: chooseTitle, ndi: addNdi, net: chooseNet, web: chooseWeb,
    media: guard(async () => { const f = await studio.call('pickFiles'); close(); for (const file of f) await add('media', { file }, file.split(/[\\/]/).pop()); }) };
  go.slides = guard(async () => { const f = await studio.call('pickSlides'); close(); for (const file of f) { const i = await add('slides', { file }, file.split(/[\\/]/).pop()); if (i.status) toast(i.status); } });
  dialog('Add input', h('div', { class: 'pick' }, Object.entries(TYPES).map(([t, d]) => h('button', { onclick: () => (go[t] ? go[t]() : (close(), add(t))) }, d.label))),
    h('div', { class: 'end' }, h('button', { onclick: close }, 'Cancel')));
}

// ---------- tiles, overlays, mixer ----------
const tileCv = new Map();
/** A video that is not playing makes no sound, even with its sound on. */
const waiting = (i) => i.type === 'media' && !!i.mediaEl && (i.mediaEl.paused || i.mediaEl.ended);
function setSound(i, on) {
  i.audio.mute = !on;
  if (on && waiting(i)) { if (i.mediaEl.ended) i.mediaEl.currentTime = 0; i.mediaEl.play().catch(() => {}); }
  eng.mix(); strips(); tiles(); save();
}
function tiles() {
  const list = [...eng.inputs.values()];
  for (const id of tileCv.keys()) if (!eng.inputs.has(id)) tileCv.delete(id);
  refill($('tiles'), () => (list.length ? list.map((i, n) => {
    let cv = tileCv.get(i.id);
    if (!cv) { cv = h('canvas', { width: 240, height: 135 }); tileCv.set(i.id, cv); }
    const M = eng.cur, live = M.live.includes(i.id), other = eng.mixes.filter((m) => m !== M && m.live.includes(i.id));
    return h('div', { class: 'tile' + (live ? ' g' : '') + (i.id === M.pvw ? ' p' : ''), title: 'Click to show in Preview. "Take live" puts it on air.', onclick: () => preview(i.id) }, cv,
      h('button', { class: 'x', title: 'Close this input', 'aria-label': 'Close ' + i.name, onclick: (e) => { e.stopPropagation(); remove(i); } }, '\u00d7'),
      h('div', { class: 'nm' }, h('b', {}, String(n + 1)), h('span', { title: i.name }, i.name), ...other.map((m) => h('em', { title: 'Live in ' + m.name }, m.name))),
      i.status ? h('div', { class: 'st' }, i.status) : null,
      i.type === 'slides' && i.pics ? h('div', { class: 'pg' }, h('button', { title: 'Previous slide', 'aria-label': 'Previous slide', disabled: i.p.page <= 1, onclick: (e) => { e.stopPropagation(); turn(i, -1); } }, '\u2039'), h('span', { class: 'num' }, `Slide ${i.p.page} of ${i.pages}`), h('button', { title: 'Next slide', 'aria-label': 'Next slide', disabled: i.p.page >= i.pages, onclick: (e) => { e.stopPropagation(); turn(i, 1); } }, '\u203a')) : null,
      h('div', { class: 'acts' }, h('button', { onclick: (e) => { e.stopPropagation(); M.take(i.id); all(); } }, 'Take live'),
        i.node ? h('button', { class: i.audio.mute ? 'on' : waiting(i) ? '' : 'primary', title: i.audio.mute ? 'Viewers cannot hear this input' : waiting(i) ? 'This video is not playing. Click to play it with sound.' : 'Viewers hear this input, even when its picture is not live', 'aria-pressed': String(!i.audio.mute && !waiting(i)), onclick: (e) => { e.stopPropagation(); setSound(i, i.audio.mute || waiting(i)); } }, i.audio.mute ? 'Sound off' : waiting(i) ? 'Play sound' : 'Sound on') : null,
        h('button', { onclick: (e) => { e.stopPropagation(); select(i.id); } }, 'Settings')));
  }) : [h('p', { class: 'empty' }, 'No inputs yet. Choose "Add input" to connect a camera, screen, video file, network stream or graphics.')]));
}
function overlays() {
  const opts = { '': 'Overlay: empty', ...Object.fromEntries([...eng.inputs.values()].filter((i) => i.type !== 'mic').map((i) => [i.id, i.name])) };
  $('overlays').replaceChildren(...eng.cur.overlays.map((o, n) => h('div', { class: 'ov' },
    pick(opts, o.id, (v) => { o.id = v; if (!v) o.on = false; all(); save(); }),
    h('button', { class: o.on ? 'on' : '', disabled: !o.id, onclick: () => overlay(n) }, o.on ? `Hide ${n + 1}` : `Show ${n + 1}`))));
}
function overlay(n, m = eng.cur) { const o = m.overlays[n]; if (!o?.id) return; o.on = !o.on; if (o.on) eng.onAir(o.id); eng.mix(); all(); }

const mixer = new MixerWindow(eng, { h, field, range, check, pick, help, toast: (t) => toast(os(t)), save, setSound, connect: (i) => connect(i), changed: () => strips(), hearing: () => listen.on });
const lvEls = new Map();
function strips() {
  lvEls.clear();
  const mk = (id, name, vol, mute, onVol, onMute) => {
    const bar = h('i'); lvEls.set(id, bar);
    return h('div', { class: 'strip' }, h('span', { title: name }, name), onMute ? h('button', { class: mute ? 'on' : '', onclick: onMute }, mute ? 'Muted' : 'Mute') : h('span'),
      h('div', { class: 'lv' }, bar), h('input', { type: 'range', min: 0, max: 150, value: vol, 'aria-label': name + ' volume', oninput() { onVol(+this.value); } }));
  };
  const src = [...eng.inputs.values()].filter((i) => i.node);
  refill($('strips'), () => [mk('*', 'Everything (what viewers hear)', eng.set.master, false, (v) => { eng.set.master = v; eng.mix(); save(); }),
    ...src.map((i) => mk(i.id, i.name, i.audio.vol, i.audio.mute, (v) => { i.audio.vol = v; eng.mix(); save(); }, () => setSound(i, i.audio.mute))),
    src.length ? '' : h('p', { class: 'help' }, 'Microphones, videos and streams with sound appear here.')]);
  mixer.refresh();
}

// ---------- output control ----------
const active = (id) => { const s = sinks.get(id); return s && !['stopped', 'error'].includes(s.state); };
const anyLive = () => dests.some((d) => active(d.id));
// One at a time, so two destinations pressed together never open the same encoder twice.
let queue = Promise.resolve();
const start = (d) => (queue = queue.catch(() => {}).then(() => (active(d.id) ? null : open_(d))));
const open_ = async (d) => {
  const o = { ...d, feed: feedOf(d) }, f = await eng.startFeed(o.feed);
  sinks.set(o.id, { state: 'connecting', bytes: 0 });
  try { await studio.call('startSink', { ...o, codec: f.spec.codec, hold: eng.set.hold }); } catch (e) { sinks.delete(o.id); release(o.feed); throw e; }
};
function release(feed) {
  const used = [...dests, ...recs].some((d) => feedOf(d) === feed && active(d.id));
  if (!used) eng.stopFeed(feed);
}
let recs = [{ id: 'rec', feed: 'main', kind: 'file', name: 'Live Studio' }];
let recVert = false;
const pair = { on: false, pic: '', snd: '*' }; // on: advanced recording; what to record: '' is the live output, '*' is everything viewers hear
let pairLv = null;
/** What Record saves: the live output, unless advanced recording is on. Closed inputs fall back to it too. */
const chosen = () => (!pair.on ? { pic: '', snd: '*' } : { pic: eng.get(pair.pic) ? pair.pic : '', snd: eng.get(pair.snd) ? pair.snd : '*' });
const recording = () => recs.some((r) => active(r.id));
function pairChoices() {
  const sw = check('Record one input with one sound', pair.on, (v) => { pair.on = v; panel(); });
  sw.querySelector('input').disabled = recording(); pairLv = null;
  if (!pair.on) return [sw];
  const c = chosen(), list = [...eng.inputs.values()], lock = recording(), named = (l) => Object.fromEntries(l.map((i) => [i.id, i.name]));
  const pics = { '': 'Live output (what viewers see)', ...named(list.filter((i) => i.id === c.pic || (i.type !== 'mic' && !isOverlayType(i) && !(i.mediaEl && !i.el)))) };
  const snds = { '*': 'Everything viewers hear', ...named(list.filter((i) => i.node || i.id === c.snd)) };
  const a = pick(pics, c.pic, (v) => { pair.pic = v; save(); panel(); }), b = pick(snds, c.snd, (v) => { pair.snd = v; save(); panel(); });
  a.disabled = b.disabled = lock; pairLv = h('i');
  return [sw, field('Picture', a), field('Sound', b), h('div', { class: 'lv recLv', title: 'Level of the chosen sound' }, pairLv),
    help(lock ? 'These are locked until you stop recording.' : c.pic || c.snd !== '*' ? `Record saves ${c.pic ? '"' + eng.get(c.pic).name + '"' : 'the live output'} with ${c.snd === '*' ? 'everything viewers hear' : 'the sound of "' + eng.get(c.snd).name + '"'} in one file. It does not change what viewers see or hear.` : 'Choose the input to record, and the sound to go with it.')];
}
const noKey = (d) => d.kind === 'rtmp' && !keys[d.id] && PRESETS_NEED_KEY(d);
const dueAt = new Map(), liveAt = new Map(); // destination id -> when it will go live, and when it did
const stopDest = (d) => studio.call('stopSink', d.id);
/** Puts one destination on air, whatever the others are doing. */
async function begin(d) {
  dueAt.delete(d.id);
  if (noKey(d)) { tab = 'live'; panel(); throw new Error(`Enter the stream key for ${d.name} first.`); }
  if (!anyLive()) { plan.started = performance.now(); usedBase = 0; plan.used = 0; }
  await start(d);
}
function later(d, mins) {
  if (noKey(d)) throw new Error(`Enter the stream key for ${d.name} first.`);
  dueAt.set(d.id, { at: Date.now() + mins * 60000, told: mins * 60 <= 15 }); panel(); mixBar();
}
function cancelLater(id) { dueAt.delete(id); panel(); mixBar(); }
const span = (ms) => { const s = Math.max(0, Math.round(ms / 1000)), p = (n) => String(n).padStart(2, '0'); return (s >= 3600 ? Math.floor(s / 3600) + ':' + p(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + p(s % 60); };
const destText = (d) => {
  const s = sinks.get(d.id), due = dueAt.get(d.id);
  if (due) return `Goes live in ${span(due.at - Date.now())}`;
  if (s?.state === 'live' && !s.msg) return `Live for ${span(Date.now() - (liveAt.get(d.id) || Date.now()))}`;
  if (active(d.id) || s?.msg) return `${stateText[s.state]}${s.msg ? ': ' + s.msg : ''}${untilText(s)}`;
  return `Off. ${FEEDS[d.feed]}${PRESETS_NEED_KEY(d) ? (keys[d.id] ? ', key saved' : ', key needed') : ''}`;
};
setInterval(() => {
  for (const [id, x] of [...dueAt]) {
    const d = dests.find((y) => y.id === id), left = x.at - Date.now();
    if (!d) { dueAt.delete(id); continue; }
    if (left <= 0) guard(async () => { await begin(d); toast(`${d.name} is going live now.`); all(); })();
    else if (left < 10500 && !x.told) { x.told = true; toast(`${d.name} goes live in 10 seconds.`, 'Cancel', () => cancelLater(id)); }
  }
  if (tab === 'live') for (const e of document.querySelectorAll('#panel [data-dest]')) { const d = dests.find((y) => y.id === e.dataset.dest); if (d && e.textContent !== destText(d)) e.textContent = destText(d); }
}, 250);
/** Which mix a destination sends. A new mix can be made right there. */
function mixPick(d) {
  const more = eng.mixes.length < MAX_MIXES ? { new: '+ New mix' } : {};
  const p = pick({ ...Object.fromEntries(eng.mixes.map((m) => [m.id, m === eng.main ? 'Main (mix 1)' : m.name])), ...more }, mixIn(d), (v) => {
    if (v === 'new') { const was = eng.cur, m = addMix(); useMix(was); v = m.id; toast(`${m.name} added for ${d.name}. It shows the same picture as Main until you switch it.`, 'Switch it', () => useMix(m)); }
    if (v === 'main') delete d.mix; else d.mix = v;
    save(); all();
  });
  p.disabled = active(d.id); if (p.disabled) p.title = 'Stop this destination to change its mix';
  return p;
}
const goLive = guard(async () => {
  const on = dests.filter((d) => d.on);
  if (anyLive()) { dueAt.clear(); await Promise.all(dests.filter((d) => active(d.id)).map(stopDest)); all(); return; }
  if (!on.length) { tab = 'live'; panel(); throw new Error('Add a destination and tick it first.'); }
  const missing = on.filter(noKey);
  if (missing.length) { tab = 'live'; panel(); throw new Error(`Enter the stream key for ${missing.map((d) => d.name).join(' and ')} first.`); }
  for (const d of on) await begin(d);
  all();
});
const PRESETS_NEED_KEY = (d) => /youtube|facebook|twitch/.test(d.url);
const record = guard(async () => {
  if (recording()) await Promise.all(recs.filter((r) => active(r.id)).map((r) => studio.call('stopSink', r.id)));
  else {
    const c = chosen(), own = !!c.pic || c.snd !== '*', src = [c.pic, c.snd].map(eng.get).filter(Boolean);
    if (c.snd !== '*' && !eng.get(c.snd).node) throw new Error(`"${eng.get(c.snd).name}" has no sound right now. Connect it, or choose another sound.`);
    const name = 'Live Studio' + (c.pic ? ' ' + eng.get(c.pic).name : '');
    recs = [{ id: 'rec', feed: own ? 'pair' : 'main', kind: 'file', name }, { id: 'rec-v', feed: own ? 'pair-v' : 'vertical', kind: 'file', name: name + ' vertical' },
      ...eng.mixes.filter((m) => m.rec).map((m) => ({ id: 'rec-' + m.id, mix: m.id, feed: 'main', kind: 'file', name: 'Live Studio ' + m.name }))];
    if (own) {
      // A stopped video would record as a still picture without sound.
      for (const i of src) if (waiting(i)) { if (i.mediaEl.ended) i.mediaEl.currentTime = 0; await i.mediaEl.play().catch(() => {}); }
      eng.startPair(c.pic, c.snd);
    }
    try { await start(recs[0]); } catch (e) { eng.stopPair(); throw e; }
    if (recVert) await start(recs[1]);
    for (const r of recs.slice(2)) await start(r);
  }
  all();
});
studio.on('sink', (s) => {
  const was = sinks.get(s.id);
  sinks.set(s.id, s);
  if (s.state === 'live') { if (!liveAt.has(s.id)) liveAt.set(s.id, Date.now()); } else if (!active(s.id)) liveAt.delete(s.id);
  if (s.state === 'stopped' || s.state === 'error') {
    const o = [...dests, ...recs].find((d) => d.id === s.id);
    if (dests.includes(o)) usedBase += s.bytes;
    if (o) release(feedOf(o));
    if (s.state === 'stopped' && s.file) toast('Recording saved: ' + s.file.split(/[\\/]/).pop());
  }
  if (s.state === 'error') toast(s.msg);
  if (was?.state !== s.state) { if (tab === 'live') panel(); mixBar(); header(); }
});
studio.on('need-key', (f) => { const x = eng.feeds.get(f); if (x) x.wantKey = true; });
// The line went dead rather than slow: give the recording and other destinations full quality back.
studio.on('line-silent', (f) => { const x = eng.feeds.get(f); if (x) x.factor = 1; });
studio.on('congested', (f) => {
  const x = eng.feeds.get(f); if (!x) return;
  x.factor = Math.max(0.2, x.factor * 0.7); x.congAt = performance.now();
});
studio.on('net-error', (e) => { const i = eng.get(e.id); if (!i || i.p.listen) return; i.status = i.type === 'net' ? 'Cannot reach this stream, retrying. ' + e.msg.replace(/^(\[[^\]]*\]\s*)+/, '') : e.msg; tiles(); });
studio.on('web-frame', (f) => webFrame(eng.get(f.id), f));
studio.on('remote-cmd', (c) => {
  ({ preview: () => preview(c.id, eng.main), take: () => { eng.take(c.id); all(); }, cut: () => eng.cut(), auto: () => eng.auto(), ftb: () => toggleFtb(eng.main),
    overlay: () => overlay(+c.n, eng.main), replay: () => replay(), clip: () => saveClip(CLIPS[c.s] ? +c.s : 30), record, slide: () => turn(slidesNow(eng.main), +c.d < 0 ? -1 : 1) })[c.cmd]?.();
});
function toggleFtb(m = eng.cur) { m.ftbTarget = m.ftbTarget ? 0 : 1; $('ftb').classList.toggle('on', !!eng.cur.ftbTarget); }

// ---------- side panel ----------
const TABS = { live: 'Go live', input: 'Settings', out: 'Outputs', data: 'Quality', more: 'Tools' };
function panel() {
  $('tabs').replaceChildren(...Object.entries(TABS).map(([k, t]) => h('button', { role: 'tab', 'aria-selected': String(k === tab), onclick: () => { tab = k; panel(); } }, t)));
  const y = $('panel').scrollTop;
  $('panel').replaceChildren(...PANELS[tab]().flat().filter(Boolean));
  $('panel').scrollTop = y;
}
const HOLD = { 2: '2 minutes', 5: '5 minutes', 10: '10 minutes', 30: '30 minutes', 0: 'Until I stop it' };
const untilText = (s) => (s.state === 'reconnecting' && s.until ? `. Trying until ${new Date(s.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '');
const stateText = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting', stopping: 'Finishing', stopped: 'Off', error: 'Stopped with a problem' };
const VIDEO = ['camera', 'screen', 'media', 'net', 'web', 'ndi', 'slides'];
const PANELS = {
  live() {
    return [
      ...dests.map((d) => {
        const s = sinks.get(d.id), a = active(d.id), due = dueAt.has(d.id);
        const wait = pick({ '': 'Go live later', in1: 'In 1 minute', in5: 'In 5 minutes', in10: 'In 10 minutes', in15: 'In 15 minutes', in30: 'In 30 minutes', in60: 'In 1 hour' }, '', guard(async (v) => { try { if (v) later(d, +v.slice(2)); } finally { panel(); } }));
        wait.setAttribute('aria-label', `Start ${d.name} later`);
        return h('div', { class: 'dest' },
          h('div', { class: 'top' }, h('input', { type: 'checkbox', checked: d.on, disabled: a, title: 'Start this one with the Go live button at the top', 'aria-label': `Start ${d.name} with the Go live button at the top`, onchange() { d.on = this.checked; save(); mixBar(); } }), h('b', {}, d.name),
            h('button', { disabled: a, onclick: () => destDialog(d) }, 'Edit')),
          h('div', { class: 's' + (s?.state === 'live' ? ' live' : due ? ' due' : s?.msg ? ' bad' : ''), 'data-dest': d.id }, destText(d)),
          field('Sends', mixPick(d)),
          h('div', { class: 'go' }, ...(a ? [h('button', { class: 'on', onclick: guard(async () => { await stopDest(d); panel(); }) }, 'Stop ' + d.name)]
            : [h('button', { class: 'primary', onclick: guard(async () => { await begin(d); all(); }) }, due ? 'Go live now' : 'Go live'), due ? h('button', { onclick: () => cancelLater(d.id) }, 'Cancel') : wait])));
      }),
      dests.length ? help('Each destination has its own Go live button, so they can start and stop at different times. The Go live button at the top starts every ticked one together.') : null,
      h('h3', {}, 'Add a destination'),
      h('div', { class: 'row' }, Object.entries(PRESETS).map(([, p]) => h('button', { onclick: () => destDialog({ ...p, id: 'd' + Date.now().toString(36), on: true, fresh: true }) }, p.name))),
      help('YouTube accepts 4K in HEVC and AV1. Facebook and Twitch get their own 1080p H.264 stream at the same time.'),
      h('h3', {}, 'If the internet drops'),
      (() => { const p = field('Keep trying for', pick(HOLD, String(eng.set.hold), (v) => { eng.set.hold = +v; save(); })); p.querySelector('select').disabled = anyLive(); return p; })(),
      help('Your show keeps running and Live Studio reconnects by itself. Each platform also has its own limit. On YouTube, turn off Auto-stop for the stream. On Twitch, turn on Disconnect Protection, which allows 90 seconds. Facebook allows 2 to 3 minutes.'),
      h('h3', {}, 'Recording'), help(pair.on ? 'Advanced recording is on. Record saves what you chose under Advanced recording.' : 'Record saves the live output, exactly as viewers see and hear it.'),
      check('Also record a vertical 9:16 copy', recVert, (v) => { recVert = v; panel(); }),
      help(info.recDir ? 'Saved in ' + info.recDir : ''),
      h('button', { onclick: () => studio.call('openRecordings') }, 'Open recordings folder'),
      h('h3', {}, 'Vertical picture'),
      help('Used for vertical recordings, vertical streams and clips. Titles are fitted to the narrow frame.'),
      vertPrev,
      check('Follow the person', eng.set.follow, (v) => { eng.set.follow = v; save(); panel(); }),
      ...(eng.set.follow ? [whoPrev, h('div', { class: 'whoRow' }, whoFace, whoText), whoAuto, help('The main person is recognised by their clothes, headwear and face, so choose them again if they change clothes. People dressed alike can be mixed up.')] : []),
      field(eng.set.follow ? 'When nobody is found' : 'Move left / right', range(eng.set.vertX, 0, 100, 1, '%', (v) => { eng.set.vertX = v; save(); })),
      h('h3', {}, 'Clips'),
      check('Keep the last 2 minutes ready to save', eng.set.clips, (v) => { eng.set.clips = v; syncClips(); save(); }),
      help(os('After a great moment, press a length beside "Save clip" at the top. It saves a vertical 9:16 video with sound, even if you are not streaming or recording. Turn this off if the PC is struggling.')),
      h('button', { onclick: () => studio.call('openClips') }, 'Open clips folder'),
      h('h3', {}, 'Advanced recording'), ...pairChoices(),
    ];
  },
  out() {
    const shows = { ...Object.fromEntries(eng.mixes.map((m) => [m.id, m === eng.main ? 'Main show' : m.name])), ...Object.fromEntries([...eng.inputs.values()].filter((i) => i.type !== 'mic' && !isOverlayType(i)).map((i) => [i.id, 'Only: ' + i.name])) };
    const others = screens.list.filter((d) => !d.here), rec = recording();
    return [
      h('h3', { style: 'margin-top:0' }, 'Camera for Google Meet, Zoom, Facebook'),
      ...(studio.mac ? [help('Not available on a Mac yet. In Google Meet, choose Present now and share the Live Studio window instead.')] : [
        h('div', { class: 'dest', 'data-vcam': '' },
          h('div', { class: 'top' }, h('b', {}, VCAM), h('button', { class: vcam.on ? 'on' : 'primary', onclick: guard(async () => { if (vcam.on) await vcam.hide(); else await vcam.show(); }) }, vcam.on ? 'Turn off' : 'Turn on')),
          h('div', { class: 's' + (vcam.on ? ' live' : '') }, vcam.on ? `On, showing ${sourceName(vcam.source)} full screen` : 'Off'),
          field('Shows', pick(shows, vcam.source, (v) => vcam.setSource(v)))),
        help(`Turn it on, then choose "${VCAM}" as the camera in Google Meet, Zoom or Facebook. The first time, close every window of your browser or Zoom and open it again, or the camera is not in the list. Others see only your output, with no buttons.`),
        help('The camera is 1920 x 1080, but the call decides what it sends on. In Google Meet, open Settings, Video, and set Send resolution to 1080p. Google only offers that on some paid plans, in Chrome or Edge.'),
        help('Google Meet flips your own view of yourself like a mirror, so titles look backwards to you. Everyone else sees them correctly.'),
        help('This sends the picture only. In the call, choose your microphone as usual. To send the sound of the show too, install a virtual audio cable such as VB-CABLE, tick "Hear it on this PC" and choose CABLE Input, then choose CABLE Output as the microphone in the call.'),
        h('button', { onclick: guard(async () => { await vcam.forget(); toast('The camera was removed. Turn on adds it again.'); }) }, 'Remove the camera from this PC')]),
      h('h3', {}, 'Screens (HDMI, DisplayPort)'),
      ...others.map((d) => {
        const on = screens.open.has(d.id);
        return h('div', { class: 'dest' },
          h('div', { class: 'top' }, h('b', {}, d.name), h('button', { class: on ? 'on' : '', onclick: guard(async () => { if (on) await screens.hide(d.id); else await screens.show(d.id); }) }, on ? 'Turn off' : 'Show full screen')),
          h('div', { class: 's' + (on ? ' live' : '') }, `${on ? 'Showing ' + sourceName(screens.source(d.id)) : 'Off'}, ${d.w} x ${d.h}${d.hz ? ' at ' + d.hz + ' Hz' : ''}`),
          field('Shows', pick(shows, screens.source(d.id), (v) => screens.setSource(d.id, v))));
      }),
      others.length ? null : help('No second screen found. Plug in a projector, TV or LED wall and it appears here.'),
      check('Show my output when a screen is plugged in', screens.auto, (v) => { screens.auto = v; save(); }),
      help('The output fills the whole screen, with no buttons or mouse pointer. Live Studio never covers the screen you are working on.'),
      h('button', { onclick: guard(async () => { toast(os('Asking Windows to extend to the other screen.')); await studio.call('extendDesktop'); toast(os('Windows is now extended to the other screen.')); }) }, os('Extend Windows to the other screen')),
      help(os('Use this if the screen copies your desktop, or does not appear above. For sound through HDMI, tick "Hear it on this PC" and choose that screen.')),
      h('h3', {}, 'Mixes'),
      help('Each mix is switched on its own, with its own Preview, live picture and overlays. Pick one above the monitors, then switch as usual. Every mix has the same sound.'),
      ...eng.mixes.slice(1).map((m) => {
        const c = check('Record this mix too when I press Record', m.rec, (v) => { m.rec = v; save(); mixBar(); }); c.querySelector('input').disabled = rec;
        return h('div', { class: 'dest' }, h('div', { class: 'top' }, h('b', {}, m.name), h('button', { onclick: () => removeMix(m) }, 'Remove')),
          field('Name', typed('text', m.name, (v) => { m.name = v.trim() || 'Mix ' + m.id.slice(1); mixBar(); names_(); save(); })), c, h('div', { class: 's' }, goesTo(m) ? 'Goes to: ' + goesTo(m) : 'Not sent anywhere yet.'));
      }),
      eng.mixes.length < MAX_MIXES ? h('button', { onclick: () => addMix() }, 'Add a mix') : help('This is the most mixes there can be.'),
      help(os('To stream a mix, open Go live, and choose the mix beside Sends on that destination. Each extra mix makes the PC work harder and uses more upload if you stream it.')),
    ];
  },
  input() {
    const i = eng.get(sel);
    if (!i) return [help('Choose Settings on an input to edit it.')];
    const secs = { main: 'General', ...(VIDEO.includes(i.type) ? { colour: 'Colour' } : {}), ...(i.type === 'mic' ? {} : { layers: 'Layers' + (layersOn(i) ? ' (' + layersOn(i) + ')' : '') }) };
    if (!secs[sub]) sub = 'main';
    return [h('h2', { class: 'setName' }, i.name),
      h('div', { class: 'subs', role: 'tablist' }, Object.entries(secs).map(([k, t]) => h('button', { role: 'tab', 'aria-selected': String(k === sub), onclick: () => select(i.id, k) }, t))),
      ...PANELS['_' + sub]()];
  },
  _colour() {
    const i = eng.get(sel), g = i.grade, L = i.look, gs = (k) => (v) => { g[k] = v; save(); }, ls = (k) => (v) => { L[k] = v; save(); };
    return [
      check('Colour grading on (untick to compare with the original)', g.on, (v) => { g.on = v; save(); panel(); }),
      h('button', { class: 'styleBtn', onclick: () => lutGallery(i) }, lutThumb(i, g.lut, g.mix), h('span', {}, lutLabel(g.lut) === 'None' ? 'No LUT' : lutLabel(g.lut)), h('b', {}, 'Choose a LUT')),
      g.lut ? field('LUT strength', range(g.mix, 0, 100, 1, '%', gs('mix'))) : null,
      h('h3', {}, 'Light'),
      field('Exposure', range(g.exp, -2, 2, 0.05, '', gs('exp'))), field('Brightness', range(L.bright, 20, 200, 1, '%', ls('bright'))), field('Contrast', range(L.contrast, 20, 200, 1, '%', ls('contrast'))),
      field('Shadows', range(g.shadows, -100, 100, 1, '', gs('shadows'))), field('Highlights', range(g.highs, -100, 100, 1, '', gs('highs'))),
      h('h3', {}, 'Colour'),
      field('Cool / warm', range(g.temp, -100, 100, 1, '', gs('temp'))), field('Green / pink', range(g.tint, -100, 100, 1, '', gs('tint'))), field('Saturation', range(L.sat, 0, 200, 1, '%', ls('sat'))),
      h('div', { class: 'row' }, h('button', { onclick: () => { Object.assign(g, GRADE); Object.assign(L, { bright: 100, contrast: 100, sat: 100 }); save(); panel(); } }, 'Reset colour')),
    ];
  },
  _main() {
    const i = eng.get(sel);
    if (!i) return [help('Choose Settings on an input to edit it.')];
    const p = i.p, re = () => { tiles(); save(); };
    const set = (k) => (v) => { p[k] = v; re(); };
    const names = (f) => ({ '': 'None', ...Object.fromEntries([...eng.inputs.values()].filter((x) => x.id !== i.id && f(x)).map((x) => [x.id, x.name])) });
    const own = {
      title: () => { const t = THIRDS[p.style]; return [
        h('button', { class: 'styleBtn', onclick: () => gallery(p, (id) => { applyStyle(p, id); re(); panel(); }) }, thirdCanvas(p.style, p, 280), h('span', {}, t.label), h('b', {}, 'Change style')),
        t.long ? field('Text', h('textarea', { value: p.line1, oninput() { set('line1')(this.value); } }), true) : field('Main text', typed('text', p.line1, set('line1'))),
        t.noLine2 ? null : field(t.long ? 'Reference' : 'Second line', typed('text', p.line2, set('line2'))), t.tag ? field(t.cat === 'sports' ? 'Number' : t.cat === 'social' ? 'Handle' : 'Label', typed('text', p.tag, set('tag'))) : null,
        field('Main colour', typed('color', p.c1, set('c1'))), field('Second colour', typed('color', p.c2, set('c2'))), h('button', { onclick: () => { p.c1 = t.c1; p.c2 = t.c2; re(); panel(); } }, 'Reset colours'), h('p', { class: 'help' }),
        t.wide ? null : field('Position', pick({ left: 'Left', center: 'Centre', right: 'Right' }, p.pos, set('pos'))), t.wide ? null : field('Size', range(p.size, 60, 140, 5, '%', set('size'))),
        field('Animation', pick(ANIMATIONS, p.anim, set('anim')))]; },
      ticker: () => [field('Text', h('textarea', { value: p.text, oninput() { set('text')(this.value); } }), true), field('Speed', range(p.speed, 30, 400, 10, '', set('speed'))), field('Colour', typed('color', p.accent, set('accent')))],
      score: () => [field('Home', typed('text', p.home, set('home'))), field('Away', typed('text', p.away, set('away'))),
        ...['a', 'b'].map((k) => field(k === 'a' ? 'Home score' : 'Away score', h('div', { class: 'row', style: 'margin:0' }, h('button', { onclick: () => { p[k] = Math.max(0, p[k] - 1); re(); panel(); } }, '−1'), h('b', { class: 'num', style: 'padding:6px 4px' }, String(p[k])), ...[1, 2, 3].map((n) => h('button', { onclick: () => { p[k] += n; re(); panel(); } }, '+' + n))))),
        field('Info', typed('text', p.info, set('info'))), field('Home colour', typed('color', p.homeColor, set('homeColor'))), field('Away colour', typed('color', p.awayColor, set('awayColor')))],
      timer: () => [field('Shows', pick({ countdown: 'Countdown', clock: 'Time of day' }, p.mode, set('mode'))), field('Minutes', typed('number', p.minutes, set('minutes'), { min: 0, step: 0.5 })), field('Label', typed('text', p.label, set('label'))),
        h('button', { onclick: () => { p.end = Date.now() + p.minutes * 6e4; re(); } }, 'Restart countdown'), h('h3', {}, 'Background'),
        p.file ? help(p.file.split(/[\\/]/).pop()) : help('Add a video or picture behind the time. Videos repeat and play without sound.'),
        h('div', { class: 'row' }, h('button', { onclick: guard(async () => {
          const f = await studio.call('pickBack'); if (!f) return;
          await setBack(i, f);
          if (!p.file) { p.hadBg = p.bg; p.bg = false; p.fill = 45; } // the black overlay takes over from the blue fill
          p.file = f; i.status = ''; re(); if (sel === i.id && tab === 'input') panel();
        }) }, p.file ? 'Change' : 'Add video or picture'), p.file ? h('button', { onclick: guard(async () => { await setBack(i, ''); p.file = ''; p.fill = 100; p.bg = p.hadBg ?? true; i.status = ''; re(); panel(); }) }, 'Remove') : null),
        p.file ? field('Black overlay', range(p.dark, 0, 100, 1, '%', set('dark'))) : null,
        check(p.file ? 'Add a blue tint' : 'Fill the background', p.bg, (v) => { p.bg = v; re(); panel(); }), p.bg ? field(p.file ? 'Tint strength' : 'Fill strength', range(p.fill, 0, 100, 1, '%', set('fill'))) : null],
      signer: () => {
        const box = h('input', { type: 'text', placeholder: 'Type words to sign', onkeydown(e) { if (e.key === 'Enter') go(); } }), go = () => { box.value.split(/\s+/).forEach((w) => i.signer?.hear(w)); box.value = ''; };
        return [help('Listens to the show and signs the words it knows. It follows English word order and does not know ASL grammar, so it is not a replacement for an interpreter. Ask a Deaf signer to check it before you rely on it.'),
          field('Listens to', pick({ '': 'Everything viewers hear', ...Object.fromEntries([...eng.inputs.values()].filter((x) => x.node).map((x) => [x.id, x.name])) }, p.hear, set('hear'))), help('Choose the speaker\'s microphone if music plays. It understands English, and signs nothing from an input whose sound is off.'),
          [...eng.inputs.values()].some((x) => x.type === 'mic') ? null : h('div', {}, help('This show has no microphone, so the character cannot hear you speak.'), h('button', { onclick: () => chooseMic((m) => { p.hear = m.id; save(); select(i.id); }) }, 'Add a microphone')),
          speechBox(), h('p', { class: 'help signNow', 'aria-live': 'off' }),
          check('Spell words it has no sign for', p.spell, set('spell')), field('Signing speed', range(p.speed, 60, 160, 5, '%', set('speed'))),
          h('h3', {}, 'Try it'), h('div', { class: 'row' }, box, h('button', { onclick: go }, 'Sign it')), field('Watch one sign', pick({ '': 'Choose a sign', ...Object.fromEntries(Object.keys(SIGNS).sort().map((g) => [g, g])) }, '', (g) => { if (g) i.signer?.show(g); })),
          h('h3', {}, 'Look'), field('Position', pick({ left: 'Left', center: 'Centre', right: 'Right' }, p.pos, set('pos'))), field('Size', range(p.size, 25, 100, 1, '%', set('size'))),
          field('Background', pick({ box: 'Box', none: 'See-through', full: 'Whole screen' }, p.bg, (v) => { p.bg = v; re(); panel(); })), p.bg === 'none' ? null : field('Background colour', typed('color', p.color, set('color'))),
          field('Skin', pick(SKINS, p.skin, set('skin'))), field('Shirt', typed('color', p.shirt, set('shirt'))), check('Show "Automatic signing" on screen', p.label, set('label')), help('To place the character with the mouse, add it as a layer of another input: open that input, then Layers.')];
      },
      scene: () => [field('Layout', pick(Object.fromEntries(Object.entries(LAYOUTS).map(([k, l]) => [k, l.label])), p.layout, (v) => { p.layout = v; re(); panel(); })),
        ...LAYOUTS[p.layout].r.map((_, n) => field('Picture ' + (n + 1), pick(names((x) => x.type !== 'mic' && x.type !== 'replay' && !loops(x.id, i.id)), p.slots[n], (v) => { p.slots[n] = v; eng.mix(); re(); }))),
        field('Gap', range(p.gap, 0, 6, 0.5, '', set('gap'))), field('Background', typed('color', p.bg, set('bg')))],
      color: () => [field('Colour 1', typed('color', p.c1, set('c1'))), field('Colour 2', typed('color', p.c2, set('c2')))],
      media: () => [h('div', { class: 'row' }, i.mediaEl ? [h('button', { onclick: () => i.mediaEl.play() }, 'Play'), h('button', { onclick: () => i.mediaEl.pause() }, 'Pause'), h('button', { onclick: () => { i.mediaEl.currentTime = 0; } }, 'Back to start')] : []), i.mediaEl ? timeline(h('div', { class: 'tl' }), () => i) : null, i.mediaEl ? check('Repeat', p.loop, (v) => { p.loop = v; i.mediaEl.loop = v; save(); }) : null],
      replay: () => [h('div', { class: 'row' }, [[5, 0.5], [8, 0.5], [8, 1], [15, 1], [10, 0.25]].map(([s, v]) => h('button', { onclick: () => replay(s, v) }, `Last ${s} s at ${v === 1 ? 'normal' : v * 100 + '%'} speed`))), help('Keeps the last 40 seconds in memory. After the replay the picture returns to what was live before.')],
      ndi: () => [h('p', { class: 'help' }, `${p.source || 'No source chosen'}${i.el ? `, ${i.el.displayWidth} x ${i.el.displayHeight}${i.fps ? ' at ' + +i.fps.toFixed(2) + ' fps' : ''}` : ''}`), h('div', { class: 'row' }, h('button', { onclick: () => chooseNdi((s, low) => { p.source = s; p.low = low; connect(i); panel(); save(); }) }, 'Choose another source')),
        field('Quality', pick({ full: 'Full quality', low: 'Low bandwidth preview' }, p.low ? 'low' : 'full', (v) => { p.low = v === 'low'; connect(i); save(); }))],
      slides: () => [help(p.file.split(/[\\/]/).pop() + (i.pages && i.pics ? `, ${i.pages} ${i.pages === 1 ? 'slide' : 'slides'}` : '')),
        i.pics ? h('div', { class: 'slides', 'data-slides': i.id }, Array.from({ length: i.pages }, (_, k) => h('button', { 'data-n': k + 1, class: k + 1 === p.page ? 'cur' : '', title: 'Show slide ' + (k + 1), onclick: guard(() => goSlide(i, k + 1)) }, h('img', { loading: 'lazy', alt: '', src: i.slideUrl + (k + 1) + '?small' }), h('span', {}, String(k + 1))))) : null,
        help('Page Down and Page Up, the arrow keys, a presentation clicker or your phone remote also turn the slides that are live. If none are live, they turn the ones in Preview.'),
        field('Next slide', pick({ 0: 'When I click', 5: 'Every 5 seconds', 10: 'Every 10 seconds', 15: 'Every 15 seconds', 30: 'Every 30 seconds', 60: 'Every minute' }, p.auto, (v) => { p.auto = +v; i.slideAt = performance.now(); save(); }))],
      net: () => [p.hint ? h('p', { class: 'help link' }, p.hint) : null], web: () => [field('Address', input('text', p.url, (v) => { p.url = v; connect(i); save(); }))],
      camera: () => [field('Resolution', pick({ 2160: '4K if available', 1080: '1080p', 720: '720p' }, p.res, (v) => { p.res = v; connect(i); save(); })), field('Frame rate', pick({ 30: '30 fps', 60: '60 fps' }, p.fps, (v) => { p.fps = +v; connect(i); save(); }))],
      mic: () => [check('Clean up voice (removes rumble and background noise)', p.clean, (v) => { p.clean = v; connect(i); save(); })],
    }[i.type]?.() || [];
    const video = VIDEO.includes(i.type);
    const L = i.look, K = i.key, lk = (k) => (v) => { L[k] = v; save(); }, kk = (k) => (v) => { K[k] = v; save(); };
    const canDirect = !['mic', 'replay', 'title', 'ticker', 'score', 'signer'].includes(i.type);
    return [
      field('Name', typed('text', i.name, (v) => { i.name = v; save(); tiles(); overlays(); names_(); })), ...own,
      ['camera', 'screen', 'net', 'web', 'mic', 'media', 'ndi', 'slides', 'signer'].includes(i.type) ? h('button', { onclick: async () => { await connect(i); if (i.type === 'slides') panel(); } }, i.type === 'slides' ? 'Reload the file' : 'Reconnect') : null,
      ...(video ? [h('h3', {}, 'Green screen'), check('Remove a background colour', K.on, (v) => { K.on = v; save(); panel(); }),
        ...(K.on ? [field('Colour', typed('color', K.color, kk('color'))), field('Amount', range(K.sim, 0.01, 0.5, 0.01, '', kk('sim'))), field('Soft edge', range(K.smooth, 0, 0.3, 0.01, '', kk('smooth'))), field('Colour spill', range(K.spill, 0, 1, 0.05, '', kk('spill')))] : []),
        h('h3', {}, 'Picture'), field('Fit', pick({ contain: 'Show everything', cover: 'Fill the frame' }, L.fit, lk('fit'))),
        field('Zoom', range(L.zoom, 20, 400, 1, '%', lk('zoom'))), field('Left / right', range(L.x, -100, 100, 1, '%', lk('x'))), field('Up / down', range(L.y, -100, 100, 1, '%', lk('y'))),
        check('Mirror', L.flip, lk('flip'))] : []),
      ...(i.node ? [h('h3', {}, 'Sound'), h('button', { onclick: () => mixer.open(i.id) }, 'Improve the sound in the audio mixer'), h('p', { class: 'help' }), field('Delay', range(i.audio.delay, 0, 1000, 5, ' ms', (v) => { i.audio.delay = v; eng.mix(); save(); }))] : []),
      ...(canDirect ? [h('h3', {}, 'Auto director'), check('Let the auto director switch to this input', i.auto.on, (v) => { i.auto.on = v; save(); }), field('Listens to', pick({ ...names((x) => x.node), '': 'Its own sound' }, i.auto.mic, (v) => { i.auto.mic = v; save(); }))] : []),
      h('p', { class: 'help' }), h('button', { onclick: () => remove(i) }, 'Close input'),
    ];
  },
  _layers() {
    const layRange = (k, l, a, b) => { const r = range(l[k], k === 'size' ? a : Math.max(a, -Math.max(100, l.size)), b, 0.5, '%', (v) => { l[k] = v; save(); }); r.dataset.lay = k; return r; };
    const all = [...eng.inputs.values()].filter((x) => x.type !== 'mic');
    const i = eng.get(sel);
    const upd = () => { eng.mix(); tiles(); save(); };
    const choices = { '': 'Choose an input', ...Object.fromEntries(all.filter((x) => !loops(x.id, i.id)).map((x) => [x.id, x.name])) };
    return [
      paintLayers(),
      layersOn(i) || i.layers[openLayer]?.input ? h('div', { class: 'row' }, h('button', { onclick: placeBig }, 'Place in a bigger view')) : null,
      help('Pick an input for a layer, then switch it on. Drag it in the picture to move it, and drag a corner to change its size. Higher numbers appear in front.'),
      ...i.layers.map((l, n) => {
        const has = l.input in choices && l.input !== '', open = openLayer === n;
        const on = h('button', { class: 'sw' + (l.on && has ? ' primary' : ''), disabled: !has, 'aria-pressed': String(l.on && has), 'aria-label': `Layer ${n + 1}`, onclick: () => {
          switchLayer(l); if (l.on && onAir(i.id)) eng.onAir(l.input); upd(); panel(); } }, l.on && has ? 'On' : 'Off');
        return h('div', { class: 'lay' + (open ? ' open' : '') },
          h('div', { class: 'layRow' }, h('b', { class: 'num' }, String(n + 1)), on,
            pick(choices, has ? l.input : '', (v) => {
              l.input = v;
              if (!v) l.on = false;
              else if (!l.pos) Object.assign(l, isOverlayType(eng.get(v)) || v && eng.get(v).type === 'web' ? { pos: 'full', size: 100 } : { pos: 'br', size: 30 });
              if (l.on && onAir(i.id)) eng.onAir(v);
              upd(); panel();
            }),
            h('button', { disabled: !has, 'aria-expanded': String(open), 'aria-label': `Position of layer ${n + 1}`, onclick: () => { openLayer = open ? -1 : n; panel(); } }, 'Position')),
          open && has ? h('div', { class: 'layOpt' },
            field('Place', pick(LAYER_POS, l.pos, (v) => { if (v === 'custom') [l.x, l.y] = layerXY(l).map(Math.round); else if (v === 'full') l.size = 100; else if (l.size > 92) l.size = v === 'center' ? 60 : 30; l.pos = v; upd(); panel(); })),
            l.pos === 'full' ? null : field('Size', layRange('size', l, 5, l.pos === 'custom' ? 400 : 92)),
            ...(l.pos === 'custom' ? [field('Left / right', layRange('x', l, -400, 100)), field('Up / down', layRange('y', l, -400, 100))] : []),
            field('Opacity', range(l.opacity, 0, 100, 5, '%', (v) => { l.opacity = v; save(); }))) : null);
      }),
    ];
  },
  data() {
    const s = eng.set, lock = eng.busy;
    const res = (k) => (v) => { s[k] = v; if (k === 'res') eng.resize(); if (k === 'fps') { eng.fpsReset(); eng.stopFeed('replay'); syncReplay(); eng.stopFeed('clip'); syncClips(); } save(); panel(); };
    const lockIt = (e) => { e.disabled = lock; return e; };
    return [
      h('h3', { style: 'margin-top:0' }, 'Main quality'),
      lock ? help('Resolution, frame rate and codec are locked while streaming or recording.') : null,
      field('Resolution', lockIt(pick({ 2160: '4K (3840 x 2160)', 1440: '1440p', 1080: '1080p' }, s.res, res('res')))),
      field('Frame rate', lockIt(pick({ 25: '25 fps', 30: '30 fps', 50: '50 fps', 60: +s.res === 2160 ? '60 fps (heavy at 4K)' : '60 fps' }, s.fps, res('fps')))),
      field('Codec', lockIt(pick({ av1: 'AV1 (least data)', hevc: 'HEVC (low data)', h264: 'H.264 (most data)' }, s.codec, res('codec')))),
      field('Picture', pick({ best: 'Best quality', balanced: 'Balanced', saver: 'Data saver' }, s.quality, (v) => { s.quality = v; save(); })),
      field('Never above', range(s.cap, 2, 50, 0.5, ' Mbps', (v) => { s.cap = v; plan.on = false; save(); })),
      help('Data is only spent when the picture needs it. Still scenes and slides use a small part of this limit; fast sport uses all of it. If your upload slows down, quality drops first instead of the stream freezing.'),
      h('h3', {}, 'Data budget'),
      check('Keep the whole stream within a budget', plan.on, (v) => { plan.on = v; budget(); save(); panel(); }),
      ...(plan.on ? [field('Total data', typed('number', plan.gb, (v) => { plan.gb = v; budget(); save(); }, { min: 0.5, step: 0.5 })), field('Stream length', typed('number', plan.hours, (v) => { plan.hours = v; budget(); save(); }, { min: 0.25, step: 0.25 })), h('p', { class: 'help', id: 'plan-note' }, planNote())] : [help('Enter gigabytes and hours, and the limits are worked out and adjusted for you, across all destinations.')]),
      h('h3', {}, '1080p H.264 stream'), field('Never above', range(s.compatCap, 1, 9, 0.5, ' Mbps', (v) => { s.compatCap = v; plan.on = false; save(); })),
      h('h3', {}, 'Vertical 9:16 stream'), field('Never above', range(s.vertCap, 1, 9, 0.5, ' Mbps', (v) => { s.vertCap = v; plan.on = false; save(); })), field('Move left / right', range(s.vertX, 0, 100, 1, '%', (v) => { s.vertX = v; save(); })),
    ];
  },
  more() {
    return [
      h('h3', { style: 'margin-top:0' }, 'Auto director'), check('Switch to whoever is speaking', director.on, (v) => { director.on = v; save(); }),
      help('Tick "Let the auto director switch to this input" on each camera and choose its microphone.'),
      field('Hold each shot', range(director.hold, 1, 15, 0.5, ' s', (v) => { director.hold = v; save(); })), field('Ignore below', range(director.gate, -70, -15, 1, ' dB', (v) => { director.gate = v; save(); })),
      h('h3', {}, 'Phone or tablet remote'),
      check('Allow control from this network', !!remote, guard(async (v) => { try { remote = v ? await studio.call('startRemote') : (await studio.call('stopRemote'), null); } finally { panel(); } })),
      remote ? [help(os('Open this on a phone connected to the same Wi-Fi. Anyone with the link can switch your show. Windows may ask to allow network access.')), ...remote.urls.map((u) => h('p', { class: 'link' }, u))] : null,
      h('h3', {}, 'Keyboard'), help('1 to 9: preview an input. Space: cut. Enter: transition. F: fade to black. R: replay. C: save the last 30 seconds as a clip. F1 to F4: overlays.'),
    ];
  },
};
const mixIn = (d) => (eng.mixes.some((m) => m.id === d.mix) ? d.mix : 'main');
function destDialog(d) {
  const x = { ...d }; let key = '';
  dialog(d.fresh ? 'Add ' + d.name : 'Edit ' + d.name,
    field('Name', typed('text', x.name, (v) => (x.name = v))), field('Address', typed('text', x.url, (v) => (x.url = v.trim()))),
    x.kind === 'rtmp' ? field('Stream key', typed('password', '', (v) => (key = v.trim()), { placeholder: keys[d.id] ? 'Saved. Type to replace' : 'Paste from the platform', autocomplete: 'off' })) : null,
    eng.mixes.length > 1 ? field('Sends', pick(Object.fromEntries(eng.mixes.map((m) => [m.id, m.name])), mixIn(x), (v) => { if (v === 'main') delete x.mix; else x.mix = v; })) : null,
    field('Send', pick(FEEDS, x.feed, (v) => (x.feed = v))),
    help(x.kind === 'rtmp' ? os('Your key is encrypted by Windows and stays on this PC.') + ' Facebook and Twitch need the 1080p H.264 stream.' : 'SRT works with HEVC and H.264.'),
    h('div', { class: 'end' }, d.fresh ? null : h('button', { onclick: guard(async () => { dueAt.delete(d.id); dests = dests.filter((y) => y.id !== d.id); await studio.call('setKey', { id: d.id, key: '' }); keys = await studio.call('keyInfo'); close(); save(); panel(); }) }, 'Remove'), h('button', { onclick: close }, 'Cancel'),
      h('button', { class: 'primary', onclick: guard(async () => { if (key) await studio.call('setKey', { id: x.id, key }); keys = await studio.call('keyInfo'); delete x.fresh; const n = dests.findIndex((y) => y.id === x.id); if (n < 0) dests.push(x); else dests[n] = x; close(); save(); panel(); }) }, 'Save')));
}

// ---------- data budget ----------
function budget() {
  if (!plan.on) return;
  const on = dests.filter((d) => (anyLive() ? active(d.id) : d.on));
  const elapsed = anyLive() ? (performance.now() - plan.started) / 3.6e6 : 0;
  const left = Math.max(0.02, plan.hours - elapsed), gb = Math.max(0, plan.gb - plan.used / 1e9);
  let mbps = (gb * 8000) / (left * 3600) * 0.96; // allow for network overhead
  mbps -= on.length * eng.set.audioK / 1000;
  const small = on.filter((d) => d.feed !== 'main').length, main = on.length - small;
  // 1080p streams get up to a third as much as the main one.
  const unit = mbps / Math.max(1, main * 3 + small);
  const r = (v, a, b) => Math.round(Math.min(b, Math.max(a, v)) * 10) / 10;
  if (main || !on.length) eng.set.cap = r(on.length ? unit * 3 : mbps, 0.5, 50);
  eng.set.compatCap = eng.set.vertCap = r(unit, 0.4, 9);
  const n = $('plan-note'); if (n) n.textContent = planNote();
}
const planNote = () => `Limit now: ${eng.set.cap} Mbps main, ${eng.set.compatCap} Mbps for 1080p. ${eng.set.cap < 5 && +eng.set.res === 2160 ? 'That is low for moving 4K. 1080p or 1440p will look better.' : ''}`;

// ---------- live figures ----------
let lastB = null;
async function header() {
  const st = await studio.call('sinkStats');
  const mine = st.filter((s) => dests.some((d) => d.id === s.id));
  const run = mine.reduce((a, s) => a + s.bytes, 0), t = performance.now();
  for (const s of st) { const x = sinks.get(s.id); if (x) x.bytes = s.bytes; }
  plan.used = usedBase + run;
  if (!lastB || t - lastB.t > 900) {
    const win = (header.win ||= []); win.push([t, plan.used]); while (win.length > 11) win.shift();
    const dt = (t - win[0][0]) / 1000, mbps = mine.length && dt > 0.5 ? Math.max(0, (plan.used - win[0][1]) * 8 / 1e6 / dt) : 0;
    $('s-rate').textContent = mbps.toFixed(1) + ' Mbps'; $('s-hour').textContent = (mbps * 0.45).toFixed(1) + ' GB/hour'; $('s-used').textContent = (plan.used / 1e9).toFixed(2) + ' GB';
    lastB = { t };
  }
  const live = anyLive(), rec = recs.some((r) => active(r.id));
  $('live').textContent = live ? (dests.filter((d) => active(d.id)).length > 1 ? 'Stop all streams' : 'Stop streaming') : 'Go live'; $('live').classList.toggle('on', live);
  $('rec').textContent = rec ? 'Stop recording' : 'Record'; $('rec').classList.toggle('on', rec);
  $('clock').textContent = live ? new Date(performance.now() - plan.started).toISOString().slice(11, 19) : '';
  const bad = dests.find((d) => sinks.get(d.id)?.state === 'reconnecting'), slow = [...eng.feeds.values()].some((f) => f.factor < 0.95), H = $('s-health');
  H.textContent = bad ? bad.name + ' lost connection, reconnecting' : slow ? 'Upload is slow, quality reduced' : `${eng.stats.fps} fps`;
  H.className = 'stat ' + (bad || slow ? 'bad' : live ? 'good' : '');
  for (const f of eng.feeds.values()) if (f.factor < 1 && t - (f.congAt || 0) > 10000) f.factor = Math.min(1, f.factor * 1.03);
  if (plan.on && live) budget();
  const sl = remote && slidesNow(eng.main);
  if (remote) studio.remoteState({ live, rec, slides: sl?.pics ? { name: sl.name, page: sl.p.page, pages: sl.pages } : null, pgm: eng.pgm, pvw: eng.pvw, inputs: [...eng.inputs.values()].filter((i) => i.type !== 'mic').map((i) => ({ id: i.id, name: i.name })), overlays: eng.overlays.map((o) => ({ on: o.on, name: eng.get(o.id)?.name })) });
}
setInterval(() => header().catch(() => {}), 500);
setInterval(() => { const b = document.querySelector('.signNow'), i = b && eng.get(sel), c = i?.signer?.count; if (c) b.textContent = hearing(i) + ` So far: ${c.signed} signed, ${c.spelled} spelled, ${c.missed} left out.`; }, 300);

timeline($('pvw-tl'), () => eng.get(eng.cur.pvw)); timeline($('pgm-tl'), () => eng.get(eng.cur.pgm), true);
setInterval(() => { for (const [b, show] of lines) if (b.isConnected) show(); else lines.delete(b); }, 100);
let thumbN = 0;
function paint() {
  requestAnimationFrame(paint);
  for (const i of eng.inputs.values()) if (i.node) { const b = lvEls.get(i.id); if (b) b.style.transform = `scaleX(${Math.max(0, 1 + i.node.lvl / 60)})`; }
  const m = lvEls.get('*'); if (m) m.style.transform = `scaleX(${Math.max(0, 1 + eng.level(eng.meter) / 60)})`;
  if (tab === 'live' && pairLv) { const s = eng.get(chosen().snd); pairLv.style.transform = `scaleX(${Math.max(0, 1 + (s ? s.node?.lvl ?? -90 : eng.level(eng.meter)) / 60)})`; }
  if (++thumbN % 6) return;
  const now = eng.now();
  if (tab === 'input' && sub === 'layers') paintLayers();
  eng.follower.watching = tab === 'live';
  if (tab === 'live') { if (eng.set.follow) paintWho(); const c = vertPrev.getContext('2d'), id = chosen().pic; if (id) eng.drawPic(c, 270, 480, id); else eng.render(now, c, 270, 480, false); }
  for (const [id, cv] of tileCv) { const c = cv.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, 240, 135); drawInput(c, eng.get(id), 240, 135, eng.get, now); }
}
// Not tied to drawing, so levels and the auto director keep working while minimised.
setInterval(() => {
  for (const i of eng.inputs.values()) if (i.node) i.node.lvl = Math.max(i.node.now = eng.level(i.node.an), i.node.lvl - 2.5);
  eng.makeRoom();
  eng.direct(director);
}, 50);

// ---------- wiring ----------
function names_() {
  const m = eng.cur, many = eng.mixes.length > 1;
  $('pvw-title').textContent = 'Preview' + (many ? ': ' + m.name : ''); $('pgm-title').textContent = many ? 'Live: ' + m.name : 'Live output';
  $('pgm-name').textContent = eng.get(m.pgm)?.name || ''; $('pvw-name').textContent = (eng.get(m.pvw)?.name || '') + (m.pvw && m.pvw === m.pgm ? ' (also live)' : '');
}
function all() { names_(); mixBar(); tiles(); overlays(); strips(); panel(); }
eng.addEventListener('change', () => { names_(); tiles(); if (!eng.cur.trans && document.activeElement !== $('tbar')) $('tbar').value = 0; save(); });
eng.addEventListener('failure', (e) => {
  const { where, msg } = e.detail;
  if (!/initialization/i.test(msg) || !eng.feeds.has(where)) return toast(`Problem with ${where}: ${msg}`);
  // Graphics cards allow a fixed number of encoders, shared by every program on the PC.
  const hit = [...dests, ...recs].filter((d) => feedOf(d) === where && active(d.id));
  eng.stopFeed(where); hit.forEach((d) => studio.call('stopSink', d.id));
  toast(`${where === 'clip' ? 'Save clip' : hit.map((d) => d.name).join(' and ') || 'Replay'} could not start, because the graphics card has no free video encoder. Close other programs that record, stream or export video, then try again.`);
});
for (const t of document.querySelector('label:has(#monitor)').childNodes) if (t.nodeType === 3) t.data = os(t.data);
$('pgm').append(eng.main.canvas); $('pvw').append(eng.pcanvas);
$('ttype').append(...Object.entries(TRANSITIONS).map(([v, t]) => h('option', { value: v }, t)));
$('ttype').onchange = (e) => { eng.set.transType = e.target.value; save(); };
$('tdur').onchange = (e) => { eng.set.transMs = +e.target.value; save(); };
$('cut').onclick = () => swap(() => eng.cur.cut()); $('auto').onclick = () => swap(() => eng.cur.auto()); $('ftb').onclick = () => toggleFtb(); $('replay').onclick = () => replay();
let flip = false; // the fader works in both directions, like a real one
$('tbar').oninput = (e) => { const v = e.target.value / 1000; eng.cur.tbar(flip ? 1 - v : v); if (!eng.cur.trans && (v === 1 || v === 0)) flip = v === 1; };
$('clips').append(...Object.entries(CLIPS).map(([s, t]) => h('button', { title: `Save the last ${t} as a vertical video${s === '30' ? ' (C)' : ''}`, onclick: () => saveClip(+s) }, t)));
$('live').onclick = goLive; $('rec').onclick = record; $('add').onclick = addDialog; $('mixbtn').onclick = () => mixer.toggle();
// ---------- listening on this PC ----------
const outs = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput');
const plainName = (s) => s.replace(/^(Default|Communications) - /, '');
const listenTo = guard(async () => {
  const all = await outs(), real = all.filter((d) => !['default', 'communications'].includes(d.deviceId)), def = all.find((d) => d.deviceId === 'default');
  const hit = real.find((d) => d.label === listen.label);
  $('monitor').checked = listen.on;
  const using = hit?.label || (def ? plainName(def.label) : real[0]?.label || '');
  const warn = !real.length ? os('Windows has no sound output. Connect speakers or headphones.')
    : listen.label && !hit ? `"${listen.label}" is not connected, so the ${os('Windows')} default is used.`
    : /digital|spdif|s\/pdif|optical/i.test(using) ? 'This is an optical/digital socket. You will hear nothing unless a receiver is connected to it. Connect your speakers, headphones or audio interface, then choose it here.' : '';
  $('listen').replaceChildren(...(listen.on ? [
    field('Listen on', pick({ '': os('Windows default') + (def ? ': ' + plainName(def.label) : ''), ...Object.fromEntries(real.map((d) => [d.label, d.label])) }, hit ? listen.label : '', (v) => { listen.label = v; listenTo(); save(); })),
    warn ? h('p', { class: 'help warn' }, warn) : null].filter(Boolean) : []));
  await eng.setListen(listen.on && real.length > 0, hit?.deviceId || '');
});
$('monitor').onchange = (e) => { listen.on = e.target.checked; listenTo(); save(); };
navigator.mediaDevices.addEventListener('devicechange', () => listenTo());
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input:not([type=range]):not([type=checkbox]),textarea,select') || $('dlg').open || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  const list = [...eng.inputs.values()];
  const step = { PageDown: 1, ArrowRight: 1, PageUp: -1, ArrowLeft: -1 }[e.key];
  if (step) { const s = e.target.matches('input') || e.defaultPrevented ? null : slidesNow(); if (!s) return; turn(s, step); }
  else if (/^[1-9]$/.test(e.key)) { if (list[e.key - 1]) preview(list[e.key - 1].id); }
  else if (/^F[1-4]$/.test(e.key)) overlay(+e.key[1] - 1);
  else if (e.key === ' ') swap(() => eng.cur.cut()); else if (e.key === 'Enter') { if (e.target.tagName === 'BUTTON') return; swap(() => eng.cur.auto()); } else if (e.key.toLowerCase() === 'f') toggleFtb(); else if (e.key.toLowerCase() === 'r') replay(); else if (e.key.toLowerCase() === 'c') saveClip(30); else return;
  e.preventDefault();
});
navigator.mediaDevices.addEventListener('devicechange', () => { for (const i of eng.inputs.values()) if (['camera', 'mic'].includes(i.type) && i.status) connect(i); });

(async () => {
  info = await studio.call('init'); keys = await studio.call('keyInfo');
  const s = info.show;
  if (s) {
    Object.assign(eng.set, s.set); eng.resize(); eng.fpsReset();
    dests = s.dests || []; Object.assign(director, s.director); Object.assign(plan, s.plan); Object.assign(listen, s.listen); Object.assign(pair, s.pair, { on: false }); // Record always starts as the live output
    for (const x of s.inputs || []) if (TYPES[x.type]) { const i = makeInput(x.type, x); eng.inputs.set(i.id, i); }
    eng.pgm = eng.get(s.pgm) ? s.pgm : null; eng.pvw = eng.get(s.pvw) ? s.pvw : null;
    (s.overlays || []).forEach((id, n) => { if (eng.get(id)) eng.overlays[n].id = id; });
    (s.mixes || []).filter((m) => /^m[2-4]$/.test(m.id)).forEach(addMix);
    all();
    await Promise.all([...eng.inputs.values()].map(connect));
    for (const m of eng.mixes) if (m.pgm) eng.onAir(m.pgm);
  } else {
    await add('timer', {}, 'Starting soon'); await add('test', {}, 'Test pattern'); await add('title', { line1: 'Your name', line2: 'Role or topic' }, 'Name title');
    tab = 'live';
  }
  $('ttype').value = eng.set.transType; $('tdur').value = eng.set.transMs;
  await screens.start(s?.screens).catch((e) => toast(clean(e)));
  if (!studio.mac) await vcam.start(s?.vcam).catch((e) => toast(clean(e)));
  all(); paint(); listenTo(); syncClips();
  window.app = { eng, screens, vcam, mixer, addMix, removeMix, useMix, feedOf, begin, later, dueAt, add, connect, remove, start, goLive, record, replay, saveClip, overlay, sinks, select, director, plan, dests: () => dests, setDests: (d) => { dests = d; panel(); }, setTab: (t) => { tab = t; panel(); }, CODECS };
})();
