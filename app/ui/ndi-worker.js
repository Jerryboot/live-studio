// Reads frames from the NDI bridge away from the interface thread.
// Message layout: 8 little-endian int32 (magic, type, length, a, b, c, d, e), then the data.
const FORMATS = ['NV12', 'BGRA', 'BGRX'];
let waiting = 0; // pictures handed over and not yet picked up

onmessage = async (e) => {
  if (e.data === 'ok') { waiting--; return; }
  try {
    const res = await fetch(e.data);
    if (!res.ok) throw new Error('refused');
    const rd = res.body.getReader();
    const head = new Uint8Array(32), hv = new DataView(head.buffer);
    let body = new Uint8Array(0), hn = 0, bn = 0, len = 0, type = 0;
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      let p = 0;
      while (p < value.length || (hn === 32 && bn === len)) {
        if (hn < 32) {
          const n = Math.min(32 - hn, value.length - p);
          head.set(value.subarray(p, p + n), hn); hn += n; p += n;
          if (hn < 32) break;
          if (hv.getInt32(0, true) !== 0x3149444e) throw new Error('out of step');
          type = hv.getInt32(4, true); len = hv.getInt32(8, true); bn = 0;
          // Sound is handed over whole; the picture buffer is reused.
          if (type === 2) body = new Uint8Array(len); else if (body.length !== len && len) body = new Uint8Array(len);
        }
        const n = Math.min(len - bn, value.length - p);
        if (n) { body.set(value.subarray(p, p + n), bn); bn += n; p += n; }
        if (bn < len) break;
        const i = (k) => hv.getInt32(k * 4, true);
        if (type === 1 && waiting < 3) {
          const w = i(3), h = i(4), hd = h > 576;
          const f = new VideoFrame(body, { format: FORMATS[i(5)], codedWidth: w, codedHeight: h, timestamp: Math.round(performance.now() * 1000),
            colorSpace: i(5) ? undefined : { primaries: hd ? 'bt709' : 'smpte170m', transfer: hd ? 'bt709' : 'smpte170m', matrix: hd ? 'bt709' : 'smpte170m', fullRange: false } });
          waiting++;
          postMessage({ frame: f, fps: i(7) ? i(6) / i(7) : 0 }, [f]);
        } else if (type === 2) { postMessage({ pcm: body.buffer, rate: i(3), channels: i(4), samples: i(5) }, [body.buffer]); body = new Uint8Array(0); }
        else if (type === 3) postMessage({ idle: true });
        hn = 0; bn = 0; len = -1;
      }
    }
  } catch { /* reported below */ }
  postMessage({ closed: true });
};
