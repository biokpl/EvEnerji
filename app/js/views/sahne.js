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

export function sahne(M) {
  const A = M.aracSimdi, G = A?.gercek, d = durumYaz(M), alt = A?.alt ?? 20;
  return `
  <section class="sahne ${d.sinif}" data-sahne aria-label="${d.ad}${A ? `, yüzde ${num(A.soc)}` : ''}">
    <div class="sh-isik"></div>
    <div class="sh-ust"><span class="sh-durum"><i></i>${d.ad}</span>${d.saat ? `<span class="sh-saat">${icon('clock')}${d.saat}</span>` : ''}</div>
    <div class="sh-yuzde num" aria-hidden="true">${A ? `<small>%</small><b data-sh="soc">${num(A.soc)}</b>` : ''}</div>
    <div class="sh-araba">
      <img class="sh-img" src="img/t10x-sahne${ek()}.webp" alt="Kırmızı Togg T10X" width="1320" height="650">
      <svg class="sh-far" viewBox="0 0 520 271" aria-hidden="true">
        <defs><filter id="shB" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="7"/></filter></defs>
        <g filter="url(#shB)"><path d="M180 158 221 157 241 198"/><path d="M11 157 7 190"/><path d="M196 124 250 103"/></g>
        <g class="c"><path d="M180 158 221 157 241 198"/><path d="M10 160 7 186"/></g>
      </svg>
      <img class="sh-img sh-cak" src="img/t10x-far.webp" alt="" width="1320" height="650">
    </div>
    ${A ? `<div class="sh-cubuk" data-sh="led">${ledler(A.soc, alt)}</div>
    <div class="sh-alt">
      <div><b><span data-sh="menzil">${num(A.menzil)}</span><small> km</small></b><span>gerçekçi menzil</span></div>
      <div><b>${G?.menzil && (!A.sarjda || aracOnline(G)) ? `${num(G.menzil)}<small> km</small>` : '–'}</b><span>araç ekranı</span></div>
      <div><b>${A.odo ? `${num(A.odo)}<small> km</small>` : '–'}</b><span>toplam</span></div>
    </div>` : ''}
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
let oynayan = null;                                         // süren giriş: yeni veri sayfayı yeniden çizerse kaldığı yerden devam eder
export async function aracGelis(el, yeni = true) {
  const k = el.querySelector('.sh-araba');
  if (!k) return;
  if (oynayan) { k.classList.add(...oynayan.sinif); k.prepend(oynayan.im); return; }
  if (!yeni || !motionOK() || Date.now() - sonGelis < 15e3) return;
  k.classList.add('geliyor');
  const b = await Promise.race([gelisHazirla(), new Promise((r) => setTimeout(r, 1200))]);
  const im = new Image();
  if (b) { im.className = 'sh-img sh-gel'; im.alt = ''; im.src = URL.createObjectURL(b); }   // yeni adres: animasyon her seferinde baştan oynar
  const hazir = b && await new Promise((r) => { im.onload = () => r(true); im.onerror = () => r(false); });
  const yer = k.isConnected ? k : document.querySelector('.sh-araba');                       // beklerken yeniden çizildiyse yenisi
  if (!hazir || !yer || oynayan) { k.classList.remove('geliyor'); if (b) URL.revokeObjectURL(im.src); return; }
  sonGelis = Date.now(); oynayan = { im, sinif: ['geliyor'] };
  yer.classList.add('geliyor'); yer.prepend(im);
  const sinif = (...s) => { const p = im.parentElement; p?.classList.remove('geliyor', 'gecis', 'selam'); p?.classList.add(...s); oynayan.sinif = s; };
  setTimeout(() => sinif('geliyor', 'selam'), DURDU_MS + 120);                              // park edince iki hızlı selektör
  setTimeout(() => sinif('gecis', 'geldi', 'selam'), GELIS_MS + 120);                                // netlik yumuşakça artar
  setTimeout(() => { sinif('geldi', 'selam'); im.remove(); URL.revokeObjectURL(im.src); oynayan = null; }, GELIS_MS + 620);
}

// Canlı şarjda: sahneyi yeniden kurmadan yalnız sayılar ve LED'ler
export function sahneGuncelle(el, M) {
  const k = el.querySelector('[data-sahne]'), A = M.aracSimdi;
  if (!k || !A) return;
  const yaz = (ad, v) => { const x = k.querySelector(`[data-sh="${ad}"]`); if (x && x.textContent !== v) x.textContent = v; };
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
