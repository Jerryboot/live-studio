'use strict';
// Unpacks chosen files from a .tar.bz2, in its own thread. Older versions of Windows cannot do this themselves.
const fs = require('fs'), path = require('path');
const { workerData, parentPort, isMainThread } = require('worker_threads');

/** Reads a bzip2 file and hands out its contents piece by piece. */
function unbz2(file, out, progress) {
  const fd = fs.openSync(file, 'r'), total = fs.fstatSync(fd).size, inp = Buffer.alloc(1 << 20); let have = 0, at = 0, read = 0, acc = 0, cnt = 0, past = 0;
  const byte = () => { if (at === have) { have = fs.readSync(fd, inp, 0, inp.length, null); at = 0; read += have; progress(read / total); if (!have) { if (++past > 8) throw new Error('The file is not complete'); return 0; } } return inp[at++]; };
  const need = (n) => { while (cnt < n) { acc = (acc << 8) | byte(); cnt += 8; } };
  const bits = (n) => { need(n); cnt -= n; return (acc >>> cnt) & ((1 << n) - 1); }; // up to 24 at once
  const FAST = 10, fast = new Uint16Array(6 << FAST), limit = Array.from({ length: 6 }, () => new Int32Array(22)), base = limit.map(() => new Int32Array(22)), perm = limit.map(() => new Uint16Array(258));
  const buf = Buffer.allocUnsafe(1 << 20); let fill = 0; const flush = () => { if (fill) out(buf.subarray(0, fill)); fill = 0; };
  try {
    for (let first = true; ; first = false) {
      if (!first) { cnt -= cnt % 8; if (at === have && !cnt) { have = fs.readSync(fd, inp, 0, inp.length, null); at = 0; read += have; if (!have) break; } }
      if (bits(24) !== 0x425a68) { if (first) throw new Error('Not a bzip2 file'); break; }
      const max = (bits(8) - 48) * 100000, tt = new Uint32Array(max);
      for (;;) {
        const m1 = bits(24), m2 = bits(24); bits(16); bits(16);
        if (m1 === 0x177245 && m2 === 0x385090) break;
        if (m1 !== 0x314159 || m2 !== 0x265359 || bits(1)) throw new Error('The file is damaged');
        const orig = bits(24), map = bits(16), seq = []; for (let i = 0; i < 16; i++) if (map & (0x8000 >> i)) { const m = bits(16); for (let j = 0; j < 16; j++) if (m & (0x8000 >> j)) seq.push(i * 16 + j); }
        const syms = seq.length + 2, groups = bits(3), nSel = bits(15), sel = new Uint8Array(nSel), order = [0, 1, 2, 3, 4, 5];
        for (let i = 0; i < nSel; i++) { let j = 0; while (bits(1)) j++; const v = order[j]; order.splice(j, 1); order.unshift(v); sel[i] = v; }
        for (let g = 0; g < groups; g++) {
          const len = new Uint8Array(syms); let l = bits(5); for (let i = 0; i < syms; i++) { while (bits(1)) l += bits(1) ? -1 : 1; if (l < 1 || l > 20) throw new Error('The file is damaged'); len[i] = l; }
          const L = limit[g], B = base[g], P = perm[g]; let code = 0, p = 0; fast.fill(0, g << FAST, (g + 1) << FAST);
          for (let n = 1; n <= 20; n++) {
            B[n] = p - code; for (let i = 0; i < syms; i++) if (len[i] === n) { P[p++] = i; if (n <= FAST) { const s = (g << FAST) + (code << (FAST - n)); fast.fill((i << 5) | n, s, s + (1 << (FAST - n))); } code++; }
            L[n] = code - 1; code <<= 1;
          }
        }
        const mtf = Uint8Array.from(seq), count = new Uint32Array(257), end = syms - 1; let n = 0, run = 0, step = 1, s = 0, left = 0, g = 0;
        for (;;) {
          if (!left) { g = sel[s++]; left = 50; } left--;
          need(20); let v = fast[(g << FAST) + ((acc >>> (cnt - FAST)) & 1023)], sym;
          if (v) { cnt -= v & 31; sym = v >> 5; } else { let k = FAST + 1; const L = limit[g]; for (; ; k++) { if (k > 20) throw new Error('The file is damaged'); v = (acc >>> (cnt - k)) & ((1 << k) - 1); if (v <= L[k]) break; } cnt -= k; sym = perm[g][v + base[g][k]]; }
          if (sym < 2) { run += step << sym; step <<= 1; continue; }
          if (run) { const b = mtf[0]; if (n + run > max) throw new Error('The file is damaged'); count[b + 1] += run; tt.fill(b, n, n + run); n += run; run = 0; step = 1; }
          if (sym === end) break;
          const j = sym - 1, b = mtf[j]; mtf.copyWithin(1, 0, j); mtf[0] = b; if (n >= max) throw new Error('The file is damaged'); tt[n++] = b; count[b + 1]++;
        }
        for (let i = 1; i < 257; i++) count[i] += count[i - 1];
        for (let i = 0; i < n; i++) tt[count[tt[i] & 255]++] |= i << 8;
        let p = tt[orig] >>> 8, same = 0, last = -1;
        for (let i = 0; i < n; i++) {
          p = tt[p]; const b = p & 255; p >>>= 8;
          if (same === 4) { for (let k = b; k > 0; k--) { if (fill === buf.length) flush(); buf[fill++] = last; } same = 0; last = -1; continue; }
          if (b === last) same++; else { same = 1; last = b; } if (fill === buf.length) flush(); buf[fill++] = b;
        }
      }
    }
    flush();
  } finally { fs.closeSync(fd); }
}
/** Writes the files named in want to the folder dir. Returns how many it found. */
function unpack(file, dir, want, progress) {
  const head = Buffer.alloc(512); let got = 0, left = 0, pad = 0, fd = null, found = 0;
  const done = () => { if (fd !== null) { fs.closeSync(fd); fd = null; found++; } };
  try {
    unbz2(file, (b) => {
      for (let i = 0; i < b.length;) {
        if (left) { const n = Math.min(left, b.length - i); if (fd !== null) fs.writeSync(fd, b, i, n); left -= n; i += n; if (!left) done(); continue; }
        if (pad) { const n = Math.min(pad, b.length - i); pad -= n; i += n; continue; }
        const n = Math.min(512 - got, b.length - i); b.copy(head, got, i, i + n); got += n; i += n; if (got < 512) continue; got = 0;
        if (!head[0]) continue;
        const text = (s, e) => head.toString('latin1', s, e).replace(/\0.*$/s, ''), name = path.posix.basename(text(0, 100)), kind = head[156];
        left = parseInt(text(124, 136), 8) || 0; pad = (512 - (left % 512)) % 512;
        if ((kind === 48 || kind === 0) && want.includes(name)) { fd = fs.openSync(path.join(dir, name), 'w'); if (!left) done(); }
      }
    }, progress);
  } finally { if (fd !== null) fs.closeSync(fd); }
  return found;
}
module.exports = { unpack };
if (!isMainThread) { const { file, dir, want } = workerData; let shown = 0; const n = unpack(file, dir, want, (v) => { if (v - shown > 0.01) { shown = v; parentPort.postMessage({ part: v }); } }); parentPort.postMessage({ found: n }); }
