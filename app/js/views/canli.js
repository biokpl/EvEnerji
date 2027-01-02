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
  constructor(sinif, FS, dosya, ek) {
    Object.assign(this, { FS, dosya, ek, T: 5 + Math.random() * 20, kal: Math.min(2, devicePixelRatio || 1), yav: 0, z: 0, gorunur: true });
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
      this.p = p; gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, 0); this.yer = {}; this.doku = {};
      for (const ad in im) this.yukle(ad, im[ad]);
      if (this.ek) { const q = this.q = gl.createProgram(); gl.attachShader(q, sh(gl.VERTEX_SHADER, this.ek.VS)); gl.attachShader(q, sh(gl.FRAGMENT_SHADER, this.ek.FS)); gl.linkProgram(q); if (!gl.getProgramParameter(q, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(q)); this.qyer = {}; }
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
    for (const k in u) { const x = u[k]; if (k === 'SEG' || k === 'BO') continue; if (Array.isArray(x)) gl[`uniform${x.length}f`](this.U(k), ...x); else gl.uniform1f(this.U(k), x); }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const e = this.q && this.ek.say(u); if (!e?.length) return;          // ikinci geçiş: yağış taneleri (her biri ayrı dörtgen)
    gl.useProgram(this.q); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const Q = (k) => (this.qyer[k] ??= gl.getUniformLocation(this.q, k));
    for (const k of this.ek.alan) { const x = u[k]; if (Array.isArray(x)) gl.uniform2f(Q(k), ...x); else gl.uniform1f(Q(k), x); }
    gl.uniform2f(Q('EKR'), this.cv.width, this.cv.height); gl.uniform1i(Q('ZM'), (this.doku.K1 || this.doku.M).i); gl.uniform4fv(Q('SEG'), u.SEG()); gl.uniform2f(Q('B'), ...u.BO); gl.uniform1f(Q('TG'), u.BO[1] === 1430 ? 0 : 1); gl.uniform3f(Q('RKT'), ...(u.RK || [0, 0, 0]));
    for (const [tur, n] of e) { gl.uniform1f(Q('TUR'), tur); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); }
    gl.disable(gl.BLEND); gl.useProgram(this.p);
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
precision highp float;in vec2 v;out vec4 o;uniform sampler2D D,N,BD,BN,KD,KN,K1,K2,K3,Z,Y;uniform float T,GUN,LS,LW,LP,YAG,KY,KR,ISL,SRJ,RZ,FAR,KRT;uniform vec2 BAK;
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
  float gr=max(YAG,KY);float bl=fb(p/900.+vec2(T*.035,T*.012));c*=1.-smoothstep(.5,1.,g)*.30*smoothstep(.42,.64,bl)*(1.-gr);
  float yp=smoothstep(.47,.62,fb(p/vec2(95.,80.)+vec2(sin(T*.7)*.12*RZ+T*.01,sin(T*.9+1.)*.08*RZ)));c*=1.-g*.20*yp*smoothstep(900.,250.,p.y)*(1.-gr);
  c=mix(c,vec3(dot(c,vec3(.25,.6,.15)))*vec3(.60,.68,.80),gr*.42*smoothstep(0.,.5,g));c*=1.-(YAG*.22+KY*.08)*g;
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
  vec3 dl=L(d),nl=L(n);
  if(KR>.005){                                                   // kar örtüsü: raflar, saksılar, kapı ve zemin; ışığını bulunduğu yerden alır
    vec3 k3=textureLod(K3,u,lod).rgb;float yz=texture(K1,u).b,kp=smoothstep(.86-KR*.95,1.06-KR*.95,k3.r)*(1.-a),sg=k3.g*1.085;
    if(yz>.01){float pr=1./max(.12,(p.y-880.)/550.);vec2 q=vec2((p.x-590.)*pr,pr*900.);
      float gn=fb(q/46.)*.55+fb(q/150.+3.)*.45,iz=0.;             // yolda tekerlek izleri daha ince kar tutar
      float yv=p.y-(1372.-(p.x-590.)*.02);iz=exp(-yv*yv/190.)+exp(-(yv-46.)*(yv-46.)/260.);iz*=.75+.5*fb(vec2(p.x/60.,p.y/9.));
      float zk=smoothstep(.0,.30,KR*1.42-gn*.85-iz*.40*(1.-KR*.35)-.06);
      float eg=fb(q/46.+vec2(.05,.0))-fb(q/46.-vec2(.05,.0))+(fb(q/9.)-.5)*.22+(ns(p*.9)-.5)*.05;
      sg=mix(sg,(.86+eg*.95)*(.35+k3.b*1.3)*mix(1.,.80,iz*(1.-KR*.5)),zk*yz);kp=max(kp,zk*yz*.97);}
    kp=max(kp,(bolge==1.?0.:a)*.58*smoothstep(.62-KR*.3,.80-KR*.3,ns(p/5.)*.6+dot(d,vec3(.33))*.55)*smoothstep(0.,.3,KR));
    const vec3 Y3=vec3(.3,.55,.15);float ia=dot(L(textureLod(BN,u,5.5).rgb),Y3)/max(dot(L(textureLod(BD,u,5.5).rgb),Y3),.06);vec3 is=vec3(1.05,.74,.44)*ia/(1.+ia*1.1);
    vec3 kr=vec3(.80,.83,.88)*clamp(sg,.35,1.12);dl=mix(dl,kr,kp);nl=mix(nl,kr*is*.85,kp);}
  return isikla(dl,nl,z,p,k2.b*(1.-bolge*0.));
}
void main(){
  vec2 p=v*B;vec3 c=sahne(p,0.);
  vec2 u=v-BAK*(textureLod(K2,v,1.).g-.38);float zm=texture(K1,u).b;
  // ıslak zemin: ışıklar ve cephe yere vurur
  if(ISL>.01&&zm>.01){
    float y0=p.x<560.?1172.:mix(1152.,1112.,clamp((p.x-800.)/300.,0.,1.)),uz=max(0.,p.y-y0);
    float pr=1./max(.12,(p.y-880.)/550.);vec2 zp=vec2((p.x-590.)*pr,pr*900.);
    vec2 dl=vec2(fb(zp/38.)-.5,fb(zp/26.+9.)-.5);
    vec2 hk=vec2(0.);                                            // damla halkaları
    for(int i=0;i<2;i++){vec2 g=vec2(p.x,p.y*2.3)/(34.+float(i)*21.)+float(i)*3.7,h=floor(g),f=fract(g)-.5;float r=h2(h+float(i)*9.),t=fract(T*(1.9+r*.9)+r*7.);f-=(vec2(h2(h+3.),h2(h+5.))-.5)*.45;float d=length(f),w=d-t*.34;hk+=normalize(f+1e-4)*sin(w*62.)*exp(-w*w*900.)*(1.-t)*step(.35,r);}
    dl+=hk*.20*YAG;
    vec3 y=vec3(0.);float gz=.22+.55*smoothstep(.40,.62,fb(zp/120.+4.));
    for(int i=0;i<7;i++){float k=(float(i)-3.)/3.;vec2 q=vec2(p.x+dl.x*26.,y0-uz*(1.75+k*.35)-k*12.+dl.y*70.);y+=sahne(clamp(q,vec2(4.),B-4.),2.5);}
    y/=7.;float fr=mix(.34,.13,clamp(uz/260.,0.,1.));
    vec3 is=c*mix(1.,.50,ISL);is+=y*(fr+gz*.55)*1.25;c=mix(c,is,zm*ISL*(1.-smoothstep(.15,.6,KR)*.9));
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
  c+=vec3(1.,.60,.24)*(h*LS+h3*LW)*(.02+.11*max(YAG,KY))*(1.-GUN*.8);
  // yağışın perdesi: uzaktaki cephe silikleşir, perde rüzgârla dalgalanır
  float hv=max(YAG*.8,KY);if(hv>.01){float pr=.55+.9*fb(vec2(p.x/230.+p.y*.0012,p.y/620.-T*mix(1.1,.35,KY)));
    c=mix(c,vec3(.44,.49,.55)*(.018+GUN*.95)+vec3(1.,.62,.28)*(h*LS+h3*LW)*.16,hv*mix(.10,.17,KY)*pr*(1.15-texture(K2,u).g));}
  c=pow(max(c,0.),vec3(.4545));
  // yazı için üstte, zemine karışmak için altta yumuşak karartma (bugünküyle aynı)
  c*=1.-KRT*exp(-pow(length((v-vec2(.5,.26))/vec2(.42,.17)),2.))*(.55+.45*GUN);
  c+=(h2(gl_FragCoord.xy+fract(T)*61.)-.5)/170.;o=vec4(c,1.);
}`;
// Yağış taneleri. Her tane kameradan kendi uzaklığında (1,4–13 m) gerçek hızıyla düşer: yağmur ~7 m/sn, kar ~1 m/sn.
// Uzaklık; boyu, hızı, bulanıklığı ve saydamlığı belirler. TUR 0 yağmur, 1 yere çarpan damla, 2 kar.
const SEG_EV = new Float32Array([[330,870,520,868],[420,938,660,938],[410,958,690,962],[592,184,722,110],[722,110,998,140],[238,802,400,722],[610,712,790,785],[135,804,222,803],[160,1205,320,1182],[1036,1130,1176,1148]].flat());
const SEG_TG = [[590,14,850,10],[870,8,1040,26],[215,196,420,150],[420,146,820,146],[300,186,680,182],[330,210,600,206],[412,101,442,99],[862,95,926,95],[480,120,790,120],[1060,50,1120,106]];   // araç görseli (1320×650) üzerinde tavan, kaput, aynalar
const TANE = { alan: ['T', 'GUN', 'LS', 'LW', 'YAG', 'KY', 'RZ', 'BAK'],
  say: (u) => [u.YAG > .01 && [0, Math.round(500 + 2100 * u.YAG)], u.YAG > .01 && u.KR < .5 && [1, Math.round(120 + 380 * u.YAG)], u.KY > .01 && [2, Math.round(500 + 2300 * u.KY)]].filter(Boolean),
  VS: `#version 300 es
precision highp float;uniform sampler2D ZM;uniform vec4 SEG[10];uniform vec2 EKR,BAK,B;uniform float T,GUN,LS,LW,YAG,KY,RZ,TUR,TG;uniform vec3 RKT;out vec2 q;out vec4 r;out vec3 s;
float h1(float n){n=fract(n*.1031+.137);n*=n+33.33;n*=n+n;return fract(n);}
vec3 isik(vec2 p){if(TG>.5)return vec3(.60,.66,.74)*mix(.13,.95,GUN)+RKT*(1.-GUN*.8)*.55*exp(-pow((p.y/B.y-.24)/.26,2.))+vec3(.5,.55,.6)*(1.-GUN)*.16*exp(-p.y/B.y*3.);float a=exp(-length(p-vec2(56.,760.))/130.)+exp(-length(p-vec2(174.,750.))/150.),b=exp(-length(p-vec2(832.,728.))/150.);
  return vec3(.60,.66,.74)*(.16+GUN*.9)+vec3(1.,.66,.34)*(a*LS+b*LW)*(1.-GUN)*.95+vec3(.9,.7,.42)*.10*LW*smoothstep(500.,1100.,p.y)*(1.-GUN);}
void main(){
  float i=float(gl_InstanceID);q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
  float a=h1(i*1.37+.5),b=h1(i*2.11+9.),c=h1(i*3.73+4.);vec2 p,e,y=vec2(0.,1.);float al;
  if(TUR==1.){                                                     // sıçrama: yere değen damlanın kısa ömürlü tacı
    float om=.13+.09*a,t=T/om+b*50.,k=floor(t),f=fract(t);float hx=h1(k*.731+i*7.3),hy=h1(k*1.317+i*3.1);
    float F;
    if(mod(i,5.)<2.){                                              // aracın, rafların ve saksıların üstüne çarpanlar
      vec4 g=SEG[int(h1(k*.377+i*2.9)*9.99)];p=mix(g.xy,g.zw,hx)+vec2(0.,(hy-.5)*10.);F=TG>.5?250.:175.;}
    else if(TG>.5){p=vec2(hx*B.x,B.y*mix(.69,1.,hy));F=mix(190.,330.,hy);if(textureLod(ZM,p/B,0.).b>.9){gl_Position=vec4(2.,2.,0.,1.);return;}}
    else{p=vec2(hx*1180.,1126.+304.*hy);F=1900./mix(11.5,6.2,hy);
      if(textureLod(ZM,p/B,0.).b<.5){gl_Position=vec4(2.,2.,0.,1.);return;}}
    e=vec2(.030,.030)*F*(.55+.6*c);p.y-=e.y*.82;al=(1.-f)*.62*(.5+.5*a)*smoothstep(0.,.25,YAG);s=vec3(f,c,a);p+=BAK*B*(hy*.6);
    r=vec4(isik(p)*1.15,al);
  }else{
    bool kar=TUR==2.;float z=1.4+11.6*pow(a,.46),F=1900./z;         // uzaktakiler çok, yakındakiler az
    float hz=kar?.75+.65*b:6.2+2.2*b,bo=B.y/F,t=T*hz/(bo*1.25)+c*40.,k=floor(t),f=fract(t);
    float hx=h1(k*.917+i*5.77);float ru=RZ*(.8+.35*sin(T*.37+1.)+.2*sin(T*.9));
    float eg=kar?ru*.62:ru*.085+.02*(b-.5);
    float yy=(f*1.25-.125)*bo;float xx=-yy*eg;if(kar)xx+=(sin(T*(1.1+b)+i)*.07+sin(T*(2.3+c*1.4)+i*2.)*.03)*(.6+RZ*.5);
    p=vec2(mix(-120.,1700.+(kar?500.:0.),hx)+xx*F,yy*F);
    y=normalize(vec2(-eg,1.));
    float boy=(kar?.0035*hz:.021*hz)*F*.5,en=(kar?.0055+.0070*c*c:.0009+.0006*c)*F;
    float bl=abs(1./z-1./10.)*(kar?15.:9.);                          // odak dışı: yakındaki tane geniş ve soluk
    float px=.62*B.y/EKR.y,g=max(en,px)+bl;
    al=kar?min(1.,en*en/(g*g)*2.1+.06)*.95:min(1.,en/g*2.1+.04)*.50;if(kar)al*=smoothstep(1.,1.25,z);
    e=vec2(g,boy+g);r=vec4(isik(p)*(kar?1.4:1.15),al*(.55+.45*b)*smoothstep(0.,.2,kar?KY:YAG));
    s=vec3(e.y/e.x,en/g,kar?1.:0.);p+=BAK*B*(.55/z*2.);
  }
  vec2 d=p+vec2(y.y,-y.x)*q.x*e.x+y*q.y*e.y;gl_Position=vec4(d.x/B.x*2.-1.,1.-d.y/B.y*2.,0.,1.);
}`,
  FS: `#version 300 es
precision highp float;in vec2 q;in vec4 r;in vec3 s;uniform float TUR;out vec4 o;
void main(){float a;
  if(TUR==1.){vec2 k=vec2(q.x,-q.y);a=0.;                          // k.y yukarı: dipte yassı halka, üstte 4 küçük damla
    float h=length(vec2(k.x,(k.y+.82)*3.2))-(.16+.62*s.x);a+=exp(-h*h*150.)*.5*(1.-s.x);
    for(int i=0;i<4;i++){float f=float(i),w=(f-1.5)*.42+(s.y-.5)*.3,yk=(1.1+.5*fract(s.z*7.+f*.37))*s.x*(1.-s.x*.95)*1.9-.82;a+=exp(-dot(k-vec2(w*s.x*1.4,yk),k-vec2(w*s.x*1.4,yk))*190.);}
  }else{float n=s.x,y=max(0.,abs(q.y)*n-(n-1.));float d=length(vec2(q.x,y));if(s.z>.5)d*=1.+.055*sin(atan(q.y,q.x)*3.+r.a*40.)+.045*sin(atan(q.y,q.x)*5.+r.a*90.);a=smoothstep(1.,mix(.0,.45,s.y),d);a*=a;if(s.z<.5)a*=smoothstep(1.,.35,abs(q.y));}
  a=clamp(a*r.a,0.,1.);o=vec4(pow(r.rgb,vec3(.4545))*a,a);}` };
// Güneş: 1 gündüz, 0 gece. Batıştan 75 dk önce alçalmaya başlar, 50 dk sonra hava tam kararır (doğuşta tersi).
// Tema elle çevrildiyse sahne ona uyar: düğmeye basınca gün gözünün önünde batar ya da doğar.
export function gunIsigi(ms = Date.now()) {
  const { dogus, batis } = window.evTema.gunes(ms), dk = 60e3, t = (a, b) => Math.max(0, Math.min(1, (ms - a) / (b - a)));
  const g = Math.min(t(dogus - 50 * dk, dogus + 75 * dk), 1 - t(batis - 75 * dk, batis + 50 * dk));
  const acik = document.documentElement.dataset.theme === 'light';
  return acik ? (g < 0.25 ? 1 : g) : (g > 0.6 ? 0 : g);
}
// Gerçek hava (status/hava, Pi 10 dk'da bir İstanbul için okur): yağmurun ve karın şiddeti, yerdeki kar, yağmurdan sonra bir saat kuruyan zemin, rüzgâr.
// Bilgi 45 dakikadan eskiyse hava bilinmiyor sayılır: kuru ve hafif rüzgârlı.
export function havaSahne(h, simdi = Date.now() / 1000) {
  if (!h || !(simdi - h.ts < 45 * 60)) return { yag: 0, ky: 0, kr: 0, isl: 0, rz: 1 };
  const kr = h.yerde > 0.004 ? Math.min(1, 0.35 + h.yerde * 9) : 0;               // yerde: kar kalınlığı (m)
  return { yag: h.yagmur ? Math.min(1, 0.35 + (h.mm || 0) * 0.5) : 0, ky: h.kar ? Math.min(1, 0.45 + (h.kar_cm || 0) * 1.6) : 0, kr: h.kar ? Math.max(0.3, kr) : kr,
    isl: h.yagmur ? 1 : h.kar || kr ? 0.6 : h.islak ? Math.max(0, 1 - (simdi - h.islak) / 3600) : 0,
    rz: Math.max(0.6, Math.min(1.9, 0.6 + (h.ruz || 0) / 30)) };
}
const ev = { srj: 0, sarj: false, g: null, bx: 0, tut: null, hava: null, yag: 0, ky: 0, kr: 0, isl: 0, rz: 1 };
let E = null;
export function evTak(yer, sarj, hava) {
  ev.sarj = sarj; ev.hava = hava;
  if (!E) {
    E = new Sahne('ps-canli', EV, () => ({ D: 'img/ev-gunduz.webp', N: 'img/ev-sahne.webp', BD: 'img/canli/bos-gunduz.webp', BN: 'img/canli/bos-gece.webp', KD: 'img/canli/kablo-gunduz.webp', KN: 'img/canli/kablo-gece.webp', K1: 'img/canli/kat.webp', K2: 'img/canli/kat2.webp', K3: 'img/canli/kar.webp', Z: 'img/canli/bolge.webp', Y: 'img/canli/yol.webp' }), TANE);
    E.adim = (d) => {
      const hr = motionOK(); if (hr) E.T += d;
      const h = gunIsigi(); ev.g = ev.g == null || !hr ? h : Math.abs(h - ev.g) < 0.002 ? h : ev.g + Math.sign(h - ev.g) * Math.min(Math.abs(h - ev.g), d * 0.34);
      ev.srj = d && hr ? YUMUSAK(ev.srj, ev.sarj ? 1 : 0, d, 2) : ev.sarj ? 1 : 0; if (!ev.tut) ev.bx *= Math.exp(-d * 1.6);
      const w = havaSahne(ev.hava), ge = d && hr && (ev.belli || !ev.hava); if (ev.hava) ev.belli = true;   // ilk bilgi hemen yerleşir, sonraki değişimler yavaşça
      for (const [k, hiz] of [['yag', .8], ['ky', .8], ['kr', .25], ['isl', w.isl > ev.isl ? .5 : .15], ['rz', .4]]) ev[k] = ge ? YUMUSAK(ev[k], w[k], d, hiz) : w[k];
      const T = E.T, g = ev.g;
      return { T, BO: [1180, 1430], SEG: () => SEG_EV, GUN: g, LS: aralik(.34, .26, g), LW: aralik(.30, .22, g), LP: aralik(.24, .12, g), YAG: ev.yag, KY: ev.ky, KR: ev.kr, ISL: ev.isl, SRJ: ev.srj, RZ: ev.rz, KRT: acikMi() ? 0 : .34, FAR: ((T / 17 + .1) % 1) * 1.3, BAK: [ev.bx * .034 + .0035 * Math.sin(T * .23), .002 * Math.sin(T * .31)] };
    };
    const cv = E.cv, birak = () => { ev.tut = null; };               // parmakla sağa sola: yakındaki saksılar duvardan ayrı kayar
    cv.addEventListener('pointerdown', (e) => { ev.tut = [e.clientX, ev.bx]; });
    cv.addEventListener('pointermove', (e) => { if (ev.tut) ev.bx = Math.max(-1, Math.min(1, ev.tut[1] + (e.clientX - ev.tut[0]) / 160)); });
    for (const a of ['pointerup', 'pointercancel', 'pointerleave']) cv.addEventListener(a, birak);
  }
  E.tak(yer);
}
export const havaVer = (h) => { ev.hava = h; };
export const evGuncelle = (sarj, hava) => { ev.sarj = sarj; ev.hava = hava; };

// ---------------------------------------------------------------- Togg: cam rakam
const CAM = `#version 300 es
precision highp float;in vec2 v;out vec4 o;uniform sampler2D C,M,R,AK;uniform float T,SOC,SRJ,ACK,YAG,KY,KR,ISL;uniform vec3 RK;uniform vec2 ORG,EKR;uniform float KT,ZM,ARAC;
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
// boyanın ve camın üstünde boncuk boncuk su: xy eğim, z doluluk
vec3 boncuk(vec2 p,float olc,float esik,float t){p/=olc;vec2 h=floor(p);vec3 o=vec3(0.);
  for(int i=0;i<4;i++){vec2 k=h+vec2(i&1,i>>1)-.5+.0;k=floor(p-.5)+vec2(i&1,i>>1);float r=h2(k+olc),r2=h2(k*1.7+3.);if(r<esik)continue;
    vec2 m=k+.5+(vec2(r2,h2(k+9.))-.5)*.6,d=p-m;d.y*=.86;float R0=(.16+.30*fract(r*17.))*smoothstep(0.,.12,fract(t*.045+r2*3.));float l=length(d)/R0;
    if(l<1.){o=vec3(d/R0,1.-smoothstep(.72,1.,l));}}return o;}
// Aracın zemindeki aynası (araç resmi pikseliyle): her sütun, o yüzeyin yere indiği çizgiden çevrilir; ön yüz ile yan yüzün çizgisi ön köşede birleşir
float yer(float x){return x<650.?532.+(x-178.)*.0502:545.-.1639*(x-715.);}
vec4 ayna(vec2 q,float buz){float g=yer(q.x),uz=q.x<830.?517.-.1245*(q.x-305.):452.+.038*(q.x-830.),h=max(0.,q.y-g);vec4 t=vec4(0.);
  for(int i=0;i<7;i++){float k=(float(i)-3.)/3.,w=exp(-k*k*1.5);vec2 s=vec2(q.x+(h2(q+float(i))-.5)*(1.+h*.05)*buz,2.*g-q.y+k*(1.+h*.13)*buz);vec4 r=vec4(0.);
    if(s.x>2.&&s.x<1318.&&s.y>2.&&s.y<600.){r=textureLod(C,s/vec2(1320.,650.),min(3.5,h*.022*buz));r.rgb=L(r.rgb)*r.a;}
    float alt=smoothstep(168.,182.,s.x)*smoothstep(1200.,1188.,s.x)*smoothstep(418.,428.,s.y);r.a=max(r.a,alt);t+=r*w;}          // gövdenin altı: karanlık
  t/=4.166;return t*smoothstep(uz-5.,uz+7.,q.y);}
// ORG/KT: aracın ekrandaki yeri; ZM: araç gelirken kameranın yaklaşması (kaçış noktasından); ARAC: araç sahnede mi
void main(){vec2 p=(v*EKR-ORG)/KT+vec2(-36.,165.),pe=p;p=vec2(181.05,247.2)+(p-vec2(181.05,247.2))/ZM;rk2=mix(RK,vec3(1.),.30);vec3 c;
  vec2 cu=(pe-vec2(-36.,165.))/vec2(440.,216.67),cz=(p-vec2(-36.,165.))/vec2(440.,216.67);float ic=step(0.,cu.x)*step(cu.x,1.)*step(0.,cu.y)*step(cu.y,1.)*ARAC;vec4 a=texture(C,cu);a.a*=ic*smoothstep(.02,.06,a.a);vec3 m=texture(M,cu).rgb*ic;
  if(p.y<DIP)c=hale(p,0.);
  else{float q=p.y-DIP,d=3087.*.987/max(1.,(p.y-165.)/216.67*533.8-205.6),mx=(cz.x-.4933)*1054./3087.*d;
    // cilalı beton: uzaklaştıkça yayılan yansıma
    float yr=fb(vec2(mx*3.,d*1.6)),in1=ns(vec2(mx*40.,d*18.));vec3 y=vec3(0.);float tp=0.;
    for(int i=0;i<9;i++){float k=(float(i)-4.)/4.,w=exp(-k*k*1.6);vec2 s=vec2(p.x+(yr-.5)*5.+(h2(p+float(i))-.5)*(2.+q*.06),DIP-q*(1.02+k*.16)-k*(3.+q*.10));y+=hale(vec2(s.x,max(s.y,3.)),1.)*w;tp+=w;}y/=tp;
    vec4 ay=ayna(cu*vec2(1320.,650.),mix(1.,.45,ISL))*ARAC;y=y*(1.-ay.a)+ay.rgb*mix(.62,1.,ACK);float gl=texture(AK,cu).b*ic;y*=1.-.85*smoothstep(.1,.9,gl);
    float fre=mix(.85,.42,clamp(q/133.,0.,1.))*(.72+.5*yr);vec2 dr=abs(fract(vec2(mx,d)/1.2+.37)-.5)*1.2;float dz=smoothstep(.0,.010,min(.6-dr.x,(.6-dr.y)*.5));
    vec3 zb=mix(vec3(.012,.014,.018),vec3(.62,.63,.65),ACK)*(.8+.4*yr)*exp(-4.4*gl)*(1.-.34*ACK*ay.a*smoothstep(150.,30.,cu.y*650.-yer(cu.x*1320.)));
    c=zb*(1.+.8*in1*.2)+y*fre*mix(1.,.75,ACK)+RK*.05*exp(-q/50.)*(1.-gl);c*=mix(.72,1.,dz);
    // aracın altında toplanan ışık
  }
  float dk=exp(-abs(p.y-DIP)/3.);c*=1.-.35*dk;
  vec3 ak=texture(AK,cu).rgb*ic;
  if(p.y>=DIP){                                                    // ıslak zemin parlar, halkalar yayılır; karda zemin örtülür, aracın altı açık kalır
    float q=p.y-DIP;c*=mix(1.,.82,ISL);
    if(YAG>.01){for(int i=0;i<2;i++){vec2 g=vec2(p.x,q*2.6)/(17.+float(i)*9.)+float(i)*3.7,h=floor(g),f=fract(g)-.5;float r=h2(h+float(i)*9.),t=fract(T*(1.7+r)+r*7.);f-=(vec2(h2(h+3.),h2(h+5.))-.5)*.45;float w=length(f)-t*.33;c+=(RK*.5+mix(.05,.35,ACK))*exp(-w*w*700.)*(1.-t)*step(.4,r)*YAG*.5*(1.-ak.b);}}
    if(KR>.005){float pr=1./max(.10,(q+16.)/150.);vec2 zq=vec2((p.x-195.)*pr,pr*330.);float gn=fb(zq/30.)*.6+fb(zq/110.+3.)*.4,zk=smoothstep(0.,.3,KR*1.5-gn*.85-.05)*(1.-ak.b*.93);
      float eg=fb(zq/30.+vec2(.05,0.))-fb(zq/30.-vec2(.05,0.));vec3 isi=mix(vec3(.060,.068,.082)*smoothstep(150.,0.,q)+.030+RK*.30*exp(-q/46.),vec3(.80,.83,.88),ACK);
      float gol=smoothstep(.0,.5,texture(AK,cu-vec2(.0,.035)).b*ic);c=mix(c,isi*(.9+eg*.9)*(1.-gol*.45),zk*.96);}
  }
  // araç: arkadaki ışık yalnız kenarını ince çizer (rakam araçtan görünmez), zeminden alta vurur
  vec3 ar=L(a.rgb);vec3 isk=RK;float gc=.60+.4*SOC/100.;
  float gv=m.g;vec3 k=ar*mix(.52+.20*smoothstep(330.,190.,p.y),1.,ACK);
  k+=isk*pow(m.r,1.6)*smoothstep(270.,205.,p.y)*exp(-pow((p.x-215.)/130.,2.))*gc*.26*(1.-ACK*.7);
  float lum=dot(ar,vec3(.3,.55,.15));
  k+=isk*gv*(lum*.55+.0008)*smoothstep(300.,372.,p.y)*.5*(1.-ACK*.6);                                         // zeminden seken
  float ph=fract(T*.085)*2.6-.5,bn=exp(-pow((cu.x*.95+m.b*.55-ph)/.050,2.))+.45*exp(-pow((cu.x*.95+m.b*.55-ph+.13)/.022,2.));
  k+=(ar*2.6+vec3(.012))*bn*gv*smoothstep(.02,.16,m.b)*(.75-.45*ACK);                                                // tavandaki ışık şeridi kaportada gezer
  float sul=ISL*(1.-smoothstep(.05,.3,KR));if(sul>.01&&ak.g>.05){                                             // su boncukları ve kapıdan, camdan süzülen yollar
    vec2 bp=cu*vec2(440.,216.67);float ya=smoothstep(64.,50.,bp.y)+.35;
    vec3 b1=boncuk(bp,4.4,1.-.55*ya,T),b2=boncuk(bp+7.,2.3,1.-.75*ya,T);if(b2.z>b1.z)b1=b2*vec3(1.,1.,.8);
    float sx=floor(bp.x/5.),sr=h2(vec2(sx,4.)),sy=bp.y/216.67*1.3-T*(.05+.09*sr)+sr*9.,sf=fract(sy),sxm=(fract(bp.x/5.)-.5)+(ns(vec2(bp.y*.13,sx))-.5)*.5;
    float yol=step(.82,sr)*exp(-sxm*sxm*130.)*smoothstep(0.,.9,sf)*smoothstep(1.,.985,sf)*smoothstep(50.,70.,bp.y)*YAG;
    vec3 kr=L(textureLod(C,cu-b1.xy*.012,1.).rgb)*mix(.85,1.15,ACK);float pn=pow(max(0.,1.-length(b1.xy-vec2(-.28,-.42))*2.6),2.),alt=smoothstep(.0,.9,b1.y)*.6;
    vec3 su=kr*(.50+alt*1.5)+mix(vec3(.55,.62,.70)*.42,vec3(1.),ACK)*pn+isk*.10*alt;float w=ak.g*sul;k=mix(k,su,b1.z*w*.85);k+=(mix(vec3(.07,.08,.09),vec3(.20),ACK)+ar*.55)*yol*w;
    k*=1.-.10*w*(1.-b1.z);}
  float al=a.a;c=c*(1.-al)+k*al;
  if(KR>.005){                                                     // aracın üstünde biriken kar: kenarı kabarık, üstü ışık alır
    float kp=smoothstep(.90-KR*.95,1.02-KR*.95,ak.r);if(kp>.002){
      float ust=textureLod(AK,cu+vec2(0.,.016),1.).r-textureLod(AK,cu-vec2(0.,.016),1.).r,yn=textureLod(AK,cu+vec2(.007,0.),1.).r-textureLod(AK,cu-vec2(.007,0.),1.).r;
      float dk=dot(L(textureLod(C,cu,3.5).rgb),vec3(.4,.4,.2));float sg=.74+ust*.60-yn*.20+clamp(dk*1.3,0.,.22)+(fb(cu*vec2(440.,216.)/9.)-.5)*.42+(ns(cu*vec2(440.,216.)*1.3)-.5)*.16;sg-=.20*smoothstep(.0,.5,texture(AK,cu-vec2(0.,.05)).r-ak.r*.2)*smoothstep(.22,.42,cu.y);
      vec3 isi=mix(vec3(.50,.53,.58)*(.50+.50*smoothstep(330.,170.,p.y))+RK*exp(-pow((p.x-215.)/130.,2.))*gc*.10,vec3(.86,.89,.94),ACK);
      c=mix(c,isi*clamp(sg,.35,1.25),kp);}}
  
  c+=isk*SRJ*(1.-KR*.6)*exp(-length((p-vec2(352.,232.))*vec2(1.,1.2))/7.)*(.16+.10*sin(T*2.2));                          // arka çamurluktaki şarj kapağı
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
const tg = { soc: 0, hedef: 0, yazi: null, tema: null, rk: null, srj: 0, durum: 'normal', yag: 0, ky: 0, kr: 0, isl: 0 };
let C = null, yerKutu = null;
const acikMi = () => document.documentElement.dataset.theme === 'light';
const aracResmi = () => `img/canli/arac${acikMi() ? '-g' : ''}.webp`;
// yer: .sahne · soc: araçtan gelen yüzde · durum: normal | sarj | az · zum(): açılışta kameranın uzaklığı
export function camTak(yer, soc, durum, zum) {
  camGuncelle(soc, durum); tg.zum = zum;
  if (!C) {
    C = new Sahne('sh-canli', CAM, () => { tg.yazi = Math.round(tg.hedef); tg.tema = acikMi(); tg.soc = tg.hedef; return { C: aracResmi(), M: 'img/canli/arac_m.webp', AK: 'img/canli/arac-kar.webp', R: yaziHazir().then(() => rakam(tg.yazi)) }; }, TANE);
    C.adim = (d) => {
      const hr = motionOK(); if (hr) C.T += d;
      if (tg.tema !== acikMi()) { const a = tg.tema = acikMi(); resimAl(aracResmi()).then((im) => { if (C.hazir && a === acikMi()) C.yukle('C', im); }, () => {}); }
      if (tg.yazi !== Math.round(tg.hedef)) { tg.yazi = Math.round(tg.hedef); C.yukle('R', rakam(tg.yazi)); }
      const s = d && hr, h = RENK[tg.durum]; tg.soc = s ? YUMUSAK(tg.soc, tg.hedef, d, 1.5) : tg.hedef; tg.srj = s ? YUMUSAK(tg.srj, tg.durum === 'sarj' ? 1 : 0, d, 2) : +(tg.durum === 'sarj');
      tg.rk = tg.rk && s ? tg.rk.map((x, i) => YUMUSAK(x, h[i], d, 2)) : h;
      const k = C.cv.parentElement?.querySelector('.sh-araba');
      const b = k?.offsetWidth ? `${Math.round(k.offsetTop + k.offsetHeight + 74)}px` : ''; if (b && C.cv.style.height !== b) { C.cv.style.height = b; C.boy(); C.gl.viewport(0, 0, C.cv.width, C.cv.height); }
      if (k && k.offsetWidth) yerKutu = { ORG: [k.offsetLeft - k.offsetWidth * .15385, k.offsetTop - k.offsetHeight * .01476], KT: (k.offsetWidth * 1.26923) / 440, ARAC: k.classList.contains('geliyor') && !k.classList.contains('indi') ? 0 : 1 };
      const w = havaSahne(ev.hava), ge = s && (tg.belli || !ev.hava); if (ev.hava) tg.belli = true;
      for (const [k, hiz] of [['yag', .8], ['ky', .8], ['kr', .25], ['isl', w.isl > tg.isl ? .5 : .15]]) tg[k] = ge ? YUMUSAK(tg[k], w[k], d, hiz) : w[k];
      const en = C.cv.clientWidth, bb = 1180 / en, segler = () => new Float32Array(SEG_TG.flatMap((q) => q.map((x, i) => (yerKutu.ORG[i & 1] + (x / 3) * yerKutu.KT) * bb)));
      return { YAG: tg.yag, KY: tg.ky, KR: tg.kr, ISL: tg.isl, GUN: tg.tema ? 1 : 0, LS: 0, LW: 0, RZ: w.rz * .55, BAK: [0, 0], BO: [1180, C.cv.clientHeight * bb], SEG: segler, T: C.T, SOC: tg.soc, SRJ: tg.srj, ACK: tg.tema ? 1 : 0, RK: tg.rk, EKR: [C.cv.clientWidth, C.cv.clientHeight], ZM: tg.zum(), ...yerKutu };
    };
  }
  C.tak(yer);
}
export function camGuncelle(soc, durum) { tg.hedef = Math.max(0, Math.min(100, soc)); tg.durum = durum; }
