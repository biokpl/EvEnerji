// Togg sekmesinin sahnesi: kırmızı T10X, büyük şarj yüzdesi, ışık çubuğu, hızlı düğmeler ve bölüm sekmeleri
import { gidis, gidisDugme } from '../gidis.js';
import { camGuncelle, camTak } from './canli.js';
import { hm, icon, motionOK, num } from '../ui.js';

const DILIM = 30;                                                    // ışık çubuğundaki LED sayısı
const ONLINE_S = 20 * 60;                                            // bu kadar taze veri = araç uyanık

export const aracOnline = (G) => !!G && Date.now() / 1000 - G.zaman < ONLINE_S;
export const lastikGecerli = (L) => Array.isArray(L) && L.length === 4 && L.every((x) => x >= 0) && L.filter((x) => x > 5).length >= 3;   // uykuda -0,1 gelir; tek sıfır = inmiş lastik

function durumYaz(M) {
  const A = M.aracSimdi, G = A?.gercek;
  if (!A) return { sinif: 'bos', ad: 'Araç verisi yok', saat: '' };
  if (A.sarjda) return { sinif: 'sarj', ad: 'Araç şarjda', saat: '' };
  if (!G) return { sinif: 'uyku', ad: 'Araç şu an · tahmini', saat: '' };
  const d = new Date(G.zaman * 1000), bugun = d.toDateString() === new Date().toDateString();
  return { sinif: aracOnline(G) ? 'online' : 'uyku', ad: aracOnline(G) ? 'Araç online' : 'Araç şu an',
    saat: `${bugun ? '' : `${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} `}${hm(G.zaman)}` };
}

const ledEvre = () => `-${(Date.now() % 2100) / 1000}s`;               // ışık dalgasının evresi saate bağlı: yeniden çizimde baştan başlamaz
const ledler = (soc, alt) => Array.from({ length: DILIM }, (_, i) => {
  const p = ((i + 0.5) / DILIM) * 100;
  return `<i class="${p <= soc ? 'y' : ''}${p <= alt ? ' a' : ''}" style="--i:${i}"></i>`;
}).join('');

// Gerçekçi menzil neden araç ekranından farklı: iki rakamın 100 km'de saydığı tüketim
function menzilNot(M) {
  const o = M.ogrenme?.olcum, A = M.aracSimdi, G = A?.gercek;
  if (!o) return '';
  const ekran = G?.menzil > 30 ? ((G.soc / 100) * M.cap / G.menzil) * 100 : null;
  return `<p class="sh-not">Son ${num(o.km)} km'de ölçülen: 100 km'de <b>${num(o.c)} kWh</b>, ısıtma ve bekleme dahil.${ekran ? ` Araç ekranı ≈ ${num(ekran)} kWh sayıyor.` : ''}</p>`;
}

// Seramik zemin (120×120 cm), araç çizimlerinin kamerasıyla: ufuk y=205.6, kaçış noktası x=520, göz 0,987 m, odak 3087; duvar dibi y=256.
// Ayna değil yer olduğu şuradan okunur: fayansların ton farkı, derzlerin ışık alan kenarı, tavandaki şerit lambaların yere vuran uzun parlaması
const ZEMIN = (() => {
  const U = 205.6, X = 520, GOZ = 0.987, ODAK = 3087, DIP = 256, ON = 1000, T = 1.2, D = 0.005, D0 = 3.2, KAY = 0.45;
  const y = (d) => U + (ODAK * GOZ) / d, x = (m, yy) => X + (m / GOZ) * (yy - U), n = (v) => v.toFixed(1);
  const dortgen = (a, b, y1, y2) => `M${n(x(a, y1))} ${n(y1)}H${n(x(b, y1))}L${n(x(b, y2))} ${n(y2)}H${n(x(a, y2))}Z`;
  let derz = '', kenar = '', acik = '', koyu = '';
  for (let i = 0, d = D0; y(d) > DIP + 14; d += T, i++) {
    const y1 = y(d), y2 = Math.max(DIP, y(d + T));
    derz += `M-480 ${n(y1)}H1520V${n(y1 - Math.max(0.9, (y1 - U) * 0.006))}H-480Z`;
    if (d < 16) kenar += `M-480 ${n(y1)}H1520V${n(y1 + (y1 - U) * 0.005)}H-480Z`;
    for (let k = -14; k < 14; k++) {                                                           // her fayans ışığı biraz başka tutar
      const r = Math.abs(Math.sin((k + 11) * 12.9898 + (i + 3) * 78.233) * 43758.5453) % 1, p = dortgen(k * T + KAY, (k + 1) * T + KAY, y2, y1);
      if (r > 0.66) acik += p; else if (r < 0.34) koyu += p;
    }
  }
  for (let k = -20; k < 20; k++) { const m = k * T + KAY; derz += dortgen(m - D, m + D, DIP, ON); kenar += dortgen(m + D, m + D * 2.2, DIP, ON); }
  const lamba = [[-1.12, 0.24], [0.8, 0.24]].map(([m, e]) => dortgen(m, m + e, DIP + 6, ON)).join('');
  const tanim = `<defs><filter id="shL" x="-30%" y="-5%" width="160%" height="110%"><feGaussianBlur stdDeviation="22 8"/></filter><filter id="shG" x="-40%" y="-60%" width="180%" height="220%"><feGaussianBlur stdDeviation="46 16"/></filter>
    <linearGradient id="shP" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".4"/><stop offset=".45" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity=".35"/></linearGradient></defs>`;
  const doku = `<path class="ac" d="${acik}"/><path class="ko" d="${koyu}"/>`, ust = `<path class="la" d="${lamba}" fill="url(#shP)" filter="url(#shL)"/><path class="dz" d="${derz}"/><path class="ke" d="${kenar}"/>`;
  const far = '<ellipse class="go" cx="560" cy="640" rx="400" ry="30" filter="url(#shG)"/><g class="fr" filter="url(#shG)"><ellipse cx="60" cy="600" rx="120" ry="26"/><ellipse cx="400" cy="626" rx="150" ry="24"/></g>';
  // Göz uzağı net görmez: aynı zemin üç şeritte çizilir, duvara doğru bulanıklaşır (app.css .uzak/.orta/.yakin)
  const serit = (ad, ic) => `<svg class="sh-derz ${ad}" viewBox="-480 0 2000 1000" preserveAspectRatio="none">${ic}</svg>`;
  return `<div class="sh-zoom"><div class="sh-yer"></div>${serit('yakin', tanim + doku + far + ust)}${serit('orta', doku + ust)}${serit('uzak', doku + ust)}</div>`;
})();

const ekranKm = (M) => { const A = M.aracSimdi, G = A?.gercek; return G?.menzil && (!A.sarjda || M.activeSession?.socGercek) ? `${num(G.menzil)}<small> km</small>` : '–'; };

export function sahne(M) {
  const A = M.aracSimdi, G = A?.gercek, d = durumYaz(M), alt = A?.alt ?? 20;
  return `
  <section class="sahne ${d.sinif}${A && A.soc <= alt ? ' az' : ''}" data-sahne aria-label="${d.ad}${A ? `, yüzde ${num(A.soc)}` : ''}">
    <div class="sh-isik"></div>
    <div class="sh-ust"><span class="sh-durum"><i></i>${d.ad}</span>${d.saat ? `<span class="sh-saat">${icon('clock')}${d.saat}</span>` : ''}</div>
    <div class="sh-yuzde num" aria-hidden="true" style="--id:-${(Date.now() % 3400) / 1000}s">${A ? `<small>%</small><b data-sh="soc">${num(A.soc)}</b>` : ''}</div>
    <div class="sh-araba">
      ${A ? `<div class="sh-yansi num" aria-hidden="true"><svg width="0" height="0"><filter id="shY" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="1.1 3.4"/></filter></svg><div class="sh-zoom"><div class="sh-ayna"><div class="sh-yuzde"><small>%</small><b data-sh="soc">${num(A.soc)}</b></div></div></div></div>` : ''}
      <div class="sh-zemin" aria-hidden="true">${ZEMIN}</div>
      <img class="sh-img" src="img/t10x-sahne${ek()}.webp" alt="Kırmızı Togg T10X" width="1320" height="650">
      <svg class="sh-far" viewBox="0 0 520 271" aria-hidden="true">
        <defs><filter id="shB" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="7"/></filter></defs>
        <g filter="url(#shB)"><path d="M179 159 200 157.2 212.5 156.8 218.5 158.8 221.5 162.5 231 183.5 240 203.5"/><path class="u" d="M15 154 4 152 4 193"/><path d="M196 124 250 103"/></g>
        <g class="c"><path d="M179 159 200 157.2 212.5 156.8 218.5 158.8 221.5 162.5 231 183.5 240 203.5"/><path class="u" d="M15 154 4 152 4 193"/></g>
      </svg>
    </div>
    ${A ? `<div class="sh-cubuk" data-sh="led" style="--id:${ledEvre()}">${ledler(A.soc, alt)}</div>
    <div class="sh-alt">
      <div><b><span data-sh="menzil">${num(A.menzil)}</span><small> km</small></b><span>gerçekçi menzil</span></div>
      <div><b data-sh="ekran">${ekranKm(M)}</b><span>araç ekranı</span></div>
      <div><b>${A.odo ? `${num(A.odo)}<small> km</small>` : '–'}</b><span>toplam</span></div>
    </div>${menzilNot(M)}` : ''}
  </section>`;
}

// Açılış: araç sol uzaktan gelir, dönerek yerine park eder. Duran resim (t10x-sahne) animasyonun son karesinin
// kendisidir; gündüz (-g, açık camlı) ve gece için ayrı dosya vardır (EvEnerji_gorsel/gelis_son.py).
// Dosya hazır değilse ya da "hareketi azalt" açıksa araç doğrudan yerinde görünür.
const GELIS_MS = 102 * 33, DURDU_MS = 87 * 33, gelis = {};
let sonGelis = 0;
const ek = () => (document.documentElement.dataset.theme === 'light' ? '-g' : '');
export function gelisHazirla() {
  const e = ek();
  if (!motionOK()) return null;
  gelis[e] ||= fetch(`img/t10x-gelis${e}.webp`).then((r) => (r.ok ? r.blob() : null)).catch(() => null)
    .then((b) => { if (!b) delete gelis[e]; return b; });
  return gelis[e];
}
// Giriş tek bir katmanda (.sh-gelis) oynar. Yeni veri sayfayı yeniden çizerse katman olduğu gibi yeni sahneye taşınır:
// animasyon, netleşme ve selektör baştan başlamaz. Netleşme tuvalde karıştırılır; karışım modları telefonda parlama yapabiliyordu.
let oynayan = null;
// Araç gelirken kamera yaklaşır (0,7 → 1; çizimlerin ZUM eğrisi, 4 karede bir). Duvar, zemin, sayı ve yansıması da aynı noktadan (kaçış noktası) birlikte büyür
const ZUM = [[0, .7], [44, .7], [48, .7052], [52, .7237], [56, .7528], [60, .7894], [64, .8304], [68, .8728], [72, .9136], [76, .9497], [80, .9781], [84, .9957], [88, 1], [102, 1]]
  .map(([k, scale]) => ({ scale, offset: k / 102 }));
let kam = 'bitir';
function zum() {                                             // cam rakamlı sahne (canli.js) aynı yaklaşmayı izler
  if (kam === 'bekle') return .7;
  const o = (Date.now() - sonGelis) / GELIS_MS; if (kam !== 'oyna' || o >= 1) return 1;
  const i = Math.max(1, ZUM.findIndex((x) => x.offset >= o)), a = ZUM[i - 1], b = ZUM[i];
  return a.scale + (b.scale - a.scale) * ((o - a.offset) / (b.offset - a.offset));
}
const camDurum = (A) => (A.sarjda ? 'sarj' : A.soc <= (A.alt ?? 20) ? 'az' : 'normal');
export function camRakam(el, M) { const k = el.querySelector('[data-sahne]'), A = M.aracSimdi; if (k && A) camTak(k, A.soc, camDurum(A), zum); }
function kamera(k, durum) {                                  // durum: 'bekle' (uzakta dur) | 'oyna' | 'bitir'
  kam = durum;
  const s = k.closest('.sahne')?.querySelector(':scope > .sh-yuzde'), L = [...k.querySelectorAll('.sh-zoom')];
  if (s) { s.style.transformOrigin = `${k.offsetLeft - s.offsetLeft + k.offsetWidth * .4933}px ${k.offsetTop - s.offsetTop + k.offsetHeight * .3793}px`; L.push(s); }
  for (const x of L) {
    x.style.scale = durum === 'bekle' ? '.7' : '';
    if (durum === 'oyna') x.animate(ZUM, { duration: GELIS_MS }).currentTime = Date.now() - sonGelis;
  }
}
const resim = (src, sinif) => Object.assign(new Image(), { className: sinif, alt: '', src });
const yuklendi = (im) => im.decode().then(() => true, () => false);
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
function netles(duran, sure) {                               // son kare çözünürlüğünden tam netliğe, parlaklık değişmeden
  const w = duran.naturalWidth, h = duran.naturalHeight, tuval = (x, y) => Object.assign(document.createElement('canvas'), { width: x, height: y });
  const az = tuval(990, 488), c = tuval(w, h), g = c.getContext('2d'), a = az.getContext('2d');
  a.imageSmoothingQuality = 'high'; a.drawImage(duran, 0, 0, 990, 488); c.className = 'sh-img';
  const ciz = (t) => {
    g.globalCompositeOperation = 'copy'; g.globalAlpha = 1 - t; g.drawImage(az, 0, 0, w, h);
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = t; g.drawImage(duran, 0, 0);
  };
  ciz(0);
  const t0 = performance.now(), adim = () => { const t = Math.min(1, (performance.now() - t0) / sure); ciz(t); if (t < 1) requestAnimationFrame(adim); };
  requestAnimationFrame(adim);
  return c;
}
const SELEKTOR = [[0, 0], [.04, 1], [.25, 1], [.31, .22], [.39, 0], [.49, 0], [.53, 1], [.8, 1], [.87, .22], [1, 0]].map(([offset, opacity]) => ({ offset, opacity }));
export async function aracGelis(el, yeni = true) {
  const k = el.querySelector('.sh-araba');
  if (!k) return;
  if (oynayan) { k.classList.add('geliyor'); k.prepend(oynayan); kamera(k, 'oyna'); return; }
  if (!yeni || !motionOK() || Date.now() - sonGelis < 15e3) return;
  k.classList.add('geliyor'); kamera(k, 'bekle');
  const e = ek(), duran = resim(`img/t10x-sahne${e}.webp`, 'sh-img'), far = resim('img/t10x-far.webp', 'sh-img sh-cak');
  const b = await Promise.race([gelisHazirla(), bekle(1200)]);
  const im = b && resim(URL.createObjectURL(b), 'sh-img');   // yeni adres: animasyon her seferinde baştan oynar
  const hazir = b && (await Promise.all([yuklendi(im), yuklendi(duran), yuklendi(far)])).every(Boolean);
  const yer = k.isConnected ? k : document.querySelector('.sh-araba');                       // beklerken yeniden çizildiyse yenisi
  if (!hazir || !yer || oynayan) { if (!oynayan) document.querySelectorAll('.sh-araba.geliyor').forEach((x) => { x.classList.remove('geliyor'); kamera(x, 'bitir'); }); if (b) URL.revokeObjectURL(im.src); return; }
  sonGelis = Date.now(); oynayan = Object.assign(document.createElement('div'), { className: 'sh-gelis' });
  oynayan.append(im, far); yer.classList.add('geliyor'); yer.prepend(oynayan); kamera(yer, 'oyna');
  await bekle(DURDU_MS + 120); far.animate(SELEKTOR, 380);                                   // park edince iki hızlı selektör
  await bekle(GELIS_MS - DURDU_MS); im.replaceWith(netles(duran, 350)); URL.revokeObjectURL(im.src);
  await bekle(450);
  oynayan.parentElement?.classList.add('indi');                                               // altta ışıklı araç hazır; üstteki yumuşakça çekilir
  if (oynayan.closest('.canli')) await oynayan.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600, easing: 'ease-in-out', fill: 'forwards' }).finished.catch(() => {});
  const p = oynayan.parentElement; oynayan.remove(); oynayan = null;
  p?.classList.remove('geliyor', 'indi'); p?.classList.add('geldi');
}

// Canlı şarjda: sahneyi yeniden kurmadan yalnız sayılar ve LED'ler
export function sahneGuncelle(el, M) {
  const k = el.querySelector('[data-sahne]'), A = M.aracSimdi;
  if (!k || !A) return;
  const yaz = (ad, v) => { k.querySelectorAll(`[data-sh="${ad}"]`).forEach((x) => { if (x.textContent !== v) x.textContent = v; }); };
  k.classList.toggle('az', A.soc <= (A.alt ?? 20));
  const d = durumYaz(M);                                             // sekme açıkken şarj başlar ya da biterse görünüm de geçsin
  if (!k.classList.contains(d.sinif)) {
    k.classList.remove('sarj', 'online', 'uyku'); k.classList.add(d.sinif);
    k.querySelector('.sh-durum').innerHTML = `<i></i>${d.ad}`;
    const st = k.querySelector('.sh-saat'); if (d.saat) { if (st) st.lastChild.textContent = d.saat; } else st?.remove();
  }
  camGuncelle(A.soc, camDurum(A)); yaz('soc', num(A.soc)); yaz('menzil', num(A.menzil));
  const ek = k.querySelector('[data-sh="ekran"]'), ekm = ekranKm(M); if (ek && ek.innerHTML !== ekm) ek.innerHTML = ekm;
  // Yeni LED yanınca hepsi birlikte yenilenir; tek tek eklenen LED dalganın evresinden kopuyordu
  const c = k.querySelector('.sh-cubuk'), n = Array.from({ length: DILIM }, (_, i) => ((i + 0.5) / DILIM) * 100 <= A.soc).filter(Boolean).length;
  if (c && c.querySelectorAll('i.y').length !== n) { c.style.setProperty('--id', ledEvre()); c.innerHTML = ledler(A.soc, A.alt ?? 20); }
}

export function hizli(M) {
  // Duruma göre: yola çıkış saatinde "İşe/Eve git" öne geçer; üçüncü düğme yalnız gerektiğinde çıkar
  const simdi = gidis().simdi, yol = `<button data-hizli="yol" class="${simdi ? '' : 'one'}">${icon('trend')}<span>Yolculuk planla</span></button>`, git = gidisDugme();
  const uc = M.activeSession ? `<button data-hizli="priz">${icon('plug')}<span>Şarjı yönet</span></button>`
    : M.aracSimdi && M.aracSimdi.soc <= Math.max(30, M.aracSimdi.alt ?? 20)
      ? `<a href="https://www.google.com/maps/search/?api=1&query=Trugo" target="_blank" rel="noopener">${icon('bolt')}<span>Trugo bul</span></a>` : '';
  return `
  <div class="sh-hizli${uc ? ' uc' : ''}">${simdi ? git + yol : yol + git}${uc}</div>`;
}

export const BOLUM = [['arac', 'Araç'], ['yol', 'Yol'], ['sarj', 'Şarj'], ['maliyet', 'Maliyet']];
export const bolumler = (secili, uyari = {}) => `
  <div class="sh-bolum" role="tablist" style="--n:${BOLUM.findIndex(([id]) => id === secili)}">
    ${BOLUM.map(([id, ad]) => `<button role="tab" data-bolum="${id}" aria-selected="${id === secili}">${ad}${uyari[id] ? '<em></em>' : ''}</button>`).join('')}
  </div>`;

// Araç durumu: üstten kırmızı T10X, köşelerde lastik basıncı, yanlarda sıcaklık ve 12 V akü
export function aracDurum(G) {
  const L = lastikGecerli(G.lastik) ? G.lastik : null;
  const orta = L ? [...L].sort((a, b) => a - b).slice(1, 3).reduce((a, b) => a + b, 0) / 2 : 0;
  const dusuk = L ? L.map((x) => x < orta * 0.92 || x < 32) : [];   // ortancadan %8+ düşük ya da 32 psi altı (Pi bildirimiyle aynı: arac.py)
  const ad = ['Ön sol', 'Ön sağ', 'Arka sol', 'Arka sağ'];
  const psi = (i) => `<div class="du-l l${i}${dusuk[i] ? ' dusuk' : ''}"><b>${L ? num(L[i], 0) : '–'}</b><span>${ad[i]}</span></div>`;
  const akuKotu = G.aku != null && G.aku < 60;
  return `
  <div class="card durum-k">
    <div class="card-head"><h2>Araç durumu</h2><span class="muted du-birim">lastik · psi</span></div>
    <div class="du-sahne">
      ${[0, 1, 2, 3].map(psi).join('')}
<div class="du-arac">
        <img src="img/t10x-ust.webp" alt="" width="84" height="193">
        ${[0, 1, 2, 3].map((i) => `<i class="t${i}${dusuk[i] ? ' dusuk' : ''}"></i>`).join('')}
      </div>
    </div>
    ${dusuk.includes(true) ? `<p class="du-not kotu">${icon('alert')}${ad.filter((_, i) => dusuk[i]).join(', ')} lastik düşük, kontrol et</p>`
      : !L ? '<p class="du-not">Lastik basıncı araç uyanınca gelir</p>' : ''}
    <div class="du-uc">
      <div>${icon('sun')}<b>${G.dis != null ? `${num(G.dis, 0)}°` : '–'}</b><span>dışarı</span></div>
      <div>${icon('thermo')}<b>${G.ic != null ? `${num(G.ic, 0)}°` : '–'}</b><span>kabin</span></div>
      <div class="${akuKotu ? 'kotu' : ''}">${icon('battery')}<b>${G.aku != null ? `%${num(G.aku)}` : '–'}</b><span>12 V akü</span></div>
    </div>
  </div>`;
}
