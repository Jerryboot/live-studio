'use strict';
const { app, BrowserWindow, ipcMain, desktopCapturer, dialog, safeStorage, shell, session, Menu, net, screen, powerSaveBlocker, systemPreferences } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { Sink } = require('./sink');
const mkv = require('./mkv');

const MAC = process.platform === 'darwin';
const bin = (name) => path.join(__dirname, 'bin', MAC ? name : name + '.exe');
const FFMPEG = bin('ffmpeg');
// A Mac app must not change its own files, so there the data goes in the usual Library folder.
const DATA = process.env.LIVESTUDIO_DATA || (MAC ? path.join(app.getPath('appData'), 'Live Studio') : path.join(path.dirname(process.execPath), 'data'));
fs.mkdirSync(DATA, { recursive: true });
app.setPath('userData', path.join(DATA, 'profile'));
const STATE = path.join(DATA, 'show.json');
const KEYS = path.join(DATA, 'keys.bin');

const token = crypto.randomBytes(16).toString('hex');
let win, port, quitting = false;
let hasHw = true; // the graphics chip can encode H.264 for FFmpeg
const media = new Map(); // id -> file path
const slides = new Map(); // id -> PDF path
const nets = new Map(); // id -> {url, listen}
const webs = new Map(); // id -> BrowserWindow
const sinks = new Map();
const clips = new Map(); // clips being written
let clipNo = 0;
const headers = new Map(); // feed -> info

const send = (ch, v) => { if (win && !win.isDestroyed()) win.webContents.send(ch, v); };

// ---------- local server: app files, media files and network inputs ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

function sendFile(req, res, file) {
  let st;
  try { st = fs.statSync(file); } catch { res.writeHead(404); return res.end(); }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const m = /^bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const start = m ? +m[1] : 0;
  const end = m && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
  if (start >= st.size && st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
  const h = { 'Content-Type': type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (m) h['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  res.writeHead(m ? 206 : 200, h);
  const s = fs.createReadStream(file, { start, end });
  s.on('error', () => res.destroy());
  res.on('close', () => s.destroy());
  s.pipe(res);
}

function serveNet(res, n) {
  const pre = [];
  if (/^rtsp/i.test(n.url)) pre.push('-rtsp_transport', 'tcp');
  if (n.listen && /^rtmp/i.test(n.url)) pre.push('-listen', '1');
  const v = hasHw && MAC ? ['-c:v', 'h264_videotoolbox', '-realtime', '1', '-b:v', '25M']
    : hasHw ? ['-c:v', 'h264_nvenc', '-preset', 'p4', '-tune', 'll', '-rc', 'vbr', '-cq', '19', '-b:v', '0', '-maxrate', '60M', '-bufsize', '60M']
    : ['-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '18'];
  const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-analyzeduration', '1000000', '-probesize', '3000000', ...pre, '-i', n.url,
    '-map', '0:v:0?', '-map', '0:a:0?', ...v, '-pix_fmt', 'yuv420p', '-g', '30', '-bf', '0',
    '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '192k',
    '-f', 'mp4', '-movflags', 'empty_moov+default_base_moof+frag_keyframe', '-frag_duration', '200000', 'pipe:1'], { windowsHide: true });
  n.proc = p;
  let err = '';
  p.stderr.on('data', (d) => { err = String(d).trim().split('\n').pop().slice(0, 200); });
  p.stdin.on('error', () => {});
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
  p.stdout.pipe(res);
  p.on('close', () => { if (err) send('net-error', { id: n.id, msg: err.split(n.url).join('[address]') }); });
  res.on('close', () => p.kill());
}

function startServer() {
  const srv = http.createServer((req, res) => {
    const parts = decodeURIComponent(req.url.split('?')[0]).split('/').filter(Boolean);
    if (parts.shift() !== token) { res.writeHead(403); return res.end(); }
    const [kind, name] = parts;
    if (kind === 'app' && /^[\w.-]+$/.test(name || '')) return sendFile(req, res, path.join(__dirname, 'ui', name));
    if (kind === 'media' && media.has(name)) return sendFile(req, res, media.get(name));
    if (kind === 'slides' && slides.has(name) && /^\d+$/.test(parts[2] || '')) return serveSlide(res, slides.get(name), +parts[2], new URL(req.url, 'http://x').searchParams);
    if (kind === 'net' && nets.has(name)) return serveNet(res, nets.get(name));
    res.writeHead(404); res.end();
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => { port = srv.address().port; r(); }));
}

// ---------- slides ----------
// PDF pages are drawn by the PDF reader built into Windows or macOS.
const pdfTool = (args) => spawn(MAC ? bin('helper') : bin('slides'), [...(MAC ? ['slides'] : []), ...args.map(String)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
function serveSlide(res, file, n, q) {
  const zoom = Math.min(8, Math.max(1, +q.get('zoom') || 1)); // a page that is shown enlarged is drawn larger, so it stays sharp
  const p = pdfTool(['page', file, n, ...(q.has('small') ? [320, 180] : [Math.round(3840 * zoom), Math.round(2160 * zoom)])]), out = [];
  let err = '';
  p.stdout.on('data', (d) => out.push(d)); p.stderr.on('data', (d) => { err += d; });
  p.on('error', () => { res.writeHead(500); res.end(); });
  p.on('close', (c) => { if (res.headersSent) return; res.writeHead(c ? 500 : 200, { 'Content-Type': c ? 'text/plain' : 'image/png', 'Cache-Control': 'no-store' }); res.end(c ? err : Buffer.concat(out)); });
  res.on('close', () => p.kill());
}
const pdfPages = (file) => new Promise((ok, no) => {
  const p = pdfTool(['info', file]); let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('error', no);
  p.on('close', (c) => (!c && +out > 0 ? ok(+out) : no(new Error(/^locked/.test(err) ? 'This PDF is locked with a password. Save a copy without the password and add that.' : 'This PDF could not be opened. It may be damaged.'))));
});
const run = (cmd, args, env) => new Promise((ok) => {
  const p = spawn(cmd, args, { windowsHide: true, stdio: 'ignore', env: { ...process.env, ...env } }), t = setTimeout(() => p.kill(), 180000);
  p.on('error', () => { clearTimeout(t); ok(-1); }); p.on('close', (c) => { clearTimeout(t); ok(c); });
});
/** Turns a presentation into a PDF with PowerPoint, or else LibreOffice. The result is kept, so it only happens once per version of the file. */
const making = new Map();
function toPdf(file) {
  const s = fs.statSync(file), dir = path.join(DATA, 'slides'), to = path.join(dir, crypto.createHash('sha1').update([file, s.size, s.mtimeMs].join('|')).digest('hex') + '.pdf');
  if (fs.existsSync(to)) { fs.utimesSync(to, new Date(), new Date()); return to; }
  if (!making.has(to)) making.set(to, convert(file, dir, to).finally(() => making.delete(to)));
  return making.get(to);
}
async function convert(file, dir, to) {
  const tmp = path.join(dir, crypto.randomBytes(6).toString('hex')); fs.mkdirSync(tmp, { recursive: true });
  try {
    const made = path.join(tmp, 'out.pdf');
    let found = false;
    if (!MAC) {
      // Macros stay off, and a PowerPoint that was already open is left open.
      const c = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; try { $a = New-Object -ComObject PowerPoint.Application } catch { exit 44 }
        $n = $a.Presentations.Count; $was = $a.AutomationSecurity; $a.AutomationSecurity = 3
        try { $p = $a.Presentations.Open($env:LS_IN, -1, 0, 0); $p.SaveAs($env:LS_OUT, 32); $p.Close() } finally { $a.AutomationSecurity = $was; if ($n -eq 0) { $a.Quit() } }`], { LS_IN: file, LS_OUT: made });
      found = c !== 44 && c !== -1;
    }
    const office = [process.env.LIVESTUDIO_OFFICE, ...(MAC ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice', path.join(os.homedir(), 'Applications/LibreOffice.app/Contents/MacOS/soffice')]
      : [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map((d) => path.join(d, 'LibreOffice', 'program', 'soffice.exe')))].find((f) => f && fs.existsSync(f));
    if (!fs.existsSync(made) && office) {
      found = true;
      await run(office, ['-env:UserInstallation=' + pathToFileURL(path.join(DATA, 'office')).href, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', tmp, file]);
      const f = path.join(tmp, path.basename(file, path.extname(file)) + '.pdf'); if (fs.existsSync(f)) fs.renameSync(f, made);
    }
    if (!found) throw new Error(`PowerPoint files need ${MAC ? '' : 'Microsoft PowerPoint or '}the free LibreOffice on this computer. Or save the slides as a PDF and add that instead.`);
    if (!fs.existsSync(made)) throw new Error('This presentation could not be converted. Save it as a PDF and add that instead.');
    fs.renameSync(made, to);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  // Keep the 20 used last.
  fs.readdirSync(dir).filter((f) => /^[0-9a-f]{40}\.pdf$/.test(f)).map((f) => path.join(dir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs).slice(20)
    .filter((f) => ![...slides.values()].includes(f)).forEach((f) => fs.rmSync(f, { force: true }));
  return to;
}

// ---------- faces ----------
// Uses the face finder built into Windows or macOS, in its own process. Pictures never leave this computer.
let facer = null, faceFails = 0;
function faces({ w, h, data }) {
  if (faceFails > 2) throw new Error('FACES: The face finder keeps stopping');
  const f = (facer ||= startFaces());
  return new Promise((ok, no) => {
    const id = ++f.n, timer = setTimeout(() => f.p.kill(), 8000);
    f.wait = { id, ok: (v) => { clearTimeout(timer); ok(v); }, no: (e) => { clearTimeout(timer); no(e); } };
    const head = Buffer.alloc(12); head.writeInt32LE(id, 0); head.writeInt32LE(w, 4); head.writeInt32LE(h, 8);
    f.p.stdin.write(head); f.p.stdin.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  });
}
function startFaces() {
  const p = spawn(MAC ? bin('helper') : bin('faces'), MAC ? ['faces'] : [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }), f = { p, n: 0, wait: null };
  let buf = '', why = '';
  p.stdin.on('error', () => {}); p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    buf += d; const l = buf.split(/\r?\n/); buf = l.pop();
    for (const s of l) {
      if (s === 'ready') continue;
      if (/^(error|unsupported)/.test(s)) { why = `FACES: This version of ${MAC ? 'macOS' : 'Windows'} has no face finder`; continue; }
      const [id, ...b] = s.split(' ');
      if (f.wait?.id === +id) { faceFails = 0; const x = f.wait; f.wait = null; x.ok(b.map((v) => v.split(',').map(Number))); }
    }
  });
  const gone = () => { if (facer === f) { facer = null; faceFails++; } const x = f.wait; f.wait = null; x?.no(new Error(why || 'The face finder stopped')); };
  p.on('close', gone); p.on('error', () => { why ||= 'FACES: The face finder could not start'; gone(); });
  return f;
}
// ---------- hearing words ----------
// Speech is turned into words in its own process. Sound never leaves this computer.
const hears = new Map(); // input id -> process
const speech = require('./speech')([path.join(DATA, 'speech'), path.join(__dirname, 'bin', 'hear')], (u, o) => net.fetch(u, o), (s) => send('speech', s));
function hearStop(id) { const p = hears.get(id); if (p) { hears.delete(id); p.kill(); } }
function hearStart(id) {
  hearStop(id);
  const dir = path.join(__dirname, 'bin', 'hear'), exe = path.join(dir, MAC ? 'hear' : 'hear.exe'), words = speech.dir();
  if (!words) throw new Error('To listen, he needs the speech files. Download them in his Settings.');
  if (!fs.existsSync(exe)) throw new Error('Part of Live Studio is missing. Extract the whole Live Studio folder again.');
  return new Promise((ok, no) => {
    const p = spawn(exe, [words], { cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); let buf = '', ready = false;
    hears.set(id, p); p.stdin.on('error', () => {}); p.stdout.setEncoding('utf8');
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* the show still comes first without it */ }
    p.stdout.on('data', (d) => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const s of l) { if (s === 'ready') { ready = true; ok(); } else if (s.startsWith('error ')) no(new Error(s.slice(6))); else if (hears.get(id) === p) send('heard', { id, line: s }); } });
    p.on('error', no);
    p.on('close', () => { const mine = hears.get(id) === p; if (mine) hears.delete(id); no(new Error('The speech engine could not start. It may need the Microsoft Visual C++ Redistributable (x64).')); if (mine && ready) send('heard', { id, line: 'gone' }); });
  });
}
function hearSound(id, d) { const s = hears.get(id)?.stdin; if (s?.writable && s.writableLength < 320000) s.write(Buffer.from(d.buffer, d.byteOffset, d.byteLength)); }
// ---------- NDI ----------
const NDI_EXE = bin('ndi');
const ndis = new Map(); // id -> process
let ndiFinder = null, ndiNames = [];
/** Uses the NDI runtime already installed on this computer (NDI Tools, vMix and others include it). */
function ndiDll() {
  const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
  const dirs = ['NDI_RUNTIME_DIR_V6', 'NDI_RUNTIME_DIR_V5', 'NDI_RUNTIME_DIR_V4'].map((k) => process.env[k]).filter(Boolean);
  if (MAC) {
    const list = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
    dirs.push('/usr/local/lib', '/Library/NDI SDK for Apple/lib/macOS', ...list('/Applications').filter((a) => /^NDI.*\.app$/.test(a)).map((a) => path.join('/Applications', a, 'Contents', 'Frameworks')));
    for (const d of dirs) { const f = list(d).filter((x) => /^libndi(\.\d+)*\.dylib$/.test(x)).sort((a, b) => a.length - b.length)[0]; if (f) return path.join(d, f); }
    throw new Error('NDI is not installed on this Mac. Install the free NDI Tools from ndi.video, then try again.');
  }
  for (const p of pf) {
    dirs.push(path.join(p, 'NDI', 'NDI 6 Runtime', 'v6'), path.join(p, 'NDI', 'NDI 6 Tools', 'Runtime'), path.join(p, 'NDI', 'NDI 5 Runtime', 'v5'), path.join(p, 'NDI', 'NDI 5 Tools', 'Runtime'), path.join(p, 'vMix', 'ndi', 'x64'));
  }
  for (const d of dirs) for (const f of ['Processing.NDI.Lib.x64.dll', 'Processing.NDI.Lib.dll']) if (fs.existsSync(path.join(d, f))) return path.join(d, f);
  throw new Error('NDI is not installed on this PC. Install the free NDI Tools from ndi.video, then try again.');
}
function ndiRun(args, onLine) {
  const p = spawn(NDI_EXE, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  p.stdin.on('error', () => {});
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => { buf += d; const l = buf.split(/\r?\n/); buf = l.pop(); l.forEach(onLine); });
  return p;
}
function ndiSources() {
  if (!ndiFinder) {
    const p = (ndiFinder = ndiRun(['find', ndiDll()], (l) => { if (l[0] === '[') ndiNames = JSON.parse(l); }));
    const gone = () => { if (ndiFinder === p) { ndiFinder = null; ndiNames = []; } };
    p.on('close', gone); p.on('error', gone);
  }
  return ndiNames;
}
function openNdi({ id, source, low }) {
  api.closeInput(id);
  const key = crypto.randomBytes(16).toString('hex');
  return new Promise((ok, no) => {
    const p = ndiRun(['recv', ndiDll(), low ? 'low' : 'full', key], (l) => {
      if (l.startsWith('port ')) ok(`http://127.0.0.1:${+l.slice(5)}/${key}`);
      else if (l.startsWith('error ')) no(new Error(l.slice(6)));
    });
    ndis.set(id, p);
    p.on('error', (e) => no(e));
    p.on('close', () => { if (ndis.get(id) === p) ndis.delete(id); no(new Error('The NDI receiver stopped')); });
    p.stdin.write(source.replace(/[\r\n]/g, '') + '\n');
  });
}

// ---------- phone / tablet remote ----------
let remote = null, remoteState = {};
function lanIPs() {
  return Object.values(os.networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address);
}
const REMOTE_CMDS = new Set(['preview', 'take', 'cut', 'auto', 'ftb', 'overlay', 'replay', 'record', 'clip', 'slide']);
function startRemote() {
  if (remote) return Promise.resolve(remote.info);
  const code = crypto.randomBytes(6).toString('hex');
  const srv = http.createServer((req, res) => {
    const parts = req.url.split('/').filter(Boolean);
    if (parts[0] !== code) { res.writeHead(403); return res.end('Open the full link shown in Live Studio.'); }
    if (!parts[1]) return sendFile(req, res, path.join(__dirname, 'ui', 'remote.html'));
    if (parts[1] === 'state') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(remoteState)); }
    if (parts[1] === 'cmd' && req.method === 'POST') {
      let b = '';
      req.on('data', (d) => { b += d; if (b.length > 2000) req.destroy(); });
      req.on('end', () => {
        try { const c = JSON.parse(b); if (REMOTE_CMDS.has(c.cmd)) send('remote-cmd', c); } catch { /* ignore malformed */ }
        res.writeHead(204); res.end();
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(process.env.LIVESTUDIO_REMOTE_PORT || 8099, () => {
      const p = srv.address().port;
      remote = { srv, info: { urls: lanIPs().map((ip) => `http://${ip}:${p}/${code}/`), local: `http://127.0.0.1:${p}/${code}/` } };
      resolve(remote.info);
    });
  });
}
function stopRemote() { if (remote) { remote.srv.closeAllConnections(); remote.srv.close(); remote = null; } }

// ---------- output on a second screen ----------
const outWins = new Map(); // display id -> full-screen window
const outReady = new Set(); // displays the app has just asked to open
let awake = null;
const shows = () => screen.getAllDisplays().filter((d) => d.bounds.width);
function displays() {
  const here = screen.getDisplayMatching(win.getBounds()).id;
  return shows().map((d, n) => ({ id: String(d.id), name: d.label || 'Screen ' + (n + 1), w: Math.round(d.size.width * d.scaleFactor), h: Math.round(d.size.height * d.scaleFactor), hz: Math.round(d.displayFrequency || 0), main: d.id === screen.getPrimaryDisplay().id, here: d.id === here }));
}
function closeScreen(id) { const w = outWins.get(id); if (w && !w.isDestroyed()) w.destroy(); }
function watchScreens() {
  let t;
  const tell = () => { clearTimeout(t); t = setTimeout(() => { if (win && !win.isDestroyed()) send('displays', displays()); }, 400); };
  screen.on('display-added', tell);
  // Closed at once, because the system would otherwise move it on top of the operator's screen.
  screen.on('display-removed', (_e, d) => { closeScreen(String(d.id)); tell(); });
  screen.on('display-metrics-changed', () => { for (const d of shows()) { const w = outWins.get(String(d.id)); if (w && !w.isDestroyed()) w.setBounds(d.bounds); } tell(); });
  win.on('moved', tell);
  // If the app page starts again, it opens its screens itself.
  win.webContents.on('did-navigate', () => { for (const id of [...outWins.keys()]) closeScreen(id); });
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const id = (/^screen-(-?\d+)$/.exec(frameName) || [])[1], d = id && outReady.delete(id) && shows().find((x) => String(x.id) === id);
    if (url !== 'about:blank' || !d) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: { ...d.bounds, show: false, frame: false, thickFrame: false, roundedCorners: false, hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false, focusable: false, skipTaskbar: true, enableLargerThanScreen: true, backgroundColor: '#000000', title: 'Live Studio output', webPreferences: { backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false } } };
  });
  win.webContents.on('did-create-window', (w, { frameName }) => {
    const id = frameName.slice(7), d = shows().find((x) => String(x.id) === id);
    outWins.set(id, w);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.on('closed', () => {
      if (outWins.get(id) === w) outWins.delete(id);
      if (!outWins.size && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
      send('screen-closed', id);
    });
    if (awake === null) awake = powerSaveBlocker.start('prevent-display-sleep');
    // Set again after opening: Windows first shrinks it to leave room for a taskbar, and scaling can differ between screens.
    const fit = () => { if (d && !w.isDestroyed()) w.setBounds(d.bounds); };
    w.setAlwaysOnTop(true, 'screen-saver'); fit();
    if (process.env.LIVESTUDIO_HIDDEN) return;
    w.showInactive(); fit();
  });
}
/** Asks the system to extend the desktop onto the other screen instead of copying it. */
function extendDesktop() {
  if (MAC) return new Promise((ok, no) => {
    const p = spawn(bin('helper'), ['extend'], { stdio: 'ignore' });
    const bad = () => no(new Error('macOS found no second screen to extend to. Check that the cable is in and the screen is on. You can also choose it in System Settings, under Displays.'));
    p.on('error', bad); p.on('close', () => setTimeout(() => (shows().length > 1 ? ok() : bad()), 2500));
  });
  const code = 'Add-Type -Namespace L -Name D -MemberDefinition \'[DllImport("user32.dll")] public static extern int SetDisplayConfig(uint a, IntPtr b, uint c, IntPtr d, uint f);\'; exit [L.D]::SetDisplayConfig(0,[IntPtr]::Zero,0,[IntPtr]::Zero,0x84)';
  return new Promise((ok, no) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], { windowsHide: true });
    p.on('error', () => no(new Error('Windows could not change the screens. Press Windows + P and choose Extend.')));
    p.on('close', (c) => (c === 0 && shows().length > 1 ? ok() : setTimeout(() => (c === 0 && shows().length > 1 ? ok() : no(new Error('Windows found no second screen. Check that the cable is in and the screen is on, then try again.'))), 2500)));
  });
}

// ---------- Live Studio Camera ----------
let cam = null;
const camTool = (args) => new Promise((ok, no) => {
  const p = spawn(bin('cam'), args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); let err = '';
  p.stderr.on('data', (d) => { err += d; }); p.on('error', no);
  p.on('close', (c) => (c ? no(new Error('Windows did not accept the camera. ' + err.trim().slice(0, 200))) : ok()));
});
function camStop() { const p = cam; cam = null; if (p) p.stdin.end(); }
async function camStart() {
  if (MAC) throw new Error('The camera is only available on Windows for now.');
  await camTool(['add', bin('livecam').replace(/exe$/, 'dll')]);
  if (cam) return;
  const p = (cam = spawn(bin('cam'), ['send'], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] }));
  p.stdin.on('error', () => {});
  const gone = () => { if (cam === p) { cam = null; send('cam-stopped'); } };
  p.on('error', gone); p.on('close', gone);
}
function camFrame(w, h, d) {
  if (!cam || cam.stdin.writableLength > 7e6) return; // a late picture is no use to anybody
  const head = Buffer.alloc(8); head.writeInt32LE(w, 0); head.writeInt32LE(h, 4);
  cam.stdin.write(head); cam.stdin.write(Buffer.from(d.buffer, d.byteOffset, d.byteLength));
}

// ---------- helpers ----------
const NET_OK = /^(rtsps?|rtmps?|srt|https?|udp):\/\//i;
function loadKeys() {
  try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(KEYS))); } catch { return {}; }
}
function writeAtomic(file, data) { fs.writeFileSync(file + '.tmp', data); fs.renameSync(file + '.tmp', file); }
const recDir = () => process.env.LIVESTUDIO_REC || path.join(app.getPath('videos'), 'LiveStudio');

const api = {
  init() {
    let show = null;
    try { show = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { /* first run */ }
    return { show, base: `/${token}`, recDir: recDir(), ips: lanIPs() };
  },
  saveShow(s) { writeAtomic(STATE, JSON.stringify(s, null, 1)); },
  keyInfo() { const k = loadKeys(); return Object.fromEntries(Object.keys(k).map((i) => [i, !!k[i]])); },
  setKey({ id, key }) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error(`${MAC ? 'The Mac Keychain' : 'Windows encryption'} is unavailable, so the key was not saved.`);
    const k = loadKeys();
    if (key) k[id] = key; else delete k[id];
    writeAtomic(KEYS, safeStorage.encryptString(JSON.stringify(k)));
  },
  async sources() {
    const get = () => desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 240, height: 135 } });
    // Asking for the list is also what makes macOS show its permission question.
    const s = MAC ? await get().catch(() => []) : await get();
    if (MAC && systemPreferences.getMediaAccessStatus('screen') !== 'granted') throw new Error('macOS must allow this first. Open System Settings, Privacy & Security, Screen Recording, turn on Live Studio, then reopen it.');
    return s.map((x) => ({ id: x.id, name: x.name, thumb: x.thumbnail.toDataURL() }));
  },
  async pickFiles() {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [
      { name: 'Video, audio and pictures', extensions: Object.keys(MIME).filter((e) => !/html|js|css/.test(e)).map((e) => e.slice(1)) }, { name: 'All files', extensions: ['*'] }] });
    return r.canceled ? [] : r.filePaths;
  },
  openMedia({ id, file }) {
    if (!fs.existsSync(file)) throw new Error('File not found: ' + file);
    media.set(id, file);
    return { url: `/${token}/media/${id}`, type: (MIME[path.extname(file).toLowerCase()] || 'video/').split('/')[0], name: path.basename(file) };
  },
  async pickSlides() {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF and PowerPoint', extensions: ['pdf', 'pptx', 'ppt', 'ppsx', 'pps', 'pptm', 'odp'] }] });
    return r.canceled ? [] : r.filePaths;
  },
  async openSlides({ id, file }) {
    if (!fs.existsSync(file)) throw new Error('File not found: ' + file);
    const pdf = /\.pdf$/i.test(file) ? file : await toPdf(file), pages = await pdfPages(pdf);
    slides.set(id, pdf);
    return { url: `/${token}/slides/${id}/`, pages };
  },
  async pickBack() {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Video and pictures', extensions: Object.keys(MIME).filter((e) => /^(video|image)/.test(MIME[e])).map((e) => e.slice(1)) }] });
    return r.canceled ? '' : r.filePaths[0];
  },
  async pickLut() {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'LUT (.cube)', extensions: ['cube'] }] });
    return r.canceled ? '' : r.filePaths[0];
  },
  readLut(file) {
    if (!/\.cube$/i.test(file)) throw new Error('Choose a .cube LUT file.');
    if (!fs.existsSync(file)) throw new Error('LUT file not found: ' + path.basename(file));
    if (fs.statSync(file).size > 20e6) throw new Error('This LUT file is too large.');
    return fs.readFileSync(file, 'utf8');
  },
  openNet({ id, url, listen }) {
    if (!NET_OK.test(url)) throw new Error('Address must start with rtsp, rtmp, srt, http(s) or udp.');
    nets.set(id, { id, url, listen });
    return `/${token}/net/${id}`;
  },
  openWeb({ id, url, w, h }) {
    if (!/^https?:\/\//i.test(url)) throw new Error('Web address must start with http:// or https://');
    api.closeInput(id);
    const b = new BrowserWindow({ show: false, width: w, height: h, useContentSize: true, enableLargerThanScreen: true, transparent: true, frame: false,
      webPreferences: { offscreen: true, partition: 'websource', sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    b.setContentSize(w, h); // creation is limited to the monitor size, this is not
    b.webContents.setAudioMuted(true);
    b.webContents.setFrameRate(30);
    b.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    b.webContents.on('paint', (_e, _d, img) => {
      const s = img.getSize();
      if (s.width) send('web-frame', { id, w: s.width, h: s.height, data: img.toBitmap() });
    });
    b.loadURL(url).catch((e) => send('net-error', { id, msg: 'Page failed to load: ' + e.code }));
    webs.set(id, b);
  },
  faces, displays, closeScreen, extendDesktop,
  screenReady(id) { outReady.add(String(id)); },
  ndiSources, openNdi,
  camStart, camStop, hearStart, hearStop, speechState: () => speech.state(), speechGet: () => speech.get(), speechStop: () => speech.stop(),
  async camRemove() { camStop(); await camTool(['remove']); },
  closeInput(id) {
    const r = ndis.get(id);
    if (r) { ndis.delete(id); r.kill(); }
    media.delete(id); slides.delete(id);
    const n = nets.get(id);
    if (n) { if (n.proc) n.proc.kill(); nets.delete(id); }
    const w = webs.get(id);
    if (w) { webs.delete(id); if (!w.isDestroyed()) w.destroy(); }
  },
  startSink({ id, feed, kind, url, name, codec, hold }) {
    if (sinks.has(id)) throw new Error('Already running');
    let target;
    if (kind === 'file') {
      fs.mkdirSync(recDir(), { recursive: true });
      const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-');
      name = String(name || feed).replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim().slice(0, 90);
      target = (n) => {
        let f, i = n;
        do { f = path.join(recDir(), `${stamp} ${name}${i ? ' part' + (i + 1) : ''}.mp4`); i++; } while (fs.existsSync(f));
        return f;
      };
    } else {
      const key = loadKeys()[id] || '';
      if (kind === 'rtmp' && !/^rtmps?:\/\//i.test(url)) throw new Error('Server address must start with rtmp:// or rtmps://');
      if (kind === 'srt' && !/^srt:\/\//i.test(url)) throw new Error('Address must start with srt://');
      if (kind === 'srt' && codec === 'av1') throw new Error('SRT cannot carry AV1. Choose HEVC or H.264.');
      const full = key ? url.replace(/\/+$/, '') + '/' + key : url;
      target = () => full;
    }
    const s = new Sink({ id, feed, kind, target, holdMs: Math.max(0, +hold || 0) * 6e4 }, {
      ffmpeg: FFMPEG,
      status: (v) => { send('sink', v); if (v.state === 'stopped' || (v.state === 'error')) { sinks.delete(id); stayAwake(); } },
      needKey: (f) => send('need-key', f),
      congested: (f) => send('congested', f),
      silent: (f) => send('line-silent', f),
    });
    sinks.set(id, s); stayAwake();
    if (headers.has(feed)) s.setHeader(headers.get(feed));
  },
  async stopSink(id) { const s = sinks.get(id); if (s) await s.stop(); },
  sinkStats() { return [...sinks.values()].map((s) => ({ id: s.id, bytes: s.bytes, drops: s.drops, state: s.state, queued: s.proc ? s.proc.stdin.writableLength : 0 })); },
  feedStop(feed) { headers.delete(feed); },
  startRemote, stopRemote,
  clipStart({ info, secs }) {
    const dir = path.join(recDir(), 'Clips');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-');
    let file, i = 1;
    do { file = path.join(dir, `${stamp} Clip ${+secs}s${i > 1 ? ' (' + i + ')' : ''}.mp4`); i++; } while (fs.existsSync(file) || [...clips.values()].some((c) => c.file === file));
    const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'matroska', '-i', 'pipe:0', '-map', '0', '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', '-n', file], { windowsHide: true });
    const c = { p, file, err: '' }, id = ++clipNo;
    c.done = new Promise((r) => { p.on('close', r); p.on('error', (e) => { c.err = e.message; r(-1); }); });
    p.stderr.on('data', (d) => { c.err = String(d).trim().split('\n').pop(); });
    p.stdin.on('error', () => {});
    p.stdin.write(mkv.header(info));
    clips.set(id, c);
    return id;
  },
  async clipData({ id, list, data }) {
    const c = clips.get(id); if (!c) return;
    const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength); let at = 0, room = true;
    for (const [track, ts, key, len] of list) { room = c.p.stdin.write(mkv.block(track, ts, key, b.subarray(at, at + len))); at += len; }
    if (!room) await Promise.race([new Promise((r) => c.p.stdin.once('drain', r)), c.done]);
  },
  async clipEnd(id) {
    const c = clips.get(id);
    c.p.stdin.end();
    const code = await c.done;
    clips.delete(id);
    if (code !== 0) { fs.rmSync(c.file, { force: true }); throw new Error('The clip could not be saved. ' + c.err); }
    return path.basename(c.file);
  },
  openClips() { const d = path.join(recDir(), 'Clips'); fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); },
  openRecordings() { fs.mkdirSync(recDir(), { recursive: true }); return shell.openPath(recDir()); },
};

/** A laptop left alone must not fall asleep in the middle of a stream or recording. */
let working = null;
function stayAwake() {
  if (sinks.size && working === null) working = powerSaveBlocker.start('prevent-app-suspension');
  else if (!sinks.size && working !== null) { powerSaveBlocker.stop(working); working = null; }
}

function wire() {
  const own = (e) => e.sender === win?.webContents && e.senderFrame === win.webContents.mainFrame;
  ipcMain.handle('api', async (e, name, arg) => {
    if (!own(e) || !Object.hasOwn(api, name)) throw new Error('blocked');
    return api[name](arg);
  });
  ipcMain.on('feed-header', (e, feed, info) => {
    if (!own(e)) return;
    headers.set(feed, info);
    for (const s of sinks.values()) if (s.feed === feed && !s.header) s.setHeader(info);
  });
  ipcMain.on('chunk', (e, feed, track, ts, key, data, cap) => {
    if (!own(e)) return;
    for (const s of sinks.values()) {
      // A recording of one input brings its own sound, so the shared sound skips it.
      if (feed === '*' ? s.feed.startsWith('pair') : s.feed !== feed) continue;
      if (cap) s.capBps = cap;
      s.write(track, ts, key, data);
    }
  });
  ipcMain.on('cam-frame', (e, w, h, d) => { if (own(e)) camFrame(w, h, d); });
  ipcMain.on('hear-sound', (e, id, d) => { if (own(e)) hearSound(id, d); });
  ipcMain.on('remote-state', (e, s) => { if (own(e)) remoteState = s; });
}

function detectHw() {
  const p = spawn(FFMPEG, ['-loglevel', 'quiet', '-f', 'lavfi', '-i', 'color=s=640x360:r=30', '-frames:v', '2', '-c:v', MAC ? 'h264_videotoolbox' : 'h264_nvenc', '-f', 'null', '-'], { windowsHide: true });
  p.on('close', (c) => { hasHw = c === 0; });
  p.on('error', () => { hasHw = false; });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    // On a Mac, copy, paste and quit only work when the app has a menu.
    Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'togglefullscreen' }] }]) : null);
    detectHw();
    await startServer();
    wire();
    const origin = `http://127.0.0.1:${port}`;
    const allow = (wc, perm) => wc === win?.webContents && ['media', 'display-capture', 'speaker-selection', 'fullscreen'].includes(perm);
    session.defaultSession.setPermissionRequestHandler(async (wc, perm, cb, d) => {
      if (!allow(wc, perm)) return cb(false);
      // macOS asks the person the first time a camera or microphone is used.
      if (MAC && perm === 'media') for (const t of d.mediaTypes || []) if (!(await systemPreferences.askForMediaAccess(t === 'video' ? 'camera' : 'microphone').catch(() => false))) return cb(false);
      cb(true);
    });
    session.defaultSession.setPermissionCheckHandler((wc, perm) => allow(wc, perm));
    const ws = session.fromPartition('websource');
    ws.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    ws.setPermissionCheckHandler(() => false);
    ws.on('will-download', (e) => e.preventDefault());
    win = new BrowserWindow({ width: 1600, height: 950, minWidth: 1120, minHeight: 700, backgroundColor: '#14161a', title: 'Live Studio', show: !process.env.LIVESTUDIO_HIDDEN,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
    watchScreens();
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.on('close', async (e) => {
      if (quitting) return;
      e.preventDefault();
      if (sinks.size) {
        const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Stop and close', 'Keep going'], defaultId: 1, cancelId: 1, message: 'You are still streaming or recording.', detail: 'Closing stops every stream and finishes the recording file.' });
        if (r.response !== 0) return;
      }
      quitting = true;
      await Promise.all([...sinks.values()].map((s) => s.stop()));
      await Promise.race([Promise.all([...clips.values()].map((c) => c.done)), new Promise((r) => setTimeout(r, 10000))]);
      app.quit();
    });
    win.loadURL(`${origin}/${token}/app/index.html`);
    app.emit('studio-ready', win);
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (e) => {
    // Cmd+Q comes here first, so it goes through the same questions and tidy finish as closing the window.
    if (MAC && !quitting && win && !win.isDestroyed()) { e.preventDefault(); win.close(); return; }
    quitting = true; stopRemote(); camStop(); speech.stop(); for (const id of [...hears.keys()]) hearStop(id); if (ndiFinder) ndiFinder.kill(); if (facer) facer.p.kill(); for (const id of [...nets.keys(), ...webs.keys(), ...ndis.keys()]) api.closeInput(id);
  });
}
