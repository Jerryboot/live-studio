'use strict';
// The files that let the signing character understand speech. They are big, so they are fetched once, when someone asks for them,
// from the makers' own page, and checked before use. After that, listening works without the internet.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { Worker } = require('worker_threads');
const FILES = { 'encoder.int8.onnx': 652916849, 'decoder.int8.onnx': 7257753, 'joiner.int8.onnx': 1735862, 'tokens.txt': 8952 };
const URL_ = process.env.LIVESTUDIO_SPEECH_URL || 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25.tar.bz2';
const SIZE = 463945051, SUM = '78e2b79fcf7271553a74402a76b771b09ea40117a39566a79f52235b23db6358';
const whole = (dir) => Object.entries(FILES).every(([f, n]) => { try { return fs.statSync(path.join(dir, f)).size === n; } catch { return false; } });

module.exports = function speech(places, fetch, tell) {
  const home = places[0], part = path.join(home, 'speech.part'); let job = null, now = { state: 'need' };
  const say = (s) => { now = s; tell(s); };
  const dir = () => places.find(whole) || null;
  async function load(ctl) {
    for (let tries = 0; ;) {
      let at = 0; try { at = fs.statSync(part).size; } catch { /* nothing yet */ }
      if (at > SIZE) { fs.rmSync(part, { force: true }); at = 0; } if (at === SIZE) return;
      const one = new AbortController(), off = () => one.abort(); ctl.signal.addEventListener('abort', off); let quiet, fd = null, why = '';
      const alive = () => { clearTimeout(quiet); quiet = setTimeout(off, 30000); };
      try {
        alive(); const r = await fetch(URL_, { signal: one.signal, headers: at ? { Range: `bytes=${at}-` } : {} });
        if (r.status !== 200 && r.status !== 206) throw new Error('The download page answered ' + r.status);
        if (r.status === 200) at = 0;
        fd = fs.openSync(part, at ? 'a' : 'w'); let shown = 0;
        for await (const b of r.body) { alive(); fs.writeSync(fd, b); at += b.length; tries = 0; if (Date.now() - shown > 300) { shown = Date.now(); say({ state: 'getting', done: at, total: SIZE }); } }
      } catch (e) { if (/ENOSPC/.test(e.code || '')) throw new Error('There is not enough space on the disk'); why = e.message; } finally { clearTimeout(quiet); ctl.signal.removeEventListener('abort', off); if (fd !== null) fs.closeSync(fd); }
      if (ctl.signal.aborted) throw new Error('stopped');
      if (at < SIZE && ++tries > 6) throw new Error('The download stopped. Check the internet, then press Download again. It carries on where it left off.' + (/^The download page/.test(why) ? ' ' + why + '.' : ''));
      if (at < SIZE) { say({ state: 'getting', done: at, total: SIZE, wait: true }); await new Promise((r) => setTimeout(r, 1500 * tries)); }
    }
  }
  const check = () => new Promise((ok, no) => { const h = crypto.createHash('sha256'); fs.createReadStream(part, { highWaterMark: 1 << 20 }).on('error', no).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex') === SUM)); });
  const open = (ctl) => new Promise((ok, no) => {
    const tmp = path.join(home, 'new'); fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp);
    const w = new Worker(path.join(__dirname, 'unpack.js'), { workerData: { file: part, dir: tmp, want: Object.keys(FILES) } }), stop = () => w.terminate(); ctl.signal.addEventListener('abort', stop); let found = 0;
    w.on('message', (m) => { if (m.found) found = m.found; else say({ state: 'opening', part: m.part }); }); w.on('error', no);
    w.on('exit', () => { ctl.signal.removeEventListener('abort', stop); if (!found || !whole(tmp)) return no(new Error(ctl.signal.aborted ? 'stopped' : 'The speech files could not be unpacked. Check that the disk has 1.2 GB free.')); for (const f of Object.keys(FILES)) fs.renameSync(path.join(tmp, f), path.join(home, f)); fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(part, { force: true }); ok(); });
  });
  async function run(ctl) {
    fs.mkdirSync(home, { recursive: true }); say({ state: 'getting', done: 0, total: SIZE });
    const d = fs.statfsSync(home); let got = 0; try { got = fs.statSync(part).size; } catch { /* nothing yet */ }
    if (d.bavail * d.bsize < 1.2e9 - got) throw new Error('This needs 1.2 GB of free space on the disk. About half of it is free again afterwards.');
    await load(ctl); say({ state: 'opening', part: 0 });
    if (!(await check())) { fs.rmSync(part, { force: true }); throw new Error('The download was damaged. Press Download to try again.'); }
    await open(ctl);
  }
  return {
    dir, state: () => (dir() ? { state: 'have' } : now),
    get() { if (dir()) return tell({ state: 'have' }); if (job) return; const ctl = job = new AbortController(); run(ctl).then(() => { job = null; say({ state: 'have' }); }, (e) => { job = null; say({ state: 'need', error: e.message === 'stopped' ? '' : e.message }); }); },
    stop() { job?.abort(); },
  };
};
