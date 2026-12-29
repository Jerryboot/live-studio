// Moving thumbnails of NDI sources, using the small preview stream each source offers.
const { studio } = window;
const AT_ONCE = 6; // more sources than this take turns, so the network and the PC stay free for the show
let no = 0;

export class NdiThumbs {
  constructor() { this.cards = new Map(); this.open = new Map(); this.done = false; this.timer = setInterval(() => this.turn(), 500); }
  /** The canvas for a source. It is kept while the source is listed. */
  card(name) {
    let c = this.cards.get(name);
    if (!c) {
      const cv = Object.assign(document.createElement('canvas'), { width: 480, height: 270 }), say = Object.assign(document.createElement('em'), { textContent: 'Loading picture' });
      this.cards.set(name, c = { name, cv, say, seen: 0, asked: 0, drawn: 0 });
    }
    return c;
  }
  sync(names) {
    for (const n of this.cards.keys()) if (!names.includes(n)) { this.cards.delete(n); this.stop(n); }
    names.forEach((n) => this.card(n)); this.turn();
  }
  turn() {
    if (this.done) return;
    const now = performance.now(), waiting = [...this.cards.values()].filter((c) => !this.open.has(c.name)).sort((a, b) => a.asked - b.asked);
    for (const c of this.cards.values()) if (this.open.has(c.name) && now - Math.max(c.seen, c.asked) > 5000) c.say.textContent = c.seen ? 'Picture stopped' : 'No picture yet';
    // The one shown longest makes room, but only when somebody is waiting.
    let spare = waiting.length - (AT_ONCE - this.open.size);
    for (const [n] of [...this.open].sort((a, b) => a[1].began - b[1].began)) { const c = this.cards.get(n); if (spare > 0 && now - c.asked > (c.seen > c.asked ? 3000 : 6000)) { this.stop(n); spare--; } }
    for (const c of waiting) { if (this.open.size >= AT_ONCE) break; this.start(c); }
  }
  async start(c) {
    const r = { id: `thumb-${++no}`, began: performance.now(), worker: null };
    c.asked = r.began; this.open.set(c.name, r);
    try {
      const url = await studio.call('openNdi', { id: r.id, source: c.name, low: true });
      if (this.open.get(c.name) !== r) { studio.call('closeInput', r.id); return; }
      const w = (r.worker = new Worker('ndi-worker.js')), x = c.cv.getContext('2d', { alpha: false });
      w.onmessage = ({ data: d }) => {
        if (d.closed) { if (this.open.get(c.name) === r) this.stop(c.name); return; }
        if (!d.frame) return;
        w.postMessage('ok');
        const now = performance.now();
        if (now - c.drawn > 90) {
          const f = d.frame, s = Math.min(480 / f.displayWidth, 270 / f.displayHeight), W = f.displayWidth * s, H = f.displayHeight * s;
          x.fillStyle = '#000'; x.fillRect(0, 0, 480, 270); x.imageSmoothingQuality = 'high'; x.drawImage(f, (480 - W) / 2, (270 - H) / 2, W, H);
          c.drawn = now; c.say.textContent = '';
        }
        c.seen = now; d.frame.close();
      };
      w.postMessage(url);
    } catch { if (this.open.get(c.name) === r) { this.stop(c.name); c.say.textContent = 'No picture yet'; } }
  }
  stop(name) { const r = this.open.get(name); if (!r) return; this.open.delete(name); r.worker?.terminate(); studio.call('closeInput', r.id); }
  close() { this.done = true; clearInterval(this.timer); for (const n of [...this.open.keys()]) this.stop(n); this.cards.clear(); }
}
