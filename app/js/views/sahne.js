// Togg sekmesinin sahnesi: kırmızı T10X, büyük şarj yüzdesi, ışık çubuğu, hızlı düğmeler ve bölüm sekmeleri
import { hm, icon, motionOK, num } from '../ui.js';

const DILIM = 30;                                                    // ışık çubuğundaki LED sayısı
const ONLINE_S = 20 * 60;                                            // bu kadar taze veri = araç uyanık

export const aracOnline = (G) => !!G && Date.now() / 1000 - G.zaman < ONLINE_S;
export const lastikGecerli = (L) => Array.isArray(L) && L.length === 4 && L.every((x) => x > 5);   // uykuda -0,1 gelir

function durumYaz(M) {
  const A = M.aracSimdi, G = A?.gercek;
  if (!A) return { sinif: 'bos', ad: 'Araç verisi yok', saat: '' };
  if (A.sarjda) return { sinif: 'sarj', ad: 'Araç şarjda', saat: '' };
  if (!G) return { sinif: 'uyku', ad: 'Araç şu an · tahmini', saat: '' };
  const d = new Date(G.zaman * 1000), bugun = d.toDateString() === new Date().toDateString();
  return { sinif: aracOnline(G) ? 'online' : 'uyku', ad: aracOnline(G) ? 'Araç online' : 'Araç şu an',
    saat: `${bugun ? '' : `${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} `}${hm(G.zaman)}` };
}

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

export function sahne(M) {
  const A = M.aracSimdi, G = A?.gercek, d = durumYaz(M), alt = A?.alt ?? 20;
  return `
  <section class="sahne ${d.sinif}${A && A.soc <= alt ? ' az' : ''}" data-sahne aria-label="${d.ad}${A ? `, yüzde ${num(A.soc)}` : ''}">
    <div class="sh-isik"></div>
    <div class="sh-ust"><span class="sh-durum"><i></i>${d.ad}</span>${d.saat ? `<span class="sh-saat">${icon('clock')}${d.saat}</span>` : ''}</div>
    <div class="sh-yuzde num" aria-hidden="true" style="--id:-${(Date.now() % 3400) / 1000}s">${A ? `<small>%</small><b data-sh="soc">${num(A.soc)}</b>` : ''}</div>
    <div class="sh-araba">
      <img class="sh-img" src="img/t10x-sahne${ek()}.webp" alt="Kırmızı Togg T10X" width="1320" height="650">
      <svg class="sh-far" viewBox="0 0 520 271" aria-hidden="true">
        <defs><filter id="shB" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="7"/></filter></defs>
        <g filter="url(#shB)"><path d="M179 159 200 157.2 212.5 156.8 218.5 158.8 221.5 162.5 231 183.5 240 203.5"/><path class="u" d="M15 154 4 152 4 193"/><path d="M196 124 250 103"/></g>
        <g class="c"><path d="M179 159 200 157.2 212.5 156.8 218.5 158.8 221.5 162.5 231 183.5 240 203.5"/><path class="u" d="M15 154 4 152 4 193"/></g>
      </svg>
    </div>
    ${A ? `<div class="sh-cubuk" data-sh="led">${ledler(A.soc, alt)}</div>
    <div class="sh-alt">
      <div><b><span data-sh="menzil">${num(A.menzil)}</span><small> km</small></b><span>gerçekçi menzil</span></div>
      <div><b>${G?.menzil && (!A.sarjda || aracOnline(G)) ? `${num(G.menzil)}<small> km</small>` : '–'}</b><span>araç ekranı</span></div>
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
  if (oynayan) { k.classList.add('geliyor'); k.prepend(oynayan); return; }
  if (!yeni || !motionOK() || Date.now() - sonGelis < 15e3) return;
  k.classList.add('geliyor');
  const e = ek(), duran = resim(`img/t10x-sahne${e}.webp`, 'sh-img'), far = resim('img/t10x-far.webp', 'sh-img sh-cak');
  const b = await Promise.race([gelisHazirla(), bekle(1200)]);
  const im = b && resim(URL.createObjectURL(b), 'sh-img');   // yeni adres: animasyon her seferinde baştan oynar
  const hazir = b && (await Promise.all([yuklendi(im), yuklendi(duran), yuklendi(far)])).every(Boolean);
  const yer = k.isConnected ? k : document.querySelector('.sh-araba');                       // beklerken yeniden çizildiyse yenisi
  if (!hazir || !yer || oynayan) { if (!oynayan) document.querySelectorAll('.sh-araba.geliyor').forEach((x) => x.classList.remove('geliyor')); if (b) URL.revokeObjectURL(im.src); return; }
  sonGelis = Date.now(); oynayan = Object.assign(document.createElement('div'), { className: 'sh-gelis' });
  oynayan.append(im, far); yer.classList.add('geliyor'); yer.prepend(oynayan);
  await bekle(DURDU_MS + 120); far.animate(SELEKTOR, 380);                                   // park edince iki hızlı selektör
  await bekle(GELIS_MS - DURDU_MS); im.replaceWith(netles(duran, 350)); URL.revokeObjectURL(im.src);
  await bekle(450);
  const p = oynayan.parentElement; oynayan.remove(); oynayan = null;
  p?.classList.remove('geliyor'); p?.classList.add('geldi');
}

// Canlı şarjda: sahneyi yeniden kurmadan yalnız sayılar ve LED'ler
export function sahneGuncelle(el, M) {
  const k = el.querySelector('[data-sahne]'), A = M.aracSimdi;
  if (!k || !A) return;
  const yaz = (ad, v) => { const x = k.querySelector(`[data-sh="${ad}"]`); if (x && x.textContent !== v) x.textContent = v; };
  k.classList.toggle('az', A.soc <= (A.alt ?? 20));
  yaz('soc', num(A.soc)); yaz('menzil', num(A.menzil));
  k.querySelectorAll('.sh-cubuk i').forEach((x, i) => x.classList.toggle('y', ((i + 0.5) / DILIM) * 100 <= A.soc));
}

export function hizli(M) {
  const acik = !!M.activeSession;
  return `
  <div class="sh-hizli">
    <button data-hizli="yol">${icon('trend')}<span>Yolculuk planla</span></button>
    <a href="https://www.google.com/maps/search/?api=1&query=Trugo" target="_blank" rel="noopener">${icon('bolt')}<span>Trugo bul</span></a>
    <button data-hizli="priz">${icon('plug')}<span>${acik ? 'Şarjı yönet' : 'Şarj prizi'}</span></button>
  </div>`;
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
  const dusuk = L ? L.map((x) => x < orta * 0.92) : [];             // ortancadan %8+ düşük lastik uyarılır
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
    ${dusuk.includes(true) ? `<p class="du-not kotu">${icon('alert')}${ad.filter((_, i) => dusuk[i]).join(', ')} lastik diğerlerinden düşük, kontrol et</p>`
      : !L ? '<p class="du-not">Lastik basıncı araç uyanınca gelir</p>' : ''}
    <div class="du-uc">
      <div>${icon('sun')}<b>${G.dis != null ? `${num(G.dis, 0)}°` : '–'}</b><span>dışarı</span></div>
      <div>${icon('thermo')}<b>${G.ic != null ? `${num(G.ic, 0)}°` : '–'}</b><span>kabin</span></div>
      <div class="${akuKotu ? 'kotu' : ''}">${icon('battery')}<b>${G.aku != null ? `%${num(G.aku)}` : '–'}</b><span>12 V akü</span></div>
    </div>
  </div>`;
}
