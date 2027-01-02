// Canlı fotoğraf sahneleri (WebGL2): Pano'da ev, Togg'da cam rakam. Klima ekranındaki yöntem: fotoğraf ekran kartında ışıklandırılır.
// Katmanlar ve kaynak: EvEnerji_gorsel/yeni_sahne_kaynak. WebGL2 yoksa ya da dosya inmezse eski durağan sahne görünür kalır.
import { motionOK } from '../ui.js';

const VS = '#version 300 es\nin vec2 a;out vec2 v;void main(){v=vec2(a.x*.5+.5,.5-a.y*.5);gl_Position=vec4(a,0,1);}';
const GUR = `float h2(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){return ns(p)*.5+ns(p*2.1+7.)*.27+ns(p*4.3+3.)*.15+ns(p*8.7+1.)*.08;}
vec3 L(vec3 c){return pow(c,vec3(2.2));}`;
const YUMUSAK = (a, b, d, h) => a + (b - a) * (1 - Math.exp(-d * h));
const aralik = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const resimAl = async (src) => { const im = new Image(); im.src = src; await im.decode(); return im; };

// Bir tuval = bir sahne. Sayfa yeniden çizilince aynı tuval yeni yerine taşınır; animasyon baştan başlamaz.
class Sahne {
  constructor(sinif, FS, dosya) {
    Object.assign(this, { FS, dosya, T: 5 + Math.random() * 20, kal: Math.min(2, devicePixelRatio || 1), yav: 0, z: 0, gorunur: true });
    const cv = this.cv = document.createElement('canvas'); cv.className = sinif; cv.setAttribute('aria-hidden', 'true');
    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.hazir = false; this.isaretle(); });
    cv.addEventListener('webglcontextrestored', () => this.kur());
    new ResizeObserver(() => { if (this.hazir && cv.isConnected) { this.boy(); this.cizim(0); } }).observe(cv);
    new IntersectionObserver((g) => { this.gorunur = g.at(-1).isIntersecting; }).observe(cv);
  }
  async kur() {
    const gl = this.gl = this.cv.getContext('webgl2', { alpha: false, antialias: false }); if (!gl) return;
    try {
      const im = Object.fromEntries(await Promise.all(Object.entries(this.dosya()).map(async ([ad, s]) => [ad, await (typeof s === 'string' ? resimAl(s) : s)])));
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); return o; };
      const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, this.FS)); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
      gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, 0); this.yer = {}; this.doku = {};
      for (const ad in im) this.yukle(ad, im[ad]);
    } catch (e) { console.warn('Canlı sahne açılamadı', e); return; }
    this.hazir = true; if (this.cv.isConnected) { this.boy(); this.cizim(0); this.isaretle(); this.don(); }
  }
  U(n) { return (this.yer[n] ??= this.gl.getUniformLocation(this.gl.getParameter(this.gl.CURRENT_PROGRAM), n)); }
  yukle(ad, im) {
    const gl = this.gl, d = this.doku[ad] ??= { i: Object.keys(this.doku).length, t: gl.createTexture() };
    gl.activeTexture(gl.TEXTURE0 + d.i); gl.bindTexture(gl.TEXTURE_2D, d.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, x] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    gl.uniform1i(this.U(ad), d.i);
  }
  boy() { const w = Math.round(this.cv.clientWidth * this.kal), h = Math.round(this.cv.clientHeight * this.kal); if (w && h && (this.cv.width !== w || this.cv.height !== h)) { this.cv.width = w; this.cv.height = h; } }
  cizim(d) {
    const gl = this.gl, u = this.adim(d); gl.viewport(0, 0, this.cv.width, this.cv.height);
    for (const k in u) { const x = u[k]; if (Array.isArray(x)) gl[`uniform${x.length}f`](this.U(k), ...x); else gl.uniform1f(this.U(k), x); }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  isaretle() { const k = this.cv.parentElement; if (k) k.classList.toggle('canli', !!this.hazir); }   // canlı görüntü çizildi: durağan katmanlar gizlenir
  tak(yer) {
    if (this.cv.parentElement !== yer) yer.prepend(this.cv);
    if (this.hazir) { this.boy(); this.isaretle(); this.cizim(0); this.don(); } else if (!this.basladi) { this.basladi = true; this.kur(); }
  }
  don() {
    if (this.doner) return; this.doner = true; this.z = performance.now();
    const f = (z) => {
      if (!this.cv.isConnected || !this.hazir) { this.doner = false; return; }
      requestAnimationFrame(f);
      const g = z - this.z; if (g < 30 || !this.gorunur) return;                                     // saniyede 30 kare: akıcı, pili yormaz
      if (g > 55 && g < 500) { if (++this.yav > 12 && this.kal > 0.8) { this.kal *= 0.8; this.yav = 0; this.boy(); } } else this.yav = Math.max(0, this.yav - 0.3);   // telefon zorlanırsa çözünürlük düşer
      this.z = z; this.cizim(Math.min(0.1, g / 1000));
    };
    requestAnimationFrame(f);
  }
}

// ---------------------------------------------------------------- Ev
const EV = `#version 300 es
precision highp float;in vec2 v;out vec4 o;uniform sampler2D D,N,BD,BN,KD,KN,K1,K2,Z,Y;uniform float T,GUN,LS,LW,LP,YAG,ISL,SRJ,RZ,FAR,KRT;uniform vec2 BAK;
const vec2 B=vec2(1180.,1430.);const vec3 ORT=vec3(.0185,.025,.0382);
${GUR}
// u: sahne noktası. Gündüz ışığı × yüzey + gece lambalarının payı
vec3 isikla(vec3 d,vec3 n,vec3 z,vec2 p,float tv){
  // güneş: 1 gündüz, 0 gece; arada altın saat ve mavi saat
  float g=GUN,al=smoothstep(.95,.62,g)*smoothstep(.22,.5,g),mv=smoothstep(.5,.2,g)*smoothstep(0.,.14,g);
  vec3 gok=mix(ORT,vec3(.085,.115,.20),smoothstep(0.,.22,g));gok=mix(gok,vec3(.42,.36,.36),smoothstep(.22,.5,g));gok=mix(gok,vec3(.80,.69,.57),smoothstep(.5,.72,g));gok=mix(gok,vec3(1.),smoothstep(.72,1.,g));
  // alçak güneş: cephede yukarıdan inen sıcak ışık ile gölge sınırı
  float sn=smoothstep(.30,-.25,(p.y-380.+(p.x-500.)*.28)/900.+ (1.-g)*.55-.34);
  vec3 c=d*gok*(1.+al*vec3(.62,.24,-.12)*(sn*1.6-.45));
  // bulut gölgesi ve yaprakların duvarda gezinen gölgesi
  float bl=fb(p/900.+vec2(T*.035,T*.012));c*=1.-smoothstep(.5,1.,g)*.30*smoothstep(.42,.64,bl)*(1.-YAG);
  float yp=smoothstep(.47,.62,fb(p/vec2(95.,80.)+vec2(sin(T*.7)*.12*RZ+T*.01,sin(T*.9+1.)*.08*RZ)));c*=1.-g*.20*yp*smoothstep(900.,250.,p.y)*(1.-YAG);
  c=mix(c,vec3(dot(c,vec3(.25,.6,.15)))*vec3(.60,.68,.80),YAG*.42*smoothstep(0.,.5,g));c*=1.-YAG*.22*g;
  vec3 e=max(n-d*ORT,0.);
  float k1=1.-.05*(ns(vec2(T*5.,1.))-.5)-.03*sin(T*1.7),k2=1.-.05*(ns(vec2(T*4.3,9.))-.5)-.03*sin(T*1.3+2.);
  c+=e*(z.r*LS*k1+z.g*LW*k2+z.b*LP+max(0.,1.-z.r-z.g-z.b)*max(LW,LP));
  // televizyon: perdenin arkasında soğuk, oynak ışık
  float f=ns(vec2(T*2.3,3.))*.6+ns(vec2(T*7.,5.))*.4;c+=(d+.006)*vec3(.16,.27,.55)*tv*LP*(.25+f*f*1.5)*(1.-g);
  // sokaktan geçen arabanın ışığı duvarları yalar
  float q=p.x-FAR*2600.+700.-(p.y-900.)*.25;c+=d*vec3(.95,.86,.68)*.20*exp(-q*q/42000.)*smoothstep(330.,760.,p.y)*smoothstep(1420.,1180.,p.y)*(1.-smoothstep(.2,.5,g));
  return c;
}
vec3 sahne(vec2 p,float lod){
  vec2 u=p/B;vec3 k2=texture(K2,u).rgb;
  // kamera: yakındaki çok, uzaktaki az kayar
  float der=textureLod(K2,u,1.).g;u-=BAK*(der-.38);p=u*B;
  vec3 z=texture(Z,u).rgb,d=textureLod(BD,u,lod).rgb,n=textureLod(BN,u,lod).rgb;k2=texture(K2,u).rgb;
  // rüzgâr: bitki, yaprak ve bayrak kendi katmanında salınır
  float e=texture(K1,u).g;float bolge=p.y<130.?0.:(p.y<1005.?1.:2.);
  float r1=fb(vec2(T*.45,p.x*.002))*1.3-.35;vec2 s;
  if(bolge==0.)s=vec2(sin(T*1.1+p.x*.02)*6.+sin(T*2.7+p.x*.05+p.y*.06)*2.5,sin(T*1.5+p.x*.03)*4.+sin(T*3.1+p.x*.07)*1.5)*r1*1.7;
  else if(bolge==1.)s=vec2(sin(T*2.1-p.y*.045)*7.+4.*r1,sin(T*1.7-p.y*.03)*2.)*r1*1.5;
  else s=vec2(sin(T*1.3+p.x*.01)*7.+sin(T*3.3+p.x*.06+p.y*.05)*2.6,sin(T*2.9+p.x*.09)*2.)*r1*1.5;
  vec2 up=clamp(e*1.15,0.,1.)*s*RZ/B,us=u-up;
  float a=texture(K1,us).r*(1.-k2.r);
  // kenar payı
  d=mix(d,textureLod(D,us,lod).rgb,a);n=mix(n,textureLod(N,us,lod).rgb,a);
  // kablo
  vec2 ku=(p-vec2(60.,380.))/vec2(400.,780.);float ic=step(0.,ku.x)*step(ku.x,1.)*step(0.,ku.y)*step(ku.y,1.);
  vec4 kd=texture(KD,ku)*ic*SRJ,kn=texture(KN,ku)*ic*SRJ;d=mix(d,kd.rgb,kd.a);n=mix(n,kn.rgb,kn.a);
  return isikla(L(d),L(n),z,p,k2.b*(1.-bolge*0.));
}
float yagmur(vec2 p,float olc,float hiz,float t){p/=olc;p.x+=p.y*.07;float s=floor(p.x);float r=h2(vec2(s,7.));p.y=p.y*.055-t*hiz*(.8+r*.4)-r*19.;float j=floor(p.y),f=fract(p.y),q=h2(vec2(s,j));
  float x=fract(p.x)-.5-(q-.5)*.6;return step(.62,q)*smoothstep(.09,.0,abs(x))*smoothstep(.0,.25,f)*smoothstep(.62,.35,f);}
void main(){
  vec2 p=v*B;vec3 c=sahne(p,0.);
  vec2 u=v-BAK*(textureLod(K2,v,1.).g-.38);float zm=texture(K1,u).b;
  // ıslak zemin: ışıklar ve cephe yere vurur
  if(ISL>.01&&zm>.01){
    float y0=p.x<560.?1172.:mix(1152.,1112.,clamp((p.x-800.)/300.,0.,1.)),uz=max(0.,p.y-y0);
    float pr=1./max(.12,(p.y-880.)/550.);vec2 zp=vec2((p.x-590.)*pr,pr*900.);
    vec2 dl=vec2(fb(zp/38.)-.5,fb(zp/26.+9.)-.5);
    vec2 hk=vec2(0.);                                            // damla halkaları
    for(int i=0;i<2;i++){vec2 g=vec2(p.x,p.y*2.3)/(62.+float(i)*37.)+float(i)*3.7,h=floor(g),f=fract(g)-.5;float r=h2(h+float(i)*9.),t=fract(T*(.9+r*.5)+r*7.);f-=(vec2(h2(h+3.),h2(h+5.))-.5)*.45;float d=length(f),w=d-t*.34;hk+=normalize(f+1e-4)*sin(w*62.)*exp(-w*w*900.)*(1.-t)*step(.35,r);}
    dl+=hk*.30*YAG;
    vec3 y=vec3(0.);float gz=.22+.55*smoothstep(.40,.62,fb(zp/120.+4.));
    for(int i=0;i<7;i++){float k=(float(i)-3.)/3.;vec2 q=vec2(p.x+dl.x*26.,y0-uz*(1.75+k*.35)-k*12.+dl.y*70.);y+=sahne(clamp(q,vec2(4.),B-4.),2.5);}
    y/=7.;float fr=mix(.34,.13,clamp(uz/260.,0.,1.));
    vec3 is=c*mix(1.,.50,ISL);is+=y*(fr+gz*.55)*1.25;c=mix(c,is,zm*ISL);
  }
  // şarj: kabloda akan enerji ve çevresine vuran ışık
  vec2 ku=(u*B-vec2(60.,380.))/vec2(400.,780.);if(SRJ>.01&&ku.x>0.&&ku.x<1.&&ku.y>0.&&ku.y<1.){
    vec3 y=texture(Y,ku).rgb;float s=y.r,dd=-log(max(y.g,.004))*40.,m=y.b,ak=0.;
    for(int i=0;i<3;i++){float f=fract(T*.30+float(i)/3.)*1.25-.05,x=f-s;ak+=x>0.?exp(-x*13.):exp(-x*x*9000.);}
    vec3 rk=vec3(.05,.62,.72);vec3 iz=texture(D,u).rgb;
    c+=rk*(exp(-dd*dd/9.)*(.10+1.25*ak)*m+exp(-dd/13.)*ak*.075*(.3+L(iz)*2.2))*SRJ;c+=vec3(.75,1.,1.)*exp(-dd*dd/3.5)*ak*ak*.55*m*SRJ;
  }
  // priz ucunda nefes alan ışık
  float pf=length((u*B-vec2(314.,996.))*vec2(1.,1.1));c+=vec3(.05,.55,.62)*exp(-pf/20.)*SRJ*(.10+.07*sin(T*2.2))*(.4+texture(K2,u).g);
  // lambaların havadaki halesi, yağmurda büyür
  vec2 q=u*B;float h=exp(-length(q-vec2(56.,760.))/70.)+exp(-length(q-vec2(174.,750.))/80.),h3=exp(-length(q-vec2(832.,728.))/80.);
  c+=vec3(1.,.60,.24)*(h*LS+h3*LW)*(.02+.13*YAG)*(1.-GUN*.8);
  if(YAG>.01){float is=.10+dot(c,vec3(.3,.5,.2))*.55+ (h*LS+h3*LW)*.9+GUN*.14;
    float y=yagmur(p,9.,1.5,T)*.35+yagmur(p+31.,15.,1.25,T)*.55+yagmur(p+77.,27.,1.,T)*.7;c+=vec3(.78,.84,.95)*y*is*YAG*.55;
    c=mix(c,vec3(.30,.34,.40)*(.04+GUN*.9),YAG*.10*(1.-texture(K2,u).g));}
  c=pow(max(c,0.),vec3(.4545));
  // yazı için üstte, zemine karışmak için altta yumuşak karartma (bugünküyle aynı)
  c*=1.-KRT*exp(-pow(length((v-vec2(.5,.26))/vec2(.42,.17)),2.))*(.55+.45*GUN);
  c+=(h2(gl_FragCoord.xy+fract(T)*61.)-.5)/170.;o=vec4(c,1.);
}`;
// Güneş: 1 gündüz, 0 gece. Batıştan 75 dk önce alçalmaya başlar, 50 dk sonra hava tam kararır (doğuşta tersi).
// Tema elle çevrildiyse sahne ona uyar: düğmeye basınca gün gözünün önünde batar ya da doğar.
export function gunIsigi(ms = Date.now()) {
  const { dogus, batis } = window.evTema.gunes(ms), dk = 60e3, t = (a, b) => Math.max(0, Math.min(1, (ms - a) / (b - a)));
  const g = Math.min(t(dogus - 50 * dk, dogus + 75 * dk), 1 - t(batis - 75 * dk, batis + 50 * dk));
  const acik = document.documentElement.dataset.theme === 'light';
  return acik ? (g < 0.25 ? 1 : g) : (g > 0.6 ? 0 : g);
}
// Gerçek hava (status/hava, Pi 10 dk'da bir İstanbul için okur): yağmurun şiddeti, yağmurdan sonra bir saat kuruyan zemin, rüzgâr.
// Bilgi 45 dakikadan eskiyse hava bilinmiyor sayılır: kuru ve hafif rüzgârlı.
export function havaSahne(h, simdi = Date.now() / 1000) {
  if (!h || !(simdi - h.ts < 45 * 60)) return { yag: 0, isl: 0, rz: 1 };
  return { yag: h.yagmur ? Math.min(1, 0.45 + (h.mm || 0) * 0.5) : 0, isl: h.yagmur ? 1 : h.islak ? Math.max(0, 1 - (simdi - h.islak) / 3600) : 0,
    rz: Math.max(0.6, Math.min(1.9, 0.6 + (h.ruz || 0) / 30)) };
}
const ev = { srj: 0, sarj: false, g: null, bx: 0, tut: null, hava: null, yag: 0, isl: 0, rz: 1 };
let E = null;
export function evTak(yer, sarj, hava) {
  ev.sarj = sarj; ev.hava = hava;
  if (!E) {
    E = new Sahne('ps-canli', EV, () => ({ D: 'img/ev-gunduz.webp', N: 'img/ev-sahne.webp', BD: 'img/canli/bos-gunduz.webp', BN: 'img/canli/bos-gece.webp', KD: 'img/canli/kablo-gunduz.webp', KN: 'img/canli/kablo-gece.webp', K1: 'img/canli/kat.webp', K2: 'img/canli/kat2.webp', Z: 'img/canli/bolge.webp', Y: 'img/canli/yol.webp' }));
    E.adim = (d) => {
      const hr = motionOK(); if (hr) E.T += d;
      const h = gunIsigi(); ev.g = ev.g == null || !hr ? h : Math.abs(h - ev.g) < 0.002 ? h : ev.g + Math.sign(h - ev.g) * Math.min(Math.abs(h - ev.g), d * 0.34);
      ev.srj = d && hr ? YUMUSAK(ev.srj, ev.sarj ? 1 : 0, d, 2) : ev.sarj ? 1 : 0; if (!ev.tut) ev.bx *= Math.exp(-d * 1.6);
      const w = havaSahne(ev.hava), ge = d && hr;
      for (const [k, hiz] of [['yag', .8], ['isl', w.isl > ev.isl ? .5 : .15], ['rz', .4]]) ev[k] = ge ? YUMUSAK(ev[k], w[k], d, hiz) : w[k];
      const T = E.T, g = ev.g;
      return { T, GUN: g, LS: aralik(.34, .26, g), LW: aralik(.30, .22, g), LP: aralik(.24, .12, g), YAG: ev.yag, ISL: ev.isl, SRJ: ev.srj, RZ: ev.rz, KRT: acikMi() ? 0 : .34, FAR: ((T / 17 + .1) % 1) * 1.3, BAK: [ev.bx * .034 + .0035 * Math.sin(T * .23), .002 * Math.sin(T * .31)] };
    };
    const cv = E.cv, birak = () => { ev.tut = null; };               // parmakla sağa sola: yakındaki saksılar duvardan ayrı kayar
    cv.addEventListener('pointerdown', (e) => { ev.tut = [e.clientX, ev.bx]; });
    cv.addEventListener('pointermove', (e) => { if (ev.tut) ev.bx = Math.max(-1, Math.min(1, ev.tut[1] + (e.clientX - ev.tut[0]) / 160)); });
    for (const a of ['pointerup', 'pointercancel', 'pointerleave']) cv.addEventListener(a, birak);
  }
  E.tak(yer);
}
export const evGuncelle = (sarj, hava) => { ev.sarj = sarj; ev.hava = hava; };

// ---------------------------------------------------------------- Togg: cam rakam
const CAM = `#version 300 es
precision highp float;in vec2 v;out vec4 o;uniform sampler2D C,M,R;uniform float T,SOC,SRJ,ACK;uniform vec3 RK;uniform vec2 ORG,EKR;uniform float KT,ZM,ARAC;
const float DIP=267.;
${GUR}
vec3 rk2;
// rakam dokusu: r keskin, g yakın hale, b uzak hale. Kutu: x 0..390, y 24..204
vec3 rak(vec2 p,float lod){vec2 u=vec2(p.x/390.,(p.y-24.)/180.);if(u.y<0.||u.y>1.)return vec3(0.,0.,textureLod(R,clamp(u,0.,1.),lod).b*exp(-max(-u.y,u.y-1.)*5.));return textureLod(R,u,lod).rgb;}
float sev(vec2 p){float y=186.-SOC*1.37;                                   // rakamın 186 (dip) – 49 (tepe) arası dolar
  y+=sin(p.x*.035+T*1.25)*2.6+sin(p.x*.071-T*1.9)*1.5+(SRJ*sin(p.x*.11+T*3.1)*.9);return p.y-y;}
// Cam rakam: dikey yivli grafit duvarın önünde, içi yüzde kadar ışık dolu
vec3 hale(vec2 p,float yum){
  vec3 r=rak(p,yum*3.);float gx=rak(p+vec2(2.,0.),1.).g-rak(p-vec2(2.,0.),1.).g,gy=rak(p+vec2(0.,2.),1.).g-rak(p-vec2(0.,2.),1.).g;
  float bx=rak(p+vec2(5.,0.),3.).b-rak(p-vec2(5.,0.),3.).b;
  float s=sev(p),dolu=smoothstep(-22.,14.,s);
  float nef=1.+SRJ*(.08*sin(T*2.)+.45*pow(max(0.,sin(p.y*.040+T*2.6)),8.));
  // yivler: her çıtanın bir yanı ışık alır
  float q=fract(p.x/7.5)-.5,nx=q*2.,ara=smoothstep(.5,.40,abs(q)),kay=mix(1.,ara,1.-yum*.7);float dk=.85+.3*fb(vec2(floor(p.x/7.5)*3.1,p.y*.012));
  vec3 al=mix(vec3(.17,.175,.19),vec3(.78,.78,.77),ACK)*dk*mix(.10,1.,kay);
  float h=(pow(r.g,1.3)*.95+r.b*.95)*mix(.20,1.,dolu)*nef;h*=max(.12,1.-nx*clamp(bx*9.,-1.,1.)*.75);
  float ust=exp(-pow((p.x-195.)/170.,2.))*smoothstep(260.,20.,p.y);
  vec3 c=al*(mix(RK,rk2,.15)*h*2.3+mix(vec3(.030,.034,.042),vec3(.50,.51,.53),ACK)*(.25+ust)*(1.-.35*nx));
  c*=1.-.35*rak(p-vec2(3.,7.),2.).r*(1.-r.r)*(1.-dolu);                                              // camın duvara gölgesi
  // cam: kenarda kırılan ışık, içeride derinlik
  float ken=clamp((1.-r.g)*2.1,0.,1.),kn=pow(ken,2.2);
  vec3 bos=c*.55+mix(vec3(.05,.06,.07),vec3(.4),ACK)*.25+mix(RK,rk2,.5)*(kn*.55+.06);
  float ak=fb(vec2(p.x*.022+T*.05,p.y*.03+T*(.12+SRJ*.5)));float der=clamp(s/120.,0.,1.);
  vec3 sv=mix(rk2*1.05,RK*.80,smoothstep(0.,.7,der))*(.42+.60*ak)*nef;sv+=mix(RK,rk2,.6)*kn*1.05;sv+=vec3(.9,1.,1.)*exp(-abs(s-1.5)*.55)*.9;
  vec3 yuz=mix(bos,sv,smoothstep(-.8,.8,s));
  float yan=smoothstep(.10,.34,-gy*1.0-gx*.55);yuz+=vec3(.85,.95,1.)*yan*.38;yuz*=1.-.30*smoothstep(.12,.36,gy+gx*.4);
  return mix(c,yuz,r.r);}
// ORG/KT: aracın ekrandaki yeri; ZM: araç gelirken kameranın yaklaşması (kaçış noktasından); ARAC: araç sahnede mi
void main(){vec2 p=(v*EKR-ORG)/KT+vec2(-36.,165.),pe=p;p=vec2(181.05,247.2)+(p-vec2(181.05,247.2))/ZM;rk2=mix(RK,vec3(1.),.30);vec3 c;
  vec2 cu=(pe-vec2(-36.,165.))/vec2(440.,216.67),cz=(p-vec2(-36.,165.))/vec2(440.,216.67);float ic=step(0.,cu.x)*step(cu.x,1.)*step(0.,cu.y)*step(cu.y,1.)*ARAC;vec4 a=texture(C,cu);a.a*=ic;vec3 m=texture(M,cu).rgb*ic;
  if(p.y<DIP)c=hale(p,0.);
  else{float q=p.y-DIP,d=3087.*.987/max(1.,(p.y-165.)/216.67*533.8-205.6),mx=(cz.x-.4933)*1054./3087.*d;
    // cilalı beton: uzaklaştıkça yayılan yansıma
    float yr=fb(vec2(mx*3.,d*1.6)),in1=ns(vec2(mx*40.,d*18.));vec3 y=vec3(0.);float tp=0.;
    for(int i=0;i<9;i++){float k=(float(i)-4.)/4.,w=exp(-k*k*1.6);vec2 s=vec2(p.x+(yr-.5)*5.+(h2(p+float(i))-.5)*(2.+q*.06),DIP-q*(1.02+k*.16)-k*(3.+q*.10));y+=hale(vec2(s.x,max(s.y,3.)),1.)*w;tp+=w;}y/=tp;
    float fre=mix(.85,.42,clamp(q/133.,0.,1.))*(.72+.5*yr);vec2 dr=abs(fract(vec2(mx,d)/1.2+.37)-.5)*1.2;float dz=smoothstep(.0,.010,min(.6-dr.x,(.6-dr.y)*.5));
    vec3 zb=mix(vec3(.012,.014,.018),vec3(.62,.63,.65),ACK)*(.8+.4*yr);
    c=zb*(1.+.8*in1*.2)+y*fre*mix(1.,.75,ACK)+RK*.05*exp(-q/50.);c*=mix(.72,1.,dz);
    // aracın altında toplanan ışık
  }
  float dk=exp(-abs(p.y-DIP)/3.);c*=1.-.35*dk;
  // araç: arkadaki ışık silüeti çizer, camdan geçer, zeminden alta vurur
  vec3 ar=L(a.rgb);vec3 isk=RK;float gc=.60+.4*SOC/100.;
  float gv=m.g;vec3 k=ar*mix(.52+.20*smoothstep(330.,190.,p.y),1.,ACK);
  k+=isk*pow(m.r,1.6)*smoothstep(270.,205.,p.y)*(.25+1.1*rak(vec2(p.x,min(p.y-14.,190.)),3.).b)*gc*.8*(1.-ACK*.7);
  float lum=dot(ar,vec3(.3,.55,.15));
  k+=isk*gv*(lum*.55+.006)*smoothstep(300.,372.,p.y)*.75*(1.-ACK*.6);                                         // zeminden seken
  float ph=fract(T*.085)*2.6-.5,bn=exp(-pow((cu.x*.95+m.b*.55-ph)/.050,2.))+.45*exp(-pow((cu.x*.95+m.b*.55-ph+.13)/.022,2.));
  k+=(ar*2.6+vec3(.012))*bn*gv*smoothstep(.02,.16,m.b)*(.75-.45*ACK);                                                // tavandaki ışık şeridi kaportada gezer
  float al=a.a;c=c*(1.-al)+k*al;
  
  c+=isk*SRJ*exp(-length((p-vec2(352.,232.))*vec2(1.,1.2))/7.)*(.16+.10*sin(T*2.2));                          // arka çamurluktaki şarj kapağı
  c=c/(1.+c*.16)*1.05;c=pow(max(c,0.),vec3(.4545));
  float vg=smoothstep(1.35,.45,length((p-vec2(195.,215.))/vec2(270.,300.)));c*=mix(.62+.38*vg,1.,ACK*.8);
  c+=(h2(gl_FragCoord.xy+fract(T)*61.)-.5)/170.;o=vec4(c,1.);}`;
function rakam(soc){
  const W=1170,H=540,k=3,mk=()=>{const c=document.createElement('canvas');c.width=W;c.height=H;return c;};
  const ciz=(b)=>{const c=mk(),g=c.getContext('2d');g.fillStyle='#000';g.fillRect(0,0,W,H);g.fillStyle='#fff';if(b)g.filter=`blur(${b}px)`;g.textBaseline='alphabetic';
    const s=String(Math.round(soc));g.font=`800 ${190*k}px "Manrope Ince"`;g.letterSpacing=`${-7*k}px`;const w=g.measureText(s).width;g.font=`700 ${66*k}px "Manrope Ince"`;g.letterSpacing='0px';const y=g.measureText('%').width;const olc=s.length>2?.78:1,t=w*olc+y+8*k,x=(W-t)/2;g.font=`700 ${66*k}px "Manrope Ince"`;g.fillText('%',x,(162-88)*k);g.font=`800 ${190*k*olc}px "Manrope Ince"`;g.letterSpacing=`${-7*k}px`;g.fillText(s,x+y+8*k,162*k);return g.getImageData(0,0,W,H);};
  const a=ciz(0),b=ciz(6*k),d=ciz(24*k);for(let i=0;i<a.data.length;i+=4){a.data[i+1]=b.data[i];a.data[i+2]=Math.min(255,d.data[i]*1.35);}
  const c=mk();c.getContext('2d').putImageData(a,0,0);return c;
}
const yaziHazir = () => Promise.all([document.fonts.load('800 100px "Manrope Ince"', '0123456789%'), document.fonts.load('700 100px "Manrope Ince"', '%')]);
const RENK = { normal: [.03, .62, .72], sarj: [.03, .72, .46], az: [1, .085, .045] };
const tg = { soc: 0, hedef: 0, yazi: null, tema: null, rk: null, srj: 0, durum: 'normal' };
let C = null, yerKutu = null;
const acikMi = () => document.documentElement.dataset.theme === 'light';
const aracResmi = () => `img/t10x-sahne${acikMi() ? '-g' : ''}.webp`;
// yer: .sahne · soc: araçtan gelen yüzde · durum: normal | sarj | az · zum(): açılışta kameranın uzaklığı
export function camTak(yer, soc, durum, zum) {
  camGuncelle(soc, durum); tg.zum = zum;
  if (!C) {
    C = new Sahne('sh-canli', CAM, () => { tg.yazi = Math.round(tg.hedef); tg.tema = acikMi(); tg.soc = tg.hedef; return { C: aracResmi(), M: 'img/canli/arac_m.webp', R: yaziHazir().then(() => rakam(tg.yazi)) }; });
    C.adim = (d) => {
      const hr = motionOK(); if (hr) C.T += d;
      if (tg.tema !== acikMi()) { const a = tg.tema = acikMi(); resimAl(aracResmi()).then((im) => { if (C.hazir && a === acikMi()) C.yukle('C', im); }, () => {}); }
      if (tg.yazi !== Math.round(tg.hedef)) { tg.yazi = Math.round(tg.hedef); C.yukle('R', rakam(tg.yazi)); }
      const s = d && hr, h = RENK[tg.durum]; tg.soc = s ? YUMUSAK(tg.soc, tg.hedef, d, 1.5) : tg.hedef; tg.srj = s ? YUMUSAK(tg.srj, tg.durum === 'sarj' ? 1 : 0, d, 2) : +(tg.durum === 'sarj');
      tg.rk = tg.rk && s ? tg.rk.map((x, i) => YUMUSAK(x, h[i], d, 2)) : h;
      const k = C.cv.parentElement?.querySelector('.sh-araba');
      const b = k?.offsetWidth ? `${Math.round(k.offsetTop + k.offsetHeight + 74)}px` : ''; if (b && C.cv.style.height !== b) { C.cv.style.height = b; C.boy(); C.gl.viewport(0, 0, C.cv.width, C.cv.height); }
      if (k && k.offsetWidth) yerKutu = { ORG: [k.offsetLeft - k.offsetWidth * .15385, k.offsetTop - k.offsetHeight * .01476], KT: (k.offsetWidth * 1.26923) / 440, ARAC: k.classList.contains('geliyor') && !k.classList.contains('indi') ? 0 : 1 };
      return { T: C.T, SOC: tg.soc, SRJ: tg.srj, ACK: tg.tema ? 1 : 0, RK: tg.rk, EKR: [C.cv.clientWidth, C.cv.clientHeight], ZM: tg.zum(), ...yerKutu };
    };
  }
  C.tak(yer);
}
export function camGuncelle(soc, durum) { tg.hedef = Math.max(0, Math.min(100, soc)); tg.durum = durum; }
