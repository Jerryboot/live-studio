// Opens the finished app like a new user would, uses it, and checks what comes out.
// node smoke.mjs <app executable> <folder with ffmpeg and ffprobe> <empty work folder>
// SMOKE_SAY: a recording of someone saying "Good morning church, Jesus loves you" or similar. Downloads the speech files (464 MB) with the app's own button.
// SMOKE_FACE: a picture or video with one or more faces. SMOKE_NDI: folder with a test NDI library.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { makePdf } from './pdf.mjs';
process.env.LIVESTUDIO_CAMERA = 'Test' + process.pid; // keeps clear of a Live Studio that is in use on this computer

const [exe, bin, work] = process.argv.slice(2), MAC = process.platform === 'darwin', X = MAC ? '' : '.exe';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rec = path.join(work, 'rec'), media = path.join(work, 'media'); fs.mkdirSync(media, { recursive: true });
const tool = (name, args, ms = 60000) => new Promise((ok) => {
  const p = spawn(path.join(bin, name + X), args, { windowsHide: true }), out = []; let err = '';
  const t = setTimeout(() => p.kill(), ms);
  p.stdout.on('data', (d) => out.push(d)); p.stderr.on('data', (d) => (err += d));
  p.on('error', (e) => { clearTimeout(t); ok({ code: -1, out: Buffer.alloc(0), err: e.message }); });
  p.on('close', (code) => { clearTimeout(t); ok({ code, out: Buffer.concat(out), err }); });
});
const probe = async (f) => {
  const q = await tool('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_name,width,height,nb_read_packets:format=duration', '-of', 'json', f]);
  const j = JSON.parse(q.out.toString() || '{}'), bad = (await tool('ffmpeg', ['-v', 'error', '-i', f, '-f', 'null', '-'])).err.trim();
  const vol = /mean_volume: ([-\d.]+)/.exec((await tool('ffmpeg', ['-hide_banner', '-i', f, '-vn', '-af', 'volumedetect', '-f', 'null', '-'])).err);
  return { file: path.basename(f), streams: (j.streams || []).map((s) => [s.codec_name, s.width, s.height, +s.nb_read_packets].filter((x) => x !== undefined)), secs: +(+j.format?.duration || 0).toFixed(1), sound: vol ? +vol[1] : null, bad: bad.slice(0, 200), mb: +(fs.statSync(f).size / 1e6).toFixed(2) };
};

const report = {}, failed = [];
/** Runs one check. A soft one is reported, but does not fail the build. */
async function check(name, fn, soft) {
  const t = Date.now();
  try { report[name] = await fn(); } catch (e) { report[name] = { problem: e.message }; if (!soft) failed.push(name); }
  console.log(`${report[name]?.problem ? (soft ? 'NOTE' : 'FAIL') : 'ok  '} ${name} (${((Date.now() - t) / 1000).toFixed(1)} s) ${JSON.stringify(report[name])}`);
}
/** A missing level means no sound at all. */
const loud = (g) => g.sound !== null && g.sound > -40;
const must = (ok, msg, v) => { if (!ok) throw new Error(`${msg}: ${JSON.stringify(v)}`); };

const tone = path.join(media, 'tone.mp4');
must((await tool('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30', '-f', 'lavfi', '-i', 'sine=440:r=48000', '-t', '6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', tone])).code === 0, 'test video', tone);
let face = process.env.SMOKE_FACE;
if (face && /\.(png|jpe?g)$/i.test(face)) { const f = path.join(media, 'face.mp4'); await tool('ffmpeg', ['-y', '-v', 'error', '-loop', '1', '-i', face, '-t', '4', '-r', '30', '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:200:0', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f]); face = f; }

const env = { ...process.env, LIVESTUDIO_HIDDEN: '1', LIVESTUDIO_DATA: path.join(work, 'data'), LIVESTUDIO_REC: rec, LIVESTUDIO_REMOTE_PORT: '18978', ...(process.env.SMOKE_NDI ? { NDI_RUNTIME_DIR_V6: process.env.SMOKE_NDI } : {}) };
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(exe, ['--remote-debugging-port=19334', '--remote-allow-origins=*'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '', gone = null; app.stdout.on('data', (d) => (log += d)); app.stderr.on('data', (d) => (log += d)); app.on('close', (c, s) => { gone = [c, s]; });
let ws, n = 0; const calls = new Map();
const cdp = (method, params = {}, ms = 40000) => new Promise((ok, no) => {
  const id = ++n, t = setTimeout(() => { calls.delete(id); no(new Error('no answer in ' + ms / 1000 + ' s')); }, ms);
  calls.set(id, (m) => { clearTimeout(t); m.error ? no(new Error(m.error.message)) : ok(m.result); }); ws.send(JSON.stringify({ id, method, params }));
});
const js = async (code, ms) => {
  const r = await cdp('Runtime.evaluate', { expression: `(async()=>{const W=ms=>new Promise(r=>setTimeout(r,ms)),E=app.eng;${code}})()`, awaitPromise: true, returnByValue: true }, ms);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text);
  return r.result.value;
};
const shot = async (name) => fs.writeFileSync(path.join(work, name + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
const files = () => (fs.existsSync(rec) ? fs.readdirSync(rec, { recursive: true }).map(String).filter((f) => f.endsWith('.mp4')) : []);

try {
  await check('opens', async () => {
    for (let k = 0; k < 60 && !ws; k++) {
      await wait(500); if (gone) break;
      const l = await fetch('http://127.0.0.1:19334/json').then((r) => r.json()).catch(() => []), p = l.find((x) => x.type === 'page');
      if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; }); ws.onmessage = (e) => { const m = JSON.parse(e.data); calls.get(m.id)?.(m); calls.delete(m.id); }; }
    }
    must(ws, 'the app did not open', { gone, log: log.slice(-600) });
    for (let k = 0; k < 40; k++) { if ((await cdp('Runtime.evaluate', { expression: '!!window.app' })).result.value) break; await wait(300); }
    return js('await W(1500);return {inputs:[...E.inputs.values()].map(i=>i.name),fps:E.stats.fps}');
  });
  if (!ws) throw new Error('not running');

  await check('encoders', () => js(`const o={};for(const [k,c] of Object.entries(app.CODECS))for(const [w,h] of [[3840,2160],[1920,1080],[1080,1920]])for(const [m,hw] of [['quantizer','prefer-hardware'],['variable','prefer-hardware'],['variable','no-preference']]){const s=await VideoEncoder.isConfigSupported({codec:c.str,width:w,height:h,framerate:30,latencyMode:'realtime',bitrateMode:m,hardwareAcceleration:hw,...(m==='variable'?{bitrate:8e6}:{})}).catch(()=>({}));(o[k+' '+w+'x'+h]||=[]).push(s.supported?m[0]+(hw[0]==='p'?'H':'S'):'-')}return Object.fromEntries(Object.entries(o).map(([k,v])=>[k,v.join(' ')]))`));

  // Waits, 25 seconds at most, until the app has drawn 25 pictures a second for 3 seconds: a slow computer is still busy just after the app opens.
  const record = (name, set, soft) => check(name, async () => {
    const had = new Set(files());
    const live = await js(`Object.assign(E.set,${JSON.stringify(set)});E.resize();E.fpsReset();if(!window.tone){window.tone=(await app.add('media',{file:${JSON.stringify(tone)},loop:true},'Tone')).id}E.take(tone);app.setTab('live');
      const v=[...document.querySelectorAll('#panel label.check')].find(l=>l.innerText.includes('vertical')).querySelector('input');if(!v.checked)v.click();const t0=performance.now();for(let ok=0;ok<6&&performance.now()-t0<25000;){await W(500);ok=E.stats.fps>=25?ok+1:0}const waited=Math.round(performance.now()-t0);await app.record();await W(1500);const a=E.stats.late;await W(5000);
      const o={waited,fps:E.stats.fps,late:E.stats.late-a,ms:+E.stats.ms.toFixed(1),feeds:Object.fromEntries([...E.feeds].map(([k,f])=>[k,[f.mode,f.hw?'hardware':'software','skipped '+f.skipped,(f.rate/1e6).toFixed(1)+' Mbps']])),sound:E.sound&&{lostMs:Math.round((E.sound.filled||0)/1000),dropped:E.sound.dropped||0,sentMs:Math.round((E.sound.sent||0)/1000)},toast:document.getElementById('toast').textContent};if([...app.sinks.values()].some(s=>!['stopped','error'].includes(s.state)))await app.record();await W(2500);return o`);
    const made = files().filter((f) => !had.has(f)), got = [];
    for (const f of made) got.push(await probe(path.join(rec, f)));
    must(got.length === 2 && got.every((g) => g.secs > 5 && !g.bad && g.streams.length === 2 && loud(g) && g.streams[0][3] / g.secs > (soft ? 27 : 10)), 'recording is not right', { live, got });
    return { live, got };
  }, soft);
  await record('record 1080p H.264 and vertical', { res: 1080, codec: 'h264' });
  await record('record 1080p HEVC and vertical', { res: 1080, codec: 'hevc' }, true);
  await record('record 4K HEVC and vertical', { res: 2160, codec: 'hevc' }, true);

  // Lost sound is replaced by silence to stay in step, so a recording can look complete and still have holes.
  await check('sound arrives whole', async () => {
    const r = await js(`Object.assign(E.set,{res:1080,codec:'h264'});E.resize();E.take(tone);const s=E.sound,a=s.filled||0,b=s.sent||0,d=s.dropped||0;await W(8000);return {lostMs:Math.round(((s.filled||0)-a)/1000),sentMs:Math.round(((s.sent||0)-b)/1000),dropped:(s.dropped||0)-d,context:E.ac?.state,rate:E.ac?.sampleRate}`);
    must(r.sentMs > 7000 && r.lostMs < 400 && r.dropped < 10, 'sound has holes', r); return r;
  });

  await check('data limit is followed', async () => {
    const r = await js(`Object.assign(E.set,{res:1080,codec:'h264',cap:8,quality:'best'});E.resize();E.take(tone);await E.startFeed('main');const f=E.feeds.get('main');await W(7000);const a=f.rate/1e6;E.set.cap=1.5;await W(9000);const b=f.rate/1e6,st=f.enc.state;E.stopFeed('main');E.set.cap=14;E.set.quality='balanced';return {mode:f.mode,before:+a.toFixed(2),after:+b.toFixed(2),st}`);
    must(r.st === 'configured' && r.after < 2.4 && r.after < r.before, 'the limit had no effect', r); return r;
  });

  await check('save clip', async () => {
    const r = await js('await W(1000);return app.saveClip(15)'), g = await probe(path.join(rec, 'Clips', r.file));
    must(g.secs > 3 && !g.bad && g.streams[0][1] === 1080 && loud(g), 'clip is not right', g); return g;
  });

  await check('stream to a server', async () => {
    const f = path.join(work, 'received.mkv'), rx = tool('ffmpeg', ['-y', '-v', 'error', '-listen', '1', '-i', 'rtmp://127.0.0.1:19925/live/k', '-c', 'copy', f], 30000); await wait(800);
    const r = await js(`app.setDests([{id:'d1',name:'Test',kind:'rtmp',feed:'compat',url:'rtmp://127.0.0.1:19925/live/k',on:true}]);await app.begin(app.dests()[0]);await W(5000);const s=app.sinks.get('d1').state;await app.goLive();await W(1200);const e=app.sinks.get('d1').state;app.setDests([]);return [s,e]`);
    await rx; const g = await probe(f); must(r[0] === 'live' && r[1] === 'stopped' && g.streams.length === 2 && loud(g), 'stream is not right', { r, g }); return { r, g };
  });

  await check('network stream input', async () => {
    const tx = spawn(path.join(bin, 'ffmpeg' + X), ['-v', 'error', '-re', '-stream_loop', '-1', '-i', tone, '-c', 'copy', '-f', 'mpegts', '-listen', '1', 'http://127.0.0.1:19926/s'], { windowsHide: true, stdio: 'ignore' });
    try {
      await wait(800);
      const r = await js(`const i=await app.add('net',{url:'http://127.0.0.1:19926/s',listen:false},'Net');for(let k=0;k<40&&!(i.el?.videoWidth);k++)await W(300);await W(1500);const o={size:[i.el?.videoWidth,i.el?.videoHeight],lvl:Math.round(i.node?.lvl??-99),status:i.status};await app.remove(i);return o`);
      must(r.size[0] === 1920 && r.lvl > -50, 'no picture or sound', r); return r;
    } finally { tx.kill(); }
  });

  if (face) await check('follow a face', async () => {
    const r = await js(`const i=await app.add('media',{file:${JSON.stringify(face)},loop:true},'Face');E.set.follow=true;E.take(i.id);await W(6000);const f=E.follower,v=f.view(i),o={error:f.error||'',faces:(v?.people||[]).map(p=>[+p.x.toFixed(2),+p.y.toFixed(2),+p.w.toFixed(2)]),frame:i.cam};E.take(tone);await W(300);await app.remove(i);return o`);
    must(!r.error && r.faces.length, 'no face found', r); return r;
  });

  await check('audio mixer', async () => {
    const r = await js(`const i=await app.add('media',{file:${JSON.stringify(tone)},loop:true},'Voice');i.audio.mute=false;await i.mediaEl.play();E.mix();await W(1000);const a=E.level(i.node.an);document.querySelector('#mixbtn').click();app.mixer.open(i.id);await W(200);const s=document.querySelector('.mxTop select');s.value='radio';s.onchange();await W(3000);const o={before:Math.round(a),after:Math.round(E.level(i.node.an)),squeezed:+i.node.fx.red[1].toFixed(1),loud:Math.round(E.loud),gain:i.node.fx.red.length};app.mixer.close();await app.remove(i);return o`);
    must(r.squeezed > 0.5 && r.after > -30 && r.after < -8 && r.loud > -40, 'the mixer is not right', r); return r;
  });
  await check('close a mix', async () => {
    const r = await js(`const n=()=>E.mixes.length,X=()=>document.querySelectorAll('.mixX');const a=n();app.addMix();await W(300);const o={before:a,added:n(),x:X().length};X()[0].click();await W(300);o.closed=n();document.querySelector('#toast button').click();await W(300);o.undone=n();X()[0].click();await W(300);o.end=n();o.main=E.cur===E.main;return o`);
    must(r.before === 1 && r.added === 2 && r.x === 1 && r.closed === 1 && r.undone === 2 && r.end === 1 && r.main, 'mixes do not close', r); return r;
  });
  if (process.env.SMOKE_NDI) await check('NDI pictures', async () => {
    const r = await js(`const A=s=>[...document.querySelectorAll(s)];document.querySelector('#add').click();await W(200);A('#dlg .pick button').find(b=>b.innerText.includes('NDI')).click();for(let k=0;k<50&&!(A('.ndiPic em')[0]?.textContent==='');k++)await W(300);const c=document.querySelector('.ndiPic canvas'),o={names:A('.ndiArea .pick b').map(b=>b.innerText),note:A('.ndiPic em')[0]?.textContent,px:c?[...c.getContext('2d').getImageData(240,135,1,1).data].slice(0,3):null};document.querySelector('#dlg').close();await W(1200);return o`);
    must(r.names.length && r.note === '', 'no picture of the source', r); return r;
  });
  if (process.env.SMOKE_NDI) await check('NDI input', async () => {
    const r = await js(`let l=[];for(let k=0;k<20&&!l.length;k++){l=await studio.call('ndiSources');await W(300)}const i=await app.add('ndi',{source:l[0],low:false},'NDI');await W(3000);const c=new OffscreenCanvas(2,2).getContext('2d');if(i.el)c.drawImage(i.el,0,0,2,2);const o={list:l,size:[i.el?.displayWidth,i.el?.displayHeight],px:[...c.getImageData(0,0,1,1).data].slice(0,3),lvl:Math.round(i.node?.lvl??-99),status:i.status,gaps:i.gaps};await app.remove(i);return o`);
    must(r.size[0] === 1280 && r.px[0] > 200 && r.px[1] < 60 && r.lvl > -30, 'NDI is not right', r); return r;
  });

  await check('mixes and web page input', async () => {
    const r = await js(`app.addMix();const m=E.mixes[1];m.take([...E.inputs.values()].find(i=>i.type==='test').id);const i=await app.add('web',{url:'http://127.0.0.1:19334/json/version',w:1280,h:720},'Web');await W(2500);const o={mix:[E.main.pgm===tone,m.pgm!==tone],web:[i.el?.width,i.el?.height,i.status||''],screens:(await studio.call('displays')).length};await app.remove(i);app.removeMix(m);return o`);
    must(r.mix[0] && r.mix[1] && r.web[0] >= 1280 && r.screens > 0, 'not right', r); return r;
  });

  await check('clock background', async () => {
    const r = await js(`const {setBack,drawInput}=await import('./inputs.js'),i=await app.add('timer',{file:${JSON.stringify(tone)},bg:false,dark:0},'Clock'),px=()=>{const c=new OffscreenCanvas(192,108).getContext('2d');drawInput(c,i,192,108,x=>E.get(x),performance.now());return [...c.getImageData(100,100,1,1).data]};await W(1500);const v=i.back?.el,o={size:[v?.videoWidth,v?.videoHeight],playing:!!v&&!v.paused&&v.currentTime>0,status:i.status,see:px()};i.p.dark=100;o.full=px();await setBack(i,'');o.gone=!i.back;await app.remove(i);return o`);
    must(r.size[0] === 1920 && r.playing && !r.status && r.gone && r.see[3] === 255 && r.see.join() !== r.full.join() && r.full.join() === '0,0,0,255', 'background is not showing', r); return r;
  });
  await check('PDF slides', async () => {
    const f = path.join(media, 'talk é.pdf'), locked = path.join(media, 'locked.pdf'), pg = (rot, w = 960, h = 540) => ({ w, h, rot, rgb: [1, 0, 0], text: 'Page' });
    fs.writeFileSync(f, makePdf([pg(0), pg(90), pg(180), pg(270), pg(0, 595, 842)])); fs.writeFileSync(locked, makePdf([pg(0)], 'secret'));
    // Every page has a white patch in its stored top left corner, so the turning can be checked.
    const r = await js(`const {goSlide}=await import('./inputs.js'),i=await app.add('slides',{file:${JSON.stringify(f)}},'Talk'),o={status:i.status,pages:i.pages,at:[]};for(let n=1;n<=(i.pages||0);n++){await goSlide(i,n);const c=new OffscreenCanvas(40,40).getContext('2d');c.drawImage(i.el,0,0,40,40);o.at.push([i.el.width,i.el.height,[[2,2],[37,2],[37,37],[2,37]].map(([x,y])=>c.getImageData(x,y,1,1).data[1]>200?1:0).join('')])}i.look.zoom=200;const t=performance.now();while(i.el&&i.el.width<2000&&performance.now()-t<15000)await W(100);o.zoomed=[i.el?.width,i.el?.height];await app.remove(i);const k=await app.add('slides',{file:${JSON.stringify(locked)}},'Locked');o.locked=k.status;await app.remove(k);return o`);
    must(!r.status && JSON.stringify(r.at) === JSON.stringify([[3840, 2160, '1000'], [1215, 2160, '0100'], [3840, 2160, '0010'], [1215, 2160, '0001'], [1526, 2160, '1000']]) && r.zoomed[0] > 3000 && /password/.test(r.locked), 'slides are not right', r); return r;
  });
  if (process.platform === 'win32') await check('Live Studio Camera', async () => {
    // Read the way other programs read it. One plain red input, so the colour can be checked too.
    const on = await js(`const i=await app.add('color',{c1:'#ff0000',c2:'#ff0000'},'Red');app.vcam.setSource(i.id);await app.vcam.show();await W(1500);const n=app.vcam.sent;await W(2000);window.redOne=i;return {on:app.vcam.on,perSec:(app.vcam.sent-n)/2}`);
    const out = path.join(work, 'cam.rgb');
    await tool('ffmpeg', ['-y', '-v', 'error', '-f', 'dshow', '-video_size', '640x360', '-i', 'video=Live Studio Camera', '-frames:v', '30', '-pix_fmt', 'rgb24', '-f', 'rawvideo', out], 20000);
    const b = fs.readFileSync(out), at = b.length - 640 * 180 * 3 - 960, px = [...b.subarray(at, at + 3)];
    await js(`await app.vcam.forget();app.vcam.setSource('main');await app.remove(redOne)`);
    const r = { ...on, frames: b.length / (640 * 360 * 3), px };
    must(r.on && r.perSec > 15 && r.frames === 30 && px[0] > 200 && px[1] < 45 && px[2] < 45, 'the camera is not right', r); return r;
  });
  await check('camera window', async () => {
    const r = await js(`const B=(t)=>[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(t));B('Add input').click();await W(200);B('Camera').click();await W(2500);const s=document.getElementById('cam-pick'),o={list:[...s.options].map(x=>x.text),off:s.disabled};document.getElementById('dlg').close();return o`);
    must(r.list.length && !r.list[0].startsWith('Looking') && r.off === (r.list[0] === 'No camera found'), 'camera list is not right', r); return r;
  });

  await check('sign language character', async () => {
    const r = await js(`const i=await app.add('signer',{hear:''},'Signer');const s=()=>i.signer;for(let k=0;k<60&&(!s()||i.status);k++)await new Promise(r=>setTimeout(r,250));
      const M=await import('./inputs.js'),c=new OffscreenCanvas(1280,720).getContext('2d',{willReadFrequently:true}),seen=new Set(),words=[];const draw=(t)=>{M.drawInput(c,i,1280,720,app.eng.get,t);const d=c.getImageData(640,180,600,520).data;let h=0;for(let k=0;k<d.length;k+=404)h=(h*31+d[k])|0;seen.add(h);const w=s().word;if(w&&words[words.length-1]!==w)words.push(w)};
      s().clear();'please thank you jesus zoe holy kingdom'.split(' ').forEach(w=>s().hear(w));for(let k=0;k<160;k++){draw(app.eng.now());await new Promise(r=>setTimeout(r,60))}
      const out={status:i.status||'',pictures:seen.size,words:words.join(' ')};await app.remove(i);return out`, 60000);
    must(r.status === '' || /speech files/.test(r.status), 'not listening', r); must(r.pictures > 30, 'the character does not move', r); must(/PLEASE THANK-YOU YOU JESUS Z-O-E HOLY KING AREA/.test(r.words), 'wrong signs', r); return r;
  });
  if (process.env.SMOKE_SAY) await check('downloads the speech files, then signs what it hears', async () => {
    await js(`window.sg=await app.add('signer',{hear:''},'Interpreter');app.select(sg.id);await W(600)`); await shot('speech');
    await js(`[...document.querySelectorAll('.speechGet button')].find(b=>/^Download/.test(b.innerText)).click()`);
    const seen = new Set(), t = Date.now(); let st; while (Date.now() - t < 9e5) { await wait(1000); st = await js(`return studio.call('speechState')`); seen.add(st.state); if (st.state === 'have' || st.error) break; }
    must(st.state === 'have', 'no speech files', st); const secs = Math.round((Date.now() - t) / 1000);
    const r = await js(`for(let k=0;k<120&&sg.status;k++)await W(500);const ready=sg.status,left=document.querySelector('.speechGet').innerText;window.say=await app.add('media',{file:${JSON.stringify(process.env.SMOKE_SAY)},loop:false},'Speech');E.take(say.id);say.audio.mute=false;E.mix();sg.p.hear=say.id;say.mediaEl.pause();say.mediaEl.currentTime=0;await W(9000);sg.signer.clear();await say.mediaEl.play();const w=[];for(let k=0;k<300;k++){await W(50);const x=sg.signer.word;if(x&&w[w.length-1]!==x)w.push(x)}const o={ready,left,heard:sg.heard?.text,words:w.join(' '),status:sg.status,count:sg.signer.count,fps:E.stats.fps};await app.remove(sg);await app.remove(say);return o`, 100000);
    must(!r.ready && !r.left && /GOOD/.test(r.words) && r.words.split(' ').length > 3, 'did not sign what was said', r); return { secs, states: [...seen], ...r };
  });
  if (process.env.SMOKE_SAY) await check('the listener alone: speed and words', async () => {
    const pcm = (await tool('ffmpeg', ['-v', 'error', '-i', process.env.SMOKE_SAY, '-af', 'adelay=500:all=1,apad=pad_dur=3', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'])).out, secs = pcm.length / 64000;
    const p = spawn(path.join(bin, 'hear', 'hear' + X), [path.join(work, 'data', 'speech')], { windowsHide: true }); let out = '', t0 = 0; p.stdin.on('error', () => {});
    const took = await new Promise((ok, no) => { const stop = setTimeout(() => { p.kill(); no(new Error('no answer: ' + out.slice(-300))); }, 120000); p.stdout.on('data', (d) => { out += d; if (!t0 && /^ready$/m.test(out)) { t0 = Date.now(); p.stdin.end(pcm); } }); p.on('error', no); p.on('close', () => { clearTimeout(stop); ok((Date.now() - t0) / 1000); }); });
    const r = { secs: +secs.toFixed(1), took: +took.toFixed(1), partOfRealTime: +(took / secs).toFixed(2), text: out.split('\n').filter((l) => l.startsWith('f ')).map((l) => l.slice(2)).join(' ') };
    must(t0 && r.partOfRealTime < 0.8 && /good morning/i.test(r.text), 'too slow, or words are missing', { ...r, out: out.slice(-200) }); return r;
  });
  await check('wording', async () => {
    const r = await js(`const o={};for(const t of ['live','input','out','data','more']){app.setTab(t);await W(150);const x=document.body.innerText.match(/[^.\\n]*\\b(Windows|macOS|this PC|this Mac)\\b[^.\\n]*/g)||[];o[t]=x.length;(o.all||=new Set()),x.forEach(s=>o.all.add(s.trim()))}o.all=[...o.all];app.setTab('live');return o`);
    must(!r.all.some((s) => (MAC ? /Windows|this PC/ : /macOS|this Mac/).test(s)), 'wrong system named', r.all); return r.all;
  });
  await check('screens list', () => js(`return (await studio.call('sources')).length`), true);
  await check('picture of the app', async () => { await cdp('Emulation.setDeviceMetricsOverride', { width: 1470, height: 890, deviceScaleFactor: 1, mobile: false }); await wait(600); await shot('app'); await js(`app.setTab('out')`); await wait(300); await shot('outputs'); return 'saved'; }, true);
  await check('save a stream key', async () => { const r = await js(`await studio.call('setKey',{id:'zz',key:'test-value'});const a=await studio.call('keyInfo');await studio.call('setKey',{id:'zz',key:''});return a`, 15000); must(r.zz, 'not saved', r); const raw = fs.readFileSync(path.join(work, 'data', 'keys.bin')); must(!raw.includes('test-value'), 'stored in the open', 1); return 'saved, encrypted'; }, true);
  if (MAC) await check('quit finishes tidily', async () => { app.kill('SIGTERM'); for (let k = 0; k < 40 && !gone; k++) await wait(250); must(gone && gone[0] === 0, 'did not close', gone); return gone; });
} catch (e) { failed.push('stopped early: ' + e.message); }
if (!gone) app.kill('SIGKILL');
fs.writeFileSync(path.join(work, 'report.json'), JSON.stringify({ failed, report, log: log.slice(-3000) }, null, 1));
console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL REQUIRED CHECKS PASSED');
process.exit(failed.length ? 1 : 0);
