// A sink is one destination (a platform, an SRT address or a file). Each has its
// own FFmpeg process, so one failing destination never disturbs the others.
'use strict';
const { spawn } = require('child_process');
const mkv = require('./mkv');

class Sink {
  /** o: {id, feed, kind:'rtmp'|'srt'|'file', target()} ; hooks: {ffmpeg, status, needKey, congested} */
  constructor(o, hooks) {
    Object.assign(this, o);
    this.hooks = hooks;
    this.bytes = 0;
    this.drops = 0;
    this.retry = 0;
    this.stopped = false;
    this.header = null;
    this.capBps = 12e6;
    this.lastErr = '';
    // A lost connection is retried for holdMs before this destination gives up. 0 means never give up.
    this.holdMs = o.holdMs || 0;
    this.lostAt = 0;
    this.everLive = false;
    this.done = new Promise((r) => (this.resolveDone = r));
  }

  setHeader(info) {
    this.info = info;
    this.header = mkv.header(info);
    if (!this.proc && !this.stopped) this.launch();
  }

  launch() {
    this.target_ = this.target(this.retry);
    this.waitKey = true;
    this.base = null;
    this.outTime = 0;
    this.held = [];
    const args = ['-hide_banner', '-loglevel', 'warning', '-nostats', '-progress', 'pipe:1', '-stats_period', '1',
      '-f', 'matroska', '-analyzeduration', '1000000', '-probesize', '4000000', '-i', 'pipe:0', '-map', '0', '-c', 'copy'];
    if (this.kind === 'rtmp') {
      if (this.info.codec !== 'h264') args.push('-rtmp_enhanced_codecs', this.info.codec === 'av1' ? 'av01' : 'hvc1');
      args.push('-flvflags', 'no_duration_filesize', '-f', 'flv', this.target_);
    } else if (this.kind === 'srt') {
      args.push('-f', 'mpegts', this.target_);
    } else {
      // Crash-safe while recording, becomes a normal MP4 when finished.
      args.push('-movflags', '+hybrid_fragmented', '-f', 'mp4', '-n', this.target_);
    }
    if (this.lostAt) this.report('reconnecting', this.lastErr); else this.report('connecting');
    this.movedAt = Date.now();
    this.watch();
    const p = (this.proc = spawn(this.hooks.ffmpeg, args, { windowsHide: true }));
    p.stdin.on('error', () => {});
    p.stdin.write(this.header);
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) {
        const m = /^out_time_us=(\d+)/.exec(l);
        if (m && +m[1] > this.outTime) {
          this.outTime = +m[1];
          this.movedAt = Date.now();
          this.retry = 0;
          this.lostAt = 0;
          this.everLive = true;
          if (this.state !== 'live' && !this.stopped) { this.liveAt = Date.now(); this.report('live'); }
        }
      }
    });
    p.stderr.on('data', (d) => {
      const line = this.redact(String(d)).trim().split('\n').pop();
      if (line) this.lastErr = this.friendly(line).slice(0, 240);
    });
    p.on('error', (e) => { this.lastErr = e.message; });
    p.on('close', (code) => this.closed(code));
    this.hooks.needKey(this.feed);
  }

  /** Stream keys must never reach the screen or a log. */
  redact(s) {
    if (this.kind === 'file') return s;
    const t = this.target_;
    const tail = t.slice(t.lastIndexOf('/') + 1);
    s = s.split(t).join('[address]');
    return tail.length > 3 ? s.split(tail).join('[key]') : s;
  }

  friendly(line) {
    if (this.kind === 'file') return line;
    if (/-138|-10060|-10061|-10051|-10065|refused|timed? ?out|resolve|unreachable|Name or service/i.test(line)) return 'Cannot reach the server. Check the address and your internet connection';
    if (/-10053|-10054|Broken pipe|I\/O error|Input\/output|reset|End of file|Publish|Unauthorized|Forbidden|denied/i.test(line)) return 'The server closed the connection. Check the stream key and that the event is ready';
    return line;
  }

  report(state, msg) {
    this.state = state;
    this.hooks.status({ id: this.id, state, msg: msg || '', until: this.lostAt && this.holdMs ? this.lostAt + this.holdMs : 0, bytes: this.bytes, drops: this.drops, file: this.kind === 'file' ? this.target_ : undefined });
  }

  /** A dead line often gives no error at all, so notice when data stops moving. */
  watch() {
    clearInterval(this.watcher);
    if (this.kind === 'file') return;
    this.watcher = setInterval(() => {
      if (!this.proc || this.stopped) return;
      const quiet = Date.now() - this.movedAt, silent = this.state === 'live' && quiet > 2500;
      if (silent !== this.silent) { this.silent = silent; if (silent) this.hooks.silent(this.feed); }
      // An SRT address may be waiting for the other side to call, so only a stream that was live counts.
      if (quiet > (this.state === 'live' ? 10000 : this.kind === 'srt' ? Infinity : 12000)) { this.lastErr = 'No signal to the server. Check your internet connection'; this.proc.kill(); }
    }, 1000);
  }

  closed(code) {
    this.proc = null;
    clearInterval(this.watcher);
    if (this.stopped) {
      const bad = this.kind === 'file' && code !== 0;
      this.report(bad ? 'error' : 'stopped', bad ? this.lastErr : '');
      return this.resolveDone();
    }
    if (this.kind === 'file') {
      const wait = Math.min(15, 2 ** this.retry++);
      this.report('reconnecting', `${this.lastErr || 'Recording stopped'} (retrying in ${wait}s)`);
      this.timer = setTimeout(() => this.launch(), wait * 1000);
      return;
    }
    this.lostAt ||= Date.now();
    // Quick at first, then every 5 seconds, so the stream returns soon after the internet does.
    const wait = Math.min(5, 2 ** this.retry++) * 1000, left = this.holdMs ? this.lostAt + this.holdMs - Date.now() : Infinity;
    if (left <= 0) return this.giveUp();
    this.report('reconnecting', this.lastErr || 'Connection closed');
    this.timer = setTimeout(() => (left <= wait ? this.giveUp() : this.launch()), Math.min(wait, left));
  }

  giveUp() {
    const n = this.holdMs / 6e4, why = this.lastErr ? ' ' + this.lastErr + '.' : '';
    this.stopped = true;
    this.report('error', `${this.everLive ? 'This stream ended: the connection did not come back' : 'Could not connect'} within ${n} minute${n === 1 ? '' : 's'}.${why}`);
    this.resolveDone();
  }

  write(track, ts, key, data) {
    const p = this.proc;
    if (!p || this.stopped || !p.stdin.writable) return;
    const queued = p.stdin.writableLength;
    const oneSecond = Math.max(this.capBps / 8, 250000);
    // Data always queues while a connection opens; that says nothing about upload speed.
    const settled = this.state === 'live' && Date.now() - this.liveAt > 4000;
    // A slow line still moves. A dead one must not lower the quality of the recording and other destinations.
    const moving = Date.now() - this.movedAt < 1500;
    if (settled && moving && queued > oneSecond && Date.now() - (this.lastCong || 0) > 3000) {
      this.lastCong = Date.now();
      this.hooks.congested(this.feed);
    }
    if (queued > oneSecond * 4 && !this.waitKey) {
      // Upload cannot keep up: skip to the next clean picture instead of falling behind.
      this.waitKey = true;
      this.drops++;
      this.hooks.needKey(this.feed);
    }
    if (this.waitKey) {
      // Sound arrives before the picture it belongs to (video takes longer to encode),
      // so keep the last seconds of it until a clean picture opens the stream.
      if (track === 2) {
        this.held.push([ts, data]);
        while (ts - this.held[0][0] > 3e6) this.held.shift();
      }
      if (track !== 1 || !key || queued > oneSecond) return;
      this.waitKey = false;
      if (this.base === null) this.base = ts;
      this.put(1, ts, key, data);
      for (const [t, d] of this.held) if (t >= ts) this.put(2, t, true, d);
      this.held = [];
      return;
    }
    this.put(track, ts, key, data);
  }

  put(track, ts, key, data) {
    if (ts < this.base) return;
    this.bytes += data.byteLength;
    this.proc.stdin.write(mkv.block(track, ts - this.base, key, data));
  }

  stop() {
    if (this.stopped) return this.done;
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.watcher);
    const p = this.proc;
    if (!p) {
      this.report('stopped');
      this.resolveDone();
    } else {
      this.report('stopping');
      p.stdin.end();
      const limit = this.kind === 'file' ? 30000 : 6000;
      setTimeout(() => { if (this.proc === p) p.kill(); }, limit).unref();
    }
    return this.done;
  }
}

module.exports = { Sink };
