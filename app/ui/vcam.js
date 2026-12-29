// Live Studio Camera: the output as a camera that Google Meet, Zoom, Facebook and others can choose.
import { drawInput } from './inputs.js';

const { studio } = window;
const W = 1920, H = 1080;
export const VCAM = 'Live Studio Camera';

const VERT = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
// Packs the picture as NV12, the format cameras use, so only a third of the data has to leave the graphics chip.
const FRAG = `#version 300 es
precision highp float;uniform sampler2D t;out vec4 o;
const vec2 S=vec2(${W}.,${H}.);
float Y(float x,float y){return dot(texture(t,vec2(x+.5,y+.5)/S).rgb,vec3(.2568,.5041,.0979))+.0627;}
vec2 C(float x,float y){vec3 c=texture(t,vec2(x+.5,y+.5)/(S*.5)).rgb;return vec2(dot(c,vec3(-.1482,-.2910,.4392)),dot(c,vec3(.4392,-.3678,-.0714)))+.502;}
void main(){vec2 p=floor(gl_FragCoord.xy);
if(p.y<S.y){float x=p.x*4.;o=vec4(Y(x,p.y),Y(x+1.,p.y),Y(x+2.,p.y),Y(x+3.,p.y));}
else{float x=p.x*2.,y=p.y-S.y;o=vec4(C(x,y),C(x+1.,y));}}`;

/** Turns pictures into NV12 without making the show wait for the graphics chip. */
class Packer {
  constructor() {
    const gl = (this.gl = new OffscreenCanvas(1, 1).getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' }));
    if (!gl) throw new Error('The camera needs graphics acceleration, which is off on this PC.');
    const p = gl.createProgram();
    for (const [k, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('The camera could not start on this graphics chip.');
    gl.useProgram(p);
    this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, W / 4, H * 1.5);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer()); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
    gl.viewport(0, 0, W / 4, H * 1.5);
    this.free = [0, 1, 2].map(() => { const b = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.bufferData(gl.PIXEL_PACK_BUFFER, W * H * 1.5, gl.STREAM_READ); return b; });
    this.wait = []; this.out = new Uint8Array(W * H * 1.5);
  }
  push(src) {
    const { gl } = this, b = this.free.pop();
    if (!b) return false;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.readPixels(0, 0, W / 4, H * 1.5, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    this.wait.push([b, gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)]); gl.flush();
    return true;
  }
  /** The oldest finished picture, or null. */
  pull() {
    const { gl } = this, n = this.wait[0];
    if (!n || gl.getSyncParameter(n[1], gl.SYNC_STATUS) !== gl.SIGNALED) return null;
    this.wait.shift(); gl.deleteSync(n[1]);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, n[0]); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.out); this.free.push(n[0]);
    return this.out;
  }
  close() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

export class Vcam {
  /** changed(message) runs whenever it goes on or off. */
  constructor(eng, changed) {
    Object.assign(this, { eng, changed, on: false, busy: false, src: 'main', sent: 0, skipped: 0 });
    studio.on('cam-stopped', () => { if (this.on) { this.drop(); changed('The camera stopped. Turn it on again under Outputs.'); } });
  }
  save() { return { on: this.on, src: this.src }; }
  async start(saved) { this.src = saved?.src || 'main'; if (saved?.on) await this.show(); }
  get source() { return this.eng.mixes.some((m) => m.id === this.src) || this.eng.get(this.src) ? this.src : 'main'; }
  get used() { return this.on ? [this.source] : []; }
  setSource(s) { this.src = s; if (this.on) this.started(); this.changed(); }
  started() { if (this.eng.get(this.source)) this.eng.onAir(this.source); }
  async show() {
    if (this.on || this.busy) return;
    this.busy = true;
    try { this.pack = new Packer(); await studio.call('camStart'); this.on = true; this.started(); } catch (e) { this.drop(); throw e; } finally { this.busy = false; }
    this.changed();
  }
  drop() { this.on = false; this.pack?.close(); this.pack = null; }
  async hide() { this.drop(); await studio.call('camStop'); this.changed(); }
  /** Takes the camera off this PC altogether. */
  async forget() { this.drop(); await studio.call('camRemove'); this.changed(); }
  paint(idx, fps, now) {
    if (!this.on) return;
    for (let d; (d = this.pack.pull());) { studio.cam(W, H, d); this.sent++; }
    if (fps > 30 && idx % Math.round(fps / 30)) return;
    const s = this.source, m = this.eng.mixes.find((x) => x.id === s);
    let from = m?.canvas;
    if (!m) {
      this.c ||= new OffscreenCanvas(W, H).getContext('2d', { alpha: false });
      this.c.fillStyle = '#000'; this.c.fillRect(0, 0, W, H); drawInput(this.c, this.eng.get(s), W, H, this.eng.get, now); from = this.c.canvas;
    }
    if (!this.pack.push(from)) this.skipped++;
  }
}
