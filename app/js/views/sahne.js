// Togg sekmesinin sahnesi: kırmızı T10X, büyük şarj yüzdesi, ışık çubuğu, hızlı düğmeler ve bölüm sekmeleri
import { hm, icon, num } from '../ui.js';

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
      <img class="sh-yansi" src="img/t10x.webp" alt="" aria-hidden="true">
      <img class="sh-img" src="img/t10x.webp" alt="Kırmızı Togg T10X" width="520" height="271">
      <svg class="sh-far" viewBox="0 0 520 271" aria-hidden="true">
        <defs><filter id="shB" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="7"/></filter></defs>
        <g filter="url(#shB)"><path d="M180 158 221 157 241 198"/><path d="M11 157 7 190"/><path d="M196 124 250 103"/></g>
        <g class="c"><path d="M180 158 221 157 241 198"/><path d="M10 160 7 186"/></g>
      </svg>
    </div>
    ${A ? `<div class="sh-cubuk" data-sh="led">${ledler(A.soc, alt)}</div>
    <div class="sh-alt">
      <div><b><span data-sh="menzil">${num(A.menzil)}</span><small> km</small></b><span>senin tüketiminle</span></div>
      <div><b>${G?.menzil && (!A.sarjda || aracOnline(G)) ? `${num(G.menzil)}<small> km</small>` : '–'}</b><span>profil</span></div>
      <div><b>${A.odo ? `${num(A.odo)}<small> km</small>` : '–'}</b><span>toplam</span></div>
    </div>` : ''}
  </section>`;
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
  const teker = (i, x, y) => `<rect class="tk${dusuk[i] ? ' dusuk' : ''}" x="${x}" y="${y}" width="12" height="37" rx="4"/>`;
  const akuKotu = G.aku != null && G.aku < 60;
  return `
  <div class="card durum-k">
    <div class="card-head"><h2>Araç durumu</h2><span class="muted du-birim">lastik · psi</span></div>
    <div class="du-sahne">
      ${[0, 1, 2, 3].map(psi).join('')}
<svg class="du-arac" viewBox="0 0 132 264" aria-hidden="true">
        <defs>
          <linearGradient id="duG" x1="0" x2="1"><stop offset="0" stop-color="#5f0711"/><stop offset=".1" stop-color="#b81226"/><stop offset=".24" stop-color="#e0243a"/><stop offset=".5" stop-color="#ee3a4c"/><stop offset=".76" stop-color="#e0243a"/><stop offset=".9" stop-color="#b81226"/><stop offset="1" stop-color="#5f0711"/></linearGradient>
          <linearGradient id="duK" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".34"/><stop offset=".14" stop-color="#fff" stop-opacity=".1"/><stop offset=".3" stop-color="#000" stop-opacity="0"/><stop offset=".85" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".42"/></linearGradient>
          <linearGradient id="duC" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#465162"/><stop offset=".42" stop-color="#171b22"/><stop offset="1" stop-color="#06080b"/></linearGradient>
          <linearGradient id="duR" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3f5f8"/><stop offset=".5" stop-color="#9aa2ad"/><stop offset="1" stop-color="#e3e7ec"/></linearGradient>
          <filter id="duB" x="-50%" y="-20%" width="200%" height="140%"><feGaussianBlur stdDeviation="9"/></filter>
          <g id="duY">
          <path d="M26 90 14.5 95.5q-3.2 2-2.4 5.6l.6 2.2q7-1.2 13.6-4.8z" fill="#b01223" stroke="#5d0610" stroke-width=".6"/>
          <path d="M13.2 97.6q5-3 11-5.6" stroke="#ff8d98" stroke-width=".7" fill="none" opacity=".7"/></g>
          <g id="duS">
          <path d="M26.5 91Q25 140 28.5 186q1.6 14 6 27l3-1.500Q34 190 33.400 160 33 130 34.500 117z" fill="url(#duC)" stroke="#c9ced6" stroke-width=".8"/>
          <path d="M33.700 137l-6.600-1.500M33.900 178l-6-1" stroke="#8d101f" stroke-width="2"/>
          <path d="M35.300 118Q32.800 160 37.500 211" stroke="url(#duR)" stroke-width="2" fill="none" stroke-linecap="round"/>
          <path d="M20 41q-.5-13 8-22.500 2.500-2.700 5.500-4.300-1.500 7-5.500 13.500-3.500 6.500-8 13.300z" fill="#14171d" stroke="#e9edf2" stroke-width=".5"/>
          <path class="du-far" d="M21.700 34Q23.500 24 31 17"/>
          <path d="M22.500 224q.5 12 8 21.500l5.500 3.500q-5-9-6.500-18z" fill="#5a0710"/>
          <path d="M20.500 78q1.500-3 1-8M19 112q1.500 40 1.800 78" stroke="#7a0915" stroke-width=".8" fill="none"/>
          <path d="M26 82Q25 52 33 27" stroke="#7a0915" stroke-width=".9" fill="none"/><path d="M27.300 81Q26.500 53 34 29" stroke="#ff7380" stroke-width=".6" fill="none" opacity=".6"/>
          <path d="M21.300 121v7M21.800 163v7" stroke="#5d0610" stroke-width="1.500" stroke-linecap="round"/></g>
        </defs>
        <rect x="22" y="14" width="88" height="240" rx="34" fill="#d4152a" opacity=".36" filter="url(#duB)"/>
        ${teker(0, 13.5, 37)}${teker(1, 106.5, 37)}${teker(2, 13.5, 192)}${teker(3, 106.5, 192)}
        <use href="#duY"/><use href="#duY" transform="matrix(-1 0 0 1 132 0)"/>
        <path d="M66 6C82 6 97 9 104 16.500Q113 27 113.800 42 112 60 112.800 80L113.800 120V190Q115 208 113 222 111 240 101 250 89 257 66 257 43 257 31 250 21 240 19 222 17 208 18.200 190V120L19.200 80Q20 60 18.200 42 19 27 28 16.500 35 9 66 6Z" fill="url(#duG)"/>
        <path d="M66 6C82 6 97 9 104 16.500Q113 27 113.800 42 112 60 112.800 80L113.800 120V190Q115 208 113 222 111 240 101 250 89 257 66 257 43 257 31 250 21 240 19 222 17 208 18.200 190V120L19.200 80Q20 60 18.200 42 19 27 28 16.500 35 9 66 6Z" fill="url(#duK)"/>
        <path d="M35 12.300Q66 3.500 97 12.300" stroke="#15181d" stroke-width="5" fill="none"/>
        <path d="M35 12.300Q66 3.500 97 12.300" stroke="#dfe4ea" stroke-width="4" stroke-dasharray="1.300 2.200" fill="none"/>
        <path d="M34 15.500Q66 6.500 98 15.500" stroke="#eef1f5" stroke-width=".8" fill="none"/>
        <path d="M46 25Q43 48 45 70M86 25Q89 48 87 70" stroke="#8d0c1a" stroke-width=".8" fill="none"/>
        <path d="M47.500 26Q45 48 46.700 69M84.500 26Q87 48 85.300 69" stroke="#ff8d98" stroke-width=".7" fill="none" opacity=".55"/>
        <path d="M65 15.200 61 18l4 2.800M67 15.200 71 18l-4 2.800" stroke="#f2f4f7" stroke-width="1" fill="none" stroke-linejoin="round"/>
        <path d="M26.500 84Q44 70.500 66 70.500T105.500 84L97.500 116Q66 109 34.500 116Z" fill="url(#duC)" stroke="#3b0a11" stroke-width=".8"/>
        <path d="M40 82Q48 76 57 75L50 111 38 113Z" fill="#fff" opacity=".07"/>
        <path d="M63 77 43 84.500M88 79.500 66 83" stroke="#05070a" stroke-width="1.500" stroke-linecap="round"/>
        <path d="M60 111.500h12l-1.500-5h-9z" fill="#06080b"/>
        <use href="#duS"/><use href="#duS" transform="matrix(-1 0 0 1 132 0)"/>
        <path d="M38 119Q66 112.500 94 119L92 206Q66 210.500 40 206Z" fill="url(#duC)"/>
        <path d="M38.300 160Q66 164 93.700 160" stroke="#2f3743" stroke-width="1.600" fill="none"/>
        <path d="M44 121 58 118.500 47 156l-6 .5Z" fill="#fff" opacity=".07"/>
        <path d="M39 207Q66 212 93 207L96.500 222Q66 228.500 35.500 222Z" fill="#c4172b" stroke="#6d0813" stroke-width=".8"/>
        <path d="M66 198q2.400 4 1.800 10h-3.600q-.6-6 1.800-10z" fill="#0b0d10" stroke="#454c57" stroke-width=".5"/>
        <path d="M56 224.300q10 1 20 0" stroke="#ff4355" stroke-width="1.600" stroke-linecap="round"/>
        <path d="M36.500 225Q66 231 95.500 225L99 242.500Q66 250 33 242.500Z" fill="url(#duC)" stroke="#3b0a11" stroke-width=".6"/>
        <path d="M66 245 46 240.500" stroke="#05070a" stroke-width="1.300" stroke-linecap="round"/>
        <path class="du-stop" d="M27.500 243Q40 251.500 66 251.500T104.500 243"/>
      </svg>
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
