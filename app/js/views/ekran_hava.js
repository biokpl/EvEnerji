// Havayı ekranda hissettirir: yağmurda telefonun camına damla düşer, büyüyünce süzülür; karda taneler kartların üstüne birikir.
// Dokunmaları engellemez, yazıların üstünde saydamdır. Yağış yokken hiçbir şey çizmez.
import { motionOK } from '../ui.js';
import { havaSahne } from './canli.js';

const YS = '#version 300 es\nprecision highp float;uniform vec2 W;uniform vec4 D[120];uniform vec4 E[120];out vec2 q;out vec4 b;out vec2 m;void main(){vec4 d=D[gl_InstanceID];b=E[gl_InstanceID];q=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*1.5;vec2 p=d.xy+q*vec2(d.z,d.z*d.w);m=d.xy/W;gl_Position=vec4(p.x/W.x*2.-1.,1.-p.y/W.y*2.,0.,1.);}';
const FS = `#version 300 es
precision highp float;uniform sampler2D R;uniform float ACK;in vec2 q;in vec4 b;in vec2 m;out vec4 o;
void main(){float an=atan(q.y,q.x),l=length(q)*(1.+.07*sin(an*2.+b.x*20.)+.05*sin(an*3.+b.x*47.));
  float ust=clamp(-q.y,0.,1.);l*=1.+b.z*ust*.35*abs(q.x);                       // süzülürken üstü incelir
  float ic=smoothstep(1.,.90,l);vec2 n=q*pow(clamp(l,0.,1.),2.2);
  vec3 c=textureLod(R,clamp(vec2(.5+(m.x-.5)*.5,.55+(m.y-.5)*.3)-n*vec2(.30,.24),0.,1.),2.5).rgb;     // damla içinde çevre ters görünür
  c=mix(c,vec3(.80,.86,.92),.18+.44*ACK);c*=mix(.55,1.45,smoothstep(-1.,1.,q.y));                          // ışık altta toplanır
  float ken=smoothstep(.55,1.,l);c*=1.-mix(.50,.22,ACK)*ken*smoothstep(.5,-.9,q.y);
  float pr=exp(-dot(q-vec2(-.34,-.44),q-vec2(-.34,-.44))*26.);c+=pr*.95;c+=exp(-pow((l-.80)*9.,2.))*smoothstep(.2,1.,q.y)*.30;
  float a=ic*(mix(.34,mix(.66,.46,ACK),smoothstep(.25,1.,l))+pr*.6);float g=smoothstep(1.45,.85,length(q-vec2(.05,.20)))*(1.-ic)*.26;  // cama düşen ince gölge
  a=min(a,.95)*b.y;o=vec4(min(c,1.)*a,a+g*b.y);}`;
const RAF = '.card,.nav,[data-hizli],.kl-kart';                                              // üstünde kar biriken kutular
const ras = (a, b) => a + Math.random() * (b - a);

export class EkranHava {
  constructor(resim) {
    Object.assign(this, { resim, yag: 0, ky: 0, kr: 0, dam: [], tane: [], tepe: new Map(), T: 0 });
    for (const k of ['cam', 'kar']) { const c = this[k] = document.createElement('canvas'); c.className = `ekran-${k}`; c.setAttribute('aria-hidden', 'true'); c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:60'; }
    this.cam.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.hazir = false; });
    this.cam.addEventListener('webglcontextrestored', () => this.baslat().catch(() => {}));
    addEventListener('scroll', () => { this.kaydi = performance.now(); }, { passive: true, capture: true });
    addEventListener('pointermove', (e) => this.sil(e.clientX, e.clientY), { passive: true });
    addEventListener('pointerdown', (e) => this.sil(e.clientX, e.clientY), { passive: true });
  }
  hava(h) { this.h = h; this.don(); }
  async baslat() {
    const gl = this.gl = this.cam.getContext('webgl2', { premultipliedAlpha: true, antialias: false }); if (!gl) return;
    const im = new Image(); im.src = this.resim(); await im.decode();
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); return o; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, YS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    gl.useProgram(p); this.u = (k) => gl.getUniformLocation(p, k);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); this.hazir = true;
  }
  boy(c) { const k = Math.min(2, devicePixelRatio || 1), w = Math.round(innerWidth * k), h = Math.round(innerHeight * k); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } return k; }
  // ---- yağmur: camdaki damlalar
  damla(r, y) { return { x: ras(0, innerWidth), y: y ?? ras(0, innerHeight), r, v: 0, s: Math.random(), a: 0, iz: 0, omur: ras(14, 34), dur: 0 }; }
  yagmur(d) {
    const D = this.dam, H = innerHeight, say = this.yag > .02 ? 30 + 60 * this.yag : 0;
    if (!say && !havaSahne(this.h).yag) { this.yag = 0; this.dam = []; return; }
    if (!D.length) for (let i = 0; i < say * .8; i++) { const x = this.damla(ras(1.2, 3.4)); x.a = 1; x.omur = ras(4, 30); D.push(x); }
    if (D.length < say && Math.random() < d * (5 + 9 * this.yag)) D.push(this.damla(Math.random() < .16 ? ras(4.4, 6.2) : ras(1.3, 3.6)));
    for (const x of D) {
      x.a = Math.min(1, x.a + d * 14); x.omur -= d;
      if (x.r > 4.6) {                                                                 // ağırlaşan damla tutuna tutuna iner
        if ((x.dur -= d) < 0) { x.hiz = Math.random() < .35 ? 0 : ras(40, 190) * (x.r / 5.5); x.dur = ras(.12, .6); x.yan = ras(-7, 7); }
        x.v += (x.hiz - x.v) * Math.min(1, d * 7); const dy = x.v * d; x.y += dy; x.x += (x.yan || 0) * dy / 60; x.iz += dy;
        if (x.iz > 9 && D.length < 118) { x.iz = -ras(0, 7); const z = this.damla(ras(.8, 1.7), x.y - x.r * 1.5); z.x = x.x + ras(-.9, .9); z.a = 1; z.omur = ras(3, 9); D.push(z); x.r *= .988; }
        for (const z of D) if (z !== x && z.r < x.r && z.omur > 0 && z.y > x.y - 2 && Math.hypot(z.x - x.x, z.y - x.y) < x.r + z.r * .8) { x.r = Math.min(8, Math.cbrt(x.r ** 3 + z.r ** 3 * .8)); z.omur = 0; }
        x.omur = Math.max(x.omur, 1);
      }
      if (x.omur < .6) x.a = Math.max(0, x.omur / .6);
    }
    this.dam = D.filter((x) => x.omur > 0 && x.y < H + 14);
  }
  camCiz() {
    const gl = this.gl, k = this.boy(this.cam), D = this.dam.slice(0, 120); gl.viewport(0, 0, this.cam.width, this.cam.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); if (!D.length) return;
    gl.uniform2f(this.u('W'), innerWidth, innerHeight); gl.uniform1f(this.u('ACK'), document.documentElement.dataset.theme === 'light' ? 1 : 0);
    gl.uniform4fv(this.u('D'), new Float32Array(D.flatMap((x) => [x.x, x.y, x.r, 1.08 + Math.min(.55, x.v / 260)]))); gl.uniform4fv(this.u('E'), new Float32Array(D.flatMap((x) => [x.s, x.a * Math.min(1, this.yag * 4), Math.min(1, x.v / 90), 0])));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, D.length);
  }
  // ---- kar: öndeki taneler ve kartların üstünde biriken kar
  // üstünü başka bir pencere, başlık ya da menü örten kutuya kar çizilmez
  raflar() { return [...document.querySelectorAll(RAF)].map((e) => [e, e.getBoundingClientRect()]).filter(([e, r]) => r.width > 90 && r.top > 40 && r.top < innerHeight - 6 && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 7))); }
  ad(e) { return `${location.hash}${e.className.split(' ')[0]}${[...document.querySelectorAll(RAF)].indexOf(e)}`; }   // sayfa yenilense de aynı kart aynı karı tutar
  tepeler(e, r) {
    const ad = this.ad(e); let t = this.tepe.get(ad); const n = Math.ceil(r.width / 2) + 1;
    if (!t || t.h.length !== n) { const g = [5, 13, 31, 67].map((a) => [a, Array.from({ length: Math.ceil(n * 2 / a) + 3 }, Math.random)]), gur = (x) => g.reduce((s, [a, q], i) => { const u = x / a, j = u | 0, f = u - j, y = f * f * (3 - 2 * f); return s + (q[j] * (1 - y) + q[j + 1] * y) * [.10, .22, .32, .36][i]; }, 0);
      t = { h: new Float32Array(n).fill(0), m: Float32Array.from({ length: n }, (_, i) => gur(i * 2)), R: parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0 }; this.tepe.set(ad, t); for (let i = 0; i < n; i++) t.h[i] = this.hedef(t, i, n); }
    return t;
  }
  hedef(t, i, n) { const u = Math.min(1, Math.min(i, n - 1 - i) * 2 / 16); return (2 + 11 * t.m[i] ** 1.25) * Math.sqrt(u) * Math.min(1, this.kr * 1.25); }
  sil(px, py) { for (const [e, r] of this.ky + this.kr > .02 ? this.raflar() : []) { if (Math.abs(py - r.top) > 26) continue; const t = this.tepe.get(this.ad(e)); if (!t) continue; for (let i = 0; i < t.h.length; i++) { const x = r.left + i * 2, u = Math.abs(x - px); if (u < 20 && t.h[i] > 1) { const a = t.h[i] * (1 - u / 24) * .8; t.h[i] -= a; if (Math.random() < .5) this.tane.push({ x, y: r.top - 2, r: ras(.8, 2.4), v: ras(20, 90), w: ras(-26, 26), s: Math.random() * 9, z: 1, dus: 1 }); } } } }
  karCiz(d) {
    const k = this.boy(this.kar), c = this.kar.getContext('2d'), W = innerWidth, H = innerHeight, ack = document.documentElement.dataset.theme === 'light'; c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, W, H);
    this.pul ||= [0, 1].map((y) => { const s = document.createElement('canvas'); s.width = s.height = 64; const g = s.getContext('2d'), q = g.createRadialGradient(32, 32, 0, 32, 32, 31); q.addColorStop(0, '#fff'); q.addColorStop(y ? .35 : .62, y ? 'rgba(255,255,255,.62)' : 'rgba(255,255,255,.92)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); return s; });
    const say = 46 * this.ky; while (this.tane.filter((x) => !x.dus).length < say) { const z = Math.random() ** 2.2; this.tane.push({ x: ras(-30, W + 60), y: this.belli ? -14 : ras(0, H), r: 1 + z * 5.5, v: 46 + z * 95, w: ras(-10, 4), s: Math.random() * 9, z }); }
    const raf = this.raflar();
    for (const [e, r] of raf) {
      const t = this.tepeler(e, r), h = t.h, n = h.length, R = Math.min(t.R, 26), taban = (x) => { const u = Math.min(x, r.width - x); return r.top + (u < R ? R - Math.sqrt(Math.max(0, R * R - (R - u) ** 2)) : 0); };
      for (let i = 0; i < n; i++) { const q = this.hedef(t, i, n); h[i] += (q - h[i]) * Math.min(1, d * (q < h[i] ? .25 : .045)); }
      let en = 0; for (const x of h) en = Math.max(en, x); if (en < .5) continue;
      const yol = (ek) => { c.beginPath(); for (let i = 0; i < n; i++) c.lineTo(r.left + i * 2, taban(i * 2) - h[i] - ek); for (let i = n - 1; i >= 0; i--) c.lineTo(r.left + i * 2, taban(i * 2) + Math.min(3.4, h[i] * .30) * (.35 + .9 * t.m[(i * 7) % n])); c.closePath(); };
      c.save(); c.shadowColor = ack ? 'rgba(70,90,120,.42)' : 'rgba(0,0,0,.6)'; c.shadowBlur = 5 * k; c.shadowOffsetY = 2.5 * k; yol(0);
      const g = c.createLinearGradient(0, r.top - en, 0, r.top + 4); g.addColorStop(0, ack ? '#ffffff' : '#e9eef5'); g.addColorStop(.55, ack ? '#eef3f9' : '#c3cedc'); g.addColorStop(1, ack ? '#bccada' : '#7f8fa4'); c.fillStyle = g; c.fill(); c.restore();
      c.save(); yol(0); c.clip(); c.lineWidth = 1.5; c.strokeStyle = ack ? 'rgba(255,255,255,.95)' : 'rgba(255,255,255,.55)'; c.beginPath(); for (let i = 0; i < n; i++) c.lineTo(r.left + i * 2, taban(i * 2) - h[i] + .5); c.stroke();
      for (let i = 0; i < n; i += 1) { const a = (t.m[(i * 13) % n] - .5); c.fillStyle = a > 0 ? `rgba(255,255,255,${a * .5})` : `rgba(90,115,150,${-a * .45})`; c.fillRect(r.left + i * 2 + a * 3, taban(i * 2) - h[i] * ((i * 37 % 100) / 100) + 1, 1.6, 1.2); } c.restore();
    }
    const ruz = 16 * (this.rz || 1);
    for (const x of this.tane) {
      if (x.dus) x.v += 260 * d; x.y += x.v * d; x.x += (x.w - (x.dus ? 0 : ruz) + Math.sin(this.T * (1 + x.s * .2) + x.s * 5) * 9 * (.4 + x.z)) * d; const buyuk = x.r > 3.4 && !x.dus;
      c.globalAlpha = (buyuk ? .42 : .88) * Math.min(1, this.ky * 5 + (x.dus ? 1 : 0)) * (ack && !buyuk ? .95 : .9); if (ack) { c.shadowColor = 'rgba(60,80,110,.55)'; c.shadowBlur = 2.5 * k; } const s = x.r * 2 * (buyuk ? 1.35 : 1.15); c.drawImage(this.pul[+buyuk], x.x - s / 2, x.y - s / 2, s, s); c.shadowBlur = 0;
      if (!buyuk && !x.dus && x.y > 90) for (const [e, r] of raf) if (x.x > r.left + 8 && x.x < r.right - 8 && Math.abs(x.y - r.top) < 3 && x.z < .5) { const h = this.tepe.get(this.ad(e))?.h, i = (x.x - r.left) / 2 | 0; if (h) for (let j = -3; j <= 3; j++) if (h[i + j] != null) h[i + j] += .28 * (1 - Math.abs(j) / 4) * x.r / 2; x.y = H + 99; }
    }
    c.globalAlpha = 1; this.tane = this.tane.filter((x) => x.y < H + 16);
  }
  adim(d) {
    const w = havaSahne(this.h), g = this.belli; this.T += d; this.rz = w.rz;
    for (const k of ['yag', 'ky', 'kr']) this[k] = g ? this[k] + (w[k] - this[k]) * Math.min(1, d * .7) : w[k];
    if (this.ky < .005 && !w.ky) this.ky = 0;
    if (w.yag && !this.hazir && !this.ac && !this.gl) { this.ac = true; this.baslat().catch(() => {}); }   // önce kar, sonra yağmur başlarsa
    const y = this.hazir && (this.yag > .01 || this.dam.length), s = this.ky > .01 || this.kr > .01 || this.tane.length;
    if (y) { this.yagmur(d); this.camCiz(); } if (s) this.karCiz(d); this.belli = true;
    for (const [c, v] of [[this.cam, y], [this.kar, s]]) if (!!v !== c.isConnected) v ? document.body.append(c) : c.remove();
    return y || s || w.yag || w.ky || w.kr;
  }
  async don() {
    const w = havaSahne(this.h); if (this.doner || !motionOK() || !(w.yag || w.ky || w.kr)) return; this.doner = true; if (!this.hazir && w.yag) await this.baslat().catch(() => {});
    const w0 = () => havaSahne(this.h); let z = performance.now(); const f = (t) => { const g = t - z, kay = t - (this.kaydi || 0) < 400, sakin = !this.ky && !w0().yag && Math.abs(this.kr - w0().kr) < .01 && this.kr > .01 && !this.dam.length && !this.tane.length;   // yağış bitti, yalnız duran kar: seyrek çiz, pil gitmesin
      if (g < (kay ? 0 : sakin ? 400 : 30)) { requestAnimationFrame(f); return; } z = t; if (this.adim(Math.min(.1, g / 1000))) requestAnimationFrame(f); else this.doner = false; }; requestAnimationFrame(f);
  }
}
