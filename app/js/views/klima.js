// Togg klima ekranı: gerçek kabin görünümü (WebGL), uzaktan çalıştırma, "çıkışta hazır olsun" ve ayarları.
// Komutu Pi gönderir, ekran aracın kendi bildirdiği durumu gösterir (klima/…, collector/klima.py).
import { kabinGorsel, store } from '../data.js';
import { hm, motionOK, toast } from '../ui.js';

const FS = `precision highp float;varying vec2 v;uniform sampler2D A,M,I;uniform float T,G,K,F,YAW,PIT,B;
float h2(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){return ns(p)*.55+ns(p*2.1+7.)*.3+ns(p*4.3+3.)*.15;}
void main(){vec2 s=vec2(v.x*390.,(1.-v.y)*B);
 vec3 r=normalize(vec3(s.x-195.,-(s.y-205.),325.));float cp=cos(PIT),sp=sin(PIT);r=vec3(r.x,r.y*cp+r.z*sp,r.z*cp-r.y*sp);
 float yaw=atan(r.x,r.z)+YAW,pit=asin(r.y);vec2 t=vec2(yaw/3.14159265+.5,(.7853982-pit)/1.8325957);
 vec3 a=pow(texture2D(A,t).rgb,vec3(2.2)),m=texture2D(M,t).rgb,is=texture2D(I,t).rgb;
 float L=dot(a,vec3(.25,.6,.15));
 vec3 r1=mix(vec3(1.,.33,.07),vec3(.07,.40,1.),K),r2=mix(vec3(1.,.72,.42),vec3(.60,.84,1.),K);
 // gece: açık yüzeyler bastırılır, doku kalır
 vec3 n=a/(1.+L*2.6)*vec3(.30,.335,.40);n*=mix(1.,.42,smoothstep(.10,.55,pit));
 // ön cam: alaca karanlık
 float uf=clamp((pit+.02)/.42,0.,1.);vec3 gok=mix(vec3(.050,.072,.115),vec3(.007,.010,.018),pow(uf,.62));gok+=vec3(.05,.035,.03)*exp(-uf*9.)*(.7+.3*sin(yaw*2.+.6));
 n=mix(n,gok,smoothstep(.25,.9,m.r));
 n=mix(n,mix(vec3(L),a,.55)*vec3(.36,.38,.42),m.b*.85);                                       // ekranlar kendi ışığında
 // ışık ortadan kapılara doğru yayılır
 float yol=smoothstep(F*1.25,F*1.25-.35,abs(yaw)),gu=G*yol*(.94+.06*sin(T*1.3)),ic=(1.-m.r)*(1.-m.b*.7);
 float ak=.82+.36*fb(vec2(abs(yaw)*5.-T*.55,pit*3.));
 float du=L/(L+.10);
 vec3 c=n;
 c+=r1*(a*2.6+du*.055)*is.g*gu*ic;
 c+=mix(r1,r2,.25)*(a*3.0+du*.10)*is.r*gu*ic;
 c+=mix(r1,r2,smoothstep(.15,.9,L)*.85)*m.g*(.05+L*.95/(1.+L*1.5))*gu*ak;
 c+=r2*is.b*(a*4.2+.002)*gu*(.55+.9*fb(vec2(yaw*9.,pit*16.+T*.9)));
 // camdaki yansıma ve ince parıltı
 c+=r1*.050*exp(-pow((pit-.0)/.085,2.))*m.r*gu;
 c=c/(1.+c*.35);c=pow(c,vec3(.4545));
 float vg=smoothstep(1.25,.35,length((s-vec2(195.,300.))/vec2(330.,420.)));c*=.55+.45*vg;
 c+=(h2(gl_FragCoord.xy+fract(T)*61.)-.5)/150.;gl_FragColor=vec4(c,1.);}`;
const SN = { is: [0, 18, 1, '°'], ih: [16, 28, 1, '°'], ss: [22, 38, 1, '°'], sh: [16, 28, 1, '°'], dk: [5, 15, 1, ' dk'], pl: [10, 60, 5, ''] };   // en az, en çok, adım (Pi'dekiyle aynı: klima.py SINIR)
const ILK = { is: 12, ih: 21, ss: 28, sh: 22, dk: 10, pl: 20, sa: '07:55' };
const RENK = ['#aab4c2', '#ff8a3d', '#5aa9ff'], AD = ['Kapalı', 'Isıtıyor', 'Soğutuyor'], SURE = 15 * 60;
const SONUC = { acildi: 'çalıştı', basladi: 'başlatıldı', gerekmedi: 'hava uygundu, çalışmadı', acilmadi: 'açılmadı', batarya: 'batarya düşüktü, açılmadı', zaten_acik: 'zaten açıktı', yolda: 'araç yoldaydı, çalışmadı' };

// ---- veri
export function klimaAyar() {
  const o = store.raw?.settings?.klima || {}, a = { ...ILK };
  for (const k in SN) if (Number.isFinite(o[k]) && o[k] >= SN[k][0] && o[k] <= SN[k][1]) a[k] = o[k];
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(o.sa)) a.sa = o.sa;
  return a;
}
const gunler = () => Object.values(store.raw?.settings?.klima?.gun || []).filter((g) => g >= 1 && g <= 7);
const kosul = (d, a) => (d == null ? 0 : d < a.is ? 1 : d > a.ss ? 2 : 0);
let yerel = null;                                                    // dokunuştan Pi'nin yanıtına kadar {mod, hedef, ts}
export function klimaDurum() {
  const k = store.raw?.klima || {}, g = store.raw?.arac || {};
  const kz = Date.parse(k.zaman || '') / 1000 || 0, son = kz > (g.zaman || 0) ? { ic: k.ic, dis: k.dis, zaman: kz } : { ic: g.ic, dis: g.dis, zaman: g.zaman };
  const suren = k.durum === 'aciliyor' || k.durum === 'kapaniyor';
  if (yerel && suren) yerel.gorulen = true;                          // Pi devraldı: bundan sonrası onun bildirdiği
  if (yerel && (Date.now() - yerel.ts > 30e3 || yerel.gorulen && !suren)) yerel = null;
  const is = k.durum === 'aciliyor' ? { ac: true, mod: k.istek_mod || 1, hedef: k.istek_hedef } : k.durum === 'kapaniyor' ? { ac: false } : yerel ? { ac: !!yerel.mod, mod: yerel.mod, hedef: yerel.hedef } : null;
  const mod = is ? (is.ac ? is.mod : 0) : k.acik ? k.mod || 1 : 0;
  return { acik: !!k.acik, bekliyor: !!is, mod, isik: k.acik ? k.mod || 1 : 0, hedef: is?.hedef ?? (k.acik ? k.hedef : null), not: is ? null : k.not,
    kalan: k.acik && k.bas ? Math.ceil((k.bas + SURE - Date.now() / 1000) / 60) : null, oto: k.oto, ...son,
    ad: is ? (is.ac ? (k.acik ? 'Ayarlanıyor' : 'Açılıyor') : 'Kapanıyor') : AD[mod] };
}
// Togg sekmesindeki satır
export function klimaKart() {
  const d = klimaDurum(), sag = d.bekliyor ? 'birkaç dakika sürebilir' : d.acik ? `hedef ${Math.round(d.hedef ?? 21)}°${d.kalan > 0 ? ` · ${d.kalan} dk kaldı` : ''}` : d.ic != null ? `kabin ${Math.round(d.ic)}°` : '';
  return `<button class="kl-kart${d.mod || d.bekliyor ? ' acik' : ''}" data-klima style="--r:${RENK[d.mod]}"><svg viewBox="0 0 24 24" aria-hidden="true">${IKON.fan}</svg><span><b>Klima</b><small>${d.ad}${sag ? ` · ${sag}` : ''}</small></span><svg class="ok" viewBox="0 0 24 24" aria-hidden="true"><path ${CZ} d="m9 6 6 6-6 6"/></svg></button>`;
}

// ---- çizim parçaları
const CZ = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
const IKON = {
  eksi: `<path ${CZ} d="M6 12h12"/>`, arti: `<path ${CZ} d="M12 6v12M6 12h12"/>`, guc: `<path ${CZ} d="M12 3.5v8M7.2 6.6a7 7 0 1 0 9.6 0"/>`, geri: `<path ${CZ} d="m15 5-7 7 7 7"/>`,
  alev: '<path fill="currentColor" d="M12 2c1.2 4 6 6 6 11.5a6 6 0 0 1-12 0c0-2.8 1.5-4.6 2.8-5.8.2 1.9 1 3 2.3 3.5.4-3.6-.6-6.4.9-9.2z"/>',
  kar: `<path ${CZ} d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5l2.5 2 2.5-2M9.5 19.5l2.5-2 2.5 2"/>`,
  surgu: `<path ${CZ} d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle ${CZ} cx="16" cy="7" r="2.6"/><circle ${CZ} cx="8" cy="17" r="2.6"/>`,
  fan: `<path ${CZ} d="M3 9h11a2.75 2.75 0 1 0-2.6-3.6M3 13h15a2.75 2.75 0 1 1-2.6 3.6M3 17h7.5a2.2 2.2 0 1 1-2 3"/>`,
};
const ik = (ad) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">${IKON[ad]}</svg>`;
const satir = (k, ad, alt) => `<div class="sr"><span>${ad}<small>${alt}</small></span><div class="ad"><button class="kd-btn" data-k="${k}" data-y="-1" aria-label="${ad}: azalt">${ik('eksi')}</button><b data-d="${k}"></b><button class="kd-btn" data-k="${k}" data-y="1" aria-label="${ad}: artır">${ik('arti')}</button></div></div>`;
const HTML = `<canvas></canvas>
<header><button class="geri" aria-label="Geri">${ik('geri')}<span>Klima</span></button><em role="status"><i class="nk"></i><span data-e="du"></span></em></header>
<div class="buy"><div><b><span data-e="kab"></span><sup data-e="der">°</sup></b><span data-e="alt" class="alty"></span></div><div class="dis"><b data-e="dis"></b><span>Dışarı</span></div></div>
<div class="alt"><div class="hd"><button class="kd-btn" data-h="-1" aria-label="Hedefi azalt">${ik('eksi')}</button><div><strong><span data-e="hed"></span><sup>°</sup></strong><span>Hedef</span></div><button class="kd-btn" data-h="1" aria-label="Hedefi artır">${ik('arti')}</button></div>
<div class="olc" aria-hidden="true"><i></i><u></u><s></s></div>
<div class="sec ikonlu" data-e="mod">${[['guc', 'Kapalı'], ['alev', 'Isıt'], ['kar', 'Soğut']].map(([i, a], n) => `<button data-mod="${n}">${ik(i)}${a}</button>`).join('')}</div>
<div class="pl"><div><span>Çıkışta hazır olsun</span><small data-e="ks"></small></div><button class="ayb" aria-label="Klima ayarları"><span data-e="cs"></span>${ik('surgu')}</button></div>
<div class="sec gun" style="--r:#3ecf8e">${['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'].map((g, i) => `<button data-gun="${i + 1}">${g}</button>`).join('')}</div></div>
<div class="kl-ay"><i class="tut"></i><h2>Klima ayarları</h2>
<h3 style="--g:#ff8a3d">${ik('alev')}Isıtma</h3>${satir('is', 'Dışarısı bunun altındaysa', 'Isıtma çalışır')}${satir('ih', 'Kabin hedefi', 'Isıtırken')}
<h3 style="--g:#5aa9ff">${ik('kar')}Soğutma</h3>${satir('ss', 'Dışarısı bunun üstündeyse', 'Soğutma çalışır')}${satir('sh', 'Kabin hedefi', 'Soğuturken')}
<h3 style="--g:#3ecf8e">${ik('guc')}Çıkış</h3><div class="sr"><span>Çıkış saati<small>Seçili günlerde</small></span><input type="time" class="sa" aria-label="Çıkış saati" required></div>${satir('dk', 'Ne kadar önce başlasın', 'Araç en çok 15 dakika çalıştırır')}${satir('pl', 'Batarya en az', 'Altındaysa klima açılmaz')}
<div class="sec kyd"><button class="vz">Vazgeç</button><button class="ky s">Kaydet</button></div></div>`;

// ---- ekran (bir kez kurulur; sayfa yenilense de sahne baştan başlamaz)
let el = null, hed = null, elle = false, TS = null, gonderT = null, G = 0, R = 1, F = 0, T = 4, Y = 0, P = 0, Yh = 0, Ph = 0, sk = 0, tut = null, z0 = 0, doner = false, kal = 1, yav = 0, B = 776, gl = null, U = null, hazir = false;
const $ = (s) => el.querySelector(s), E = (ad) => el.querySelector(`[data-e="${ad}"]`);
const metin = (ad, v) => { const e = E(ad); if (e.textContent !== v) e.textContent = v; };
const zamanYaz = (z) => { if (!z) return 'Kabin sıcaklığı'; const d = new Date(z * 1000), b = new Date(); const gun = d.toDateString() === b.toDateString() ? '' : `${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} `; return Date.now() / 1000 - z < 180 ? 'Kabin sıcaklığı' : `Kabin · ${gun}${hm(z)} ölçümü`; };

function yaz() {
  if (!el) return;
  const d = klimaDurum(), a = klimaAyar(), g = gunler();
  if (!elle || d.hedef != null && d.hedef === hed) { elle = false; hed = Math.round(d.hedef ?? (kosul(d.dis, a) === 2 ? a.sh : a.ih)); }
  el.style.setProperty('--r', RENK[d.mod]); el.classList.toggle('bekler', d.bekliyor);
  metin('du', d.ad + (d.bekliyor ? '…' : '')); metin('kab', d.ic == null ? '–' : String(Math.round(d.ic))); metin('der', d.ic == null ? '' : '°'); metin('dis', d.dis == null ? '–' : `${Math.round(d.dis)}°`); metin('hed', String(hed));
  metin('alt', d.bekliyor ? 'Birkaç dakika sürebilir' : d.not || (d.acik ? (d.kalan > 0 ? `${d.kalan} dakika sonra kapanır` : 'Kapanmak üzere') : zamanYaz(d.zaman)));
  const x = (v) => Math.max(0, Math.min(100, (v / 40) * 100)), ic = d.ic ?? hed, i = $('.olc i');
  i.style.left = `${x(Math.min(ic, hed))}%`; i.style.width = `${x(Math.max(ic, hed)) - x(Math.min(ic, hed))}%`; i.style.opacity = d.mod ? 1 : 0.28;
  $('.olc u').style.left = `${x(ic)}%`; $('.olc s').style.left = `${x(hed)}%`;
  el.querySelectorAll('[data-mod]').forEach((b) => { const s = Number(b.dataset.mod) === d.mod; b.classList.toggle('s', s); b.setAttribute('aria-pressed', s); });
  el.querySelectorAll('[data-gun]').forEach((b) => { const s = g.includes(Number(b.dataset.gun)); b.classList.toggle('s', s); b.setAttribute('aria-pressed', s); });
  const o = d.oto, taze = o && Date.now() / 1000 - o.ts < 12 * 3600 && SONUC[o.sonuc], m = taze ? ({ acildi: 1, basladi: 1, acilmadi: 3, batarya: 3 }[o.sonuc] || 0) : 0;
  metin('ks', !g.length ? 'Gün seçersen kendiliğinden çalışır' : taze ? `${o.cikis.slice(11, 16)} için ${SONUC[o.sonuc]}` : `${a.is}° altı ısıtır, ${a.ss}° üstü soğutur`);
  E('ks').style.setProperty('--kr', ['#8f9bab', '#3ecf8e', '', '#ff6b6b'][m]); metin('cs', a.sa);
}

async function gonder(mod) {
  clearTimeout(gonderT);
  const a = klimaAyar(), d = klimaDurum();
  if (!mod && !d.acik && !d.bekliyor) return;
  if (mod && !elle && !(d.acik && d.mod === mod)) hed = mod === 2 ? a.sh : a.ih;
  const benim = yerel = { mod, hedef: hed, ts: Date.now() };
  yaz();
  let r;
  try { r = await store.command('klima', mod ? `ac:${hed}:${mod}` : 'kapat'); } catch { r = { ok: false, msg: 'İstek gönderilemedi, internete bak' }; }
  if (!r.ok) { if (yerel === benim) { yerel = null; elle = false; } toast(r.msg || 'Olmadı', 4500); }
  yaz();
}

// ---- ayarlar penceresi
const ayYaz = () => {
  for (const k in SN) { $(`[data-d="${k}"]`).textContent = k === 'pl' ? `%${TS[k]}` : TS[k] + SN[k][3]; el.querySelectorAll(`[data-k="${k}"]`).forEach((b) => { b.disabled = b.dataset.y < 0 ? TS[k] <= SN[k][0] : TS[k] >= SN[k][1]; }); }
  if ($('.sa').value !== TS.sa) $('.sa').value = TS.sa;
  const A = klimaAyar(); $('.ky').disabled = !TS.sa || Object.keys(ILK).every((k) => TS[k] === A[k]);
};
const ayAc = (ac) => { if (ac) { TS = klimaAyar(); ayYaz(); $('.kl-ay').scrollTop = 0; } else document.activeElement?.blur?.(); el.classList.toggle('ayar', ac); };
async function kaydet() {
  $('.ky').disabled = true;
  try { await store.patch('settings/klima', { ...TS }); elle = false; ayAc(false); toast('Klima ayarları kaydedildi'); } catch { toast('Kaydedilemedi, internete bak', 4000); ayYaz(); }
  yaz();
}

function kur() {
  el = document.createElement('section'); el.className = 'klima'; el.innerHTML = HTML;
  const cv = $('canvas');
  cv.addEventListener('pointerdown', (e) => { tut = [e.clientX, e.clientY, Yh, Ph, 0]; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => { if (!tut) return; tut[4] = Math.max(tut[4], Math.abs(e.clientX - tut[0]) + Math.abs(e.clientY - tut[1])); Yh = Math.max(-0.62, Math.min(0.62, tut[2] - (e.clientX - tut[0]) / 300)); Ph = Math.max(-0.16, Math.min(0.1, tut[3] + (e.clientY - tut[1]) / 420)); sk = T; });
  const birak = () => { if (tut && tut[4] < 8 && el.classList.contains('ayar')) ayAc(false); tut = null; sk = T; };
  cv.addEventListener('pointerup', birak); cv.addEventListener('pointercancel', birak);
  cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); hazir = false; }); cv.addEventListener('webglcontextrestored', gorselKur);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const s = b.dataset;
    if (b.classList.contains('geri')) location.replace('#togg');
    else if (s.mod) { const m = Number(s.mod), d = klimaDurum(); if (m !== d.mod || d.acik && !d.bekliyor && m && elle) gonder(m); }
    else if (s.h) { const y = Math.max(16, Math.min(28, hed + Number(s.h))); if (y === hed) return; hed = y; elle = true; yaz(); clearTimeout(gonderT); const d = klimaDurum(); if (d.acik && d.mod) gonderT = setTimeout(() => gonder(d.mod), 1800); }
    else if (s.gun) { const g = new Set(gunler()), n = Number(s.gun); g.has(n) ? g.delete(n) : g.add(n); store.patch('settings/klima', { gun: [...g].sort() }).catch(() => toast('Kaydedilemedi, internete bak', 4000)).finally(yaz); yaz(); }
    else if (b.classList.contains('ayb')) ayAc(true);
    else if (b.classList.contains('vz')) ayAc(false);
    else if (b.classList.contains('ky')) kaydet();
    else if (s.k) { const k = s.k; TS[k] = Math.max(SN[k][0], Math.min(SN[k][1], TS[k] + SN[k][2] * s.y)); ayYaz(); }
  });
  $('.sa').addEventListener('input', (e) => { TS.sa = e.target.value; ayYaz(); });
  new ResizeObserver(() => { boy(); ciz(0); }).observe(el);
  setInterval(() => { if (el.isConnected) yaz(); }, 15e3);
}

// ---- kabin
function boy() { const cv = $('canvas'), w = el.clientWidth || 390, h = el.clientHeight || 776; B = 390 * h / w; cv.width = Math.round(w * kal); cv.height = Math.round(h * kal); }
async function gorselKur() {
  const cv = $('canvas'); gl = cv.getContext('webgl', { alpha: false, antialias: false }); if (!gl) return;
  const g = await kabinGorsel(); if (!g) return;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;void main(){v=a*.5+.5;gl_Position=vec4(a,0,1);}')); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
  gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const yer = {}; U = (n) => (yer[n] ??= gl.getUniformLocation(p, n)); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, 0);
  try {
    await Promise.all([['A', 'kabin'], ['M', 'maske'], ['I', 'isik']].map(async ([ad, dosya], i) => {
      const im = new Image(), u = URL.createObjectURL(g[dosya]); im.src = u; await im.decode(); URL.revokeObjectURL(u);
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
      for (const [k, x] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
      gl.uniform1i(U(ad), i);
    }));
  } catch (e) { console.warn('Kabin görseli açılamadı', e); return; }
  hazir = true; boy(); ciz(0); cv.classList.add('hazir');
}
function adim(d) {
  T += d;
  const k = klimaDurum(), acilis = k.bekliyor && k.mod && !k.acik;              // açılırken ışık soluk nefes alır, araç açıldı deyince yayılır
  if (k.isik && G < 0.05) F = 0;
  G += ((k.isik ? 1 : acilis ? 0.2 + 0.12 * Math.sin(T * 2.2) : 0) - G) * Math.min(1, d * 1.5);
  const m = k.isik || (acilis ? k.mod : 0); if (m) R += ((m === 2 ? 1 : 0) - R) * Math.min(1, d * 2.4);
  F = m ? Math.min(1.5, F + d * 0.62) : F;
  if (!tut && T - sk > 2.5) { Yh *= 1 - Math.min(1, d * 1.2); Ph *= 1 - Math.min(1, d * 1.2); }
  Y += (Yh - Y) * Math.min(1, d * 9); P += (Ph - P) * Math.min(1, d * 9);
  $('.buy').style.opacity = Math.max(0, Math.min(1, (0.24 - Math.abs(Y)) / 0.16));   // etrafa bakarken rakam direğin üstüne binmesin
}
function ciz() {
  if (!hazir) return;
  const cv = gl.canvas, s = motionOK() ? 1 : 0; gl.viewport(0, 0, cv.width, cv.height);
  for (const [n, x] of [['T', T], ['G', G], ['K', R], ['F', F], ['B', B], ['YAW', Y + s * 0.022 * Math.sin(T * 0.23)], ['PIT', P + s * 0.006 * Math.sin(T * 0.31)]]) gl.uniform1f(U(n), x);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
function kare(z) {
  if (!el.isConnected) { doner = false; return; }
  requestAnimationFrame(kare);
  const g = z - z0; if (g < 30) return;
  if (g > 55 && g < 500) { if (++yav > 12 && kal > 0.8) { kal *= 0.8; yav = 0; boy(); } } else yav = Math.max(0, yav - 0.3);   // telefon zorlanırsa çözünürlük düşer
  z0 = z; adim(Math.min(0.3, g / 1000)); ciz();
}

export function renderKlima(w) {
  w.innerHTML = '';
  const yeni = !el?.isConnected;
  if (!el) { kur(); kal = Math.min(2, devicePixelRatio || 1); gorselKur(); } else if (!hazir && yeni) gorselKur();
  if (yeni) { document.body.append(el); document.documentElement.classList.add('klima-acik'); elle = false; if (store.mode === 'live' && store.key) store.command('klima', 'oku').catch(() => {}); }
  yaz();
  if (!doner) { doner = true; z0 = performance.now(); requestAnimationFrame(kare); }
}
export const updateKlima = () => { yaz(); };
export function klimaGizle() { if (el?.isConnected) { clearTimeout(gonderT); ayAc(false); el.remove(); document.documentElement.classList.remove('klima-acik'); } }
