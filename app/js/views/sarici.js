// Kablo çekici (ESP32-C3, Kablo Sarıcı projesi). İki ekran:
//   #sarici        sahne, İndir / Topla / Dur, son toplamanın hız karnesi
//   #sarici-ayar   açılır bölümler hâlinde bütün ayarlar (üstte durum şeridi ve Dur hep durur)
// Cihaz winder/state yazar ({online, state, d, t, mm, inis, bilinir, hata, ts, cat, dlI, dlT}); komutlar Pi'ye imzalı gider,
// Pi şarj kilidini denetleyip winder/cmd'ye yazar.
import { ago, alertBox, esc, icon, num, toast } from '../ui.js';

const STATES = {
  sarili: { t: 'Parkta', cls: 'good', ic: 'lock' },
  acik: { t: 'Aşağıda', cls: 'mid', ic: 'plug' },
  sariyor: { t: 'Toplanıyor', cls: 'mid', ic: 'up' },
  aciliyor: { t: 'İniyor', cls: 'mid', ic: 'downArrow' },
  durdu: { t: 'Durduruldu', cls: 'mid', ic: 'stop' },
  bilinmiyor: { t: 'Konum bilinmiyor', cls: 'mid', ic: 'alert' },
  hata: { t: 'Hata', cls: 'bad', ic: 'alert' },
};
const MOVING = ['sariyor', 'aciliyor'];

// Type 2 (Mennekes) şarj fişi: siyah gövde, mavi ayrıntılar. Yerel eksende kablo soldan girer,
// ağız sağda. Fiş aşağı bakacak şekilde (rotate 90) kullanılır; ağız yüzü alttan hafif görünen bir elips,
// pimler ekranda doğru yönde (üstte 2 sinyal, altta 5 güç pimi) dursun diye yüz eksenleri buna göre yerleşir.
function plug(x, y, angle) {
  // Type 2 yüzü: üstte 2 küçük sinyal pimi, altta 5 güç pimi (yüz ekseninde: u yatay, v dikey)
  const pins = [[-4.5, -7, 1.4], [4.5, -7, 1.4], [-7.5, 0, 2.2], [0, 0, 2.2], [7.5, 0, 2.2], [-4.2, 7.2, 2.2], [4.2, 7.2, 2.2]];
  const fx = 84, k = 0.42;          // yüz merkezi ve perspektif (yüz elipsin yatay daralması)
  return `
  <g transform="translate(${x} ${y}) rotate(${angle})">
    <path d="M-2 -3.6 L12 -6.5 L12 6.5 L-2 3.6 Z" fill="#1e6fd9"/>
    <path d="M12 -8 Q12 -11 15 -11 L50 -11 Q56 -11 58 -14 L64 -14 L64 14 L58 14 Q56 11 50 11 L33 11 Q30 19 23 19 Q17 19 16 11 L15 11 Q12 11 12 8 Z" fill="#14161b" stroke="#2a2f38" stroke-width="1"/>
    <path d="M20 -11 L44 -11" stroke="#1e6fd9" stroke-width="3" stroke-linecap="round"/>
    <text x="36" y="3.4" text-anchor="middle" font-family="Manrope, Arial, sans-serif" font-weight="800" font-size="6.2" fill="#3b8cf0" letter-spacing=".3">MENNEKES</text>
    <path d="M64 -16 L${fx} -16 L${fx} 16 L64 16 Z" fill="#101216"/>
    <path d="M64 -16 L${fx} -16" stroke="#2a2f38" stroke-width="1"/>
    <rect x="62" y="-17.5" width="5" height="35" rx="2" fill="#1e6fd9"/>
    <ellipse cx="${fx}" cy="0" rx="${16 * k + 1.6}" ry="17.6" fill="#1e6fd9"/>
    <ellipse cx="${fx}" cy="0" rx="${16 * k}" ry="16" fill="#0b0d11"/>
    <path d="M${fx - 11 * k} -12 L${fx - 11 * k} 12" stroke="#1e6fd9" stroke-width="1.2"/>
    ${pins.map(([u, v, r]) => `<ellipse cx="${fx + (v + 1) * k}" cy="${-u}" rx="${r * k + 0.3}" ry="${r}" fill="#c9d3e0" stroke="#5b6573" stroke-width=".5"/>`).join('')}
  </g>`;
}

// Sahne: solda balkonun içi ve makara, sağda dışarı sarkan kablo, altta araç, kenarda metre cetveli.
// Her şey tek sayıdan (gösterilen metre) çizilir: makara açısı, sarılı halkalar, kablo boyu, fiş ve cetveldeki işaret.
const CX = 108, CY = 122, R0 = 29, DR = 7, HALKA = 6;       // makara merkezi, en iç halka, halka aralığı, halka sayısı
const PX = 247, PY = 46, PR = 10;                           // dış makara
const FIS_UST = 76, FIS_ALT = 262, FK = 0.8;                // fişin kablo girişi: parkta / en altta; fiş ölçeği
const FISX = PX + PR, CETX = 316;                           // kablonun düşey ekseni, cetvel
const kutup = (a, rr) => [CX + rr * Math.cos((a * Math.PI) / 180), CY + rr * Math.sin((a * Math.PI) / 180)];
function reel(inis = 5) {
  const yer = (m) => FIS_UST + (FIS_ALT - FIS_UST) * Math.min(1, m / Math.max(inis, 0.5));
  const cizgi = Array.from({ length: Math.floor(inis * 2 + 0.01) + 1 }, (_, i) => i / 2);
  return `
  <svg class="sr-svg" viewBox="0 0 360 372" aria-hidden="true">
    <defs>
      <linearGradient id="sr-gok" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--sr-gok1)"/><stop offset="1" stop-color="var(--sr-gok2)"/></linearGradient>
      <linearGradient id="sr-ic" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--sr-ic1)"/><stop offset="1" stop-color="var(--sr-ic2)"/></linearGradient>
      <linearGradient id="sr-jant" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--sr-jant1)"/><stop offset="1" stop-color="var(--sr-jant2)"/></linearGradient>
    </defs>
    <rect width="360" height="372" fill="url(#sr-gok)"/>
    <path d="M0 0H226V226H0Z" fill="url(#sr-ic)"/>
    <path d="M0 240H214V372H0Z" fill="var(--sr-duvar)"/><path d="M0 226H230V240H0Z" fill="var(--sr-mermer)"/>
    <path d="M226 67V226M226 0V34" stroke="var(--sr-cerceve)" stroke-width="5"/>
    <rect x="206" y="60" width="52" height="7" rx="2" fill="var(--sr-mermer)"/>
    <path d="M0 352H360V372H0Z" fill="var(--sr-yer)"/>
    <ellipse cx="112" cy="356" rx="104" ry="6" fill="#000" opacity=".28"/>
    <image href="img/t10x.webp" x="8" y="250" width="206" height="107"/>
    <circle cx="${CX}" cy="${CY}" r="84" fill="var(--sr-kapak)" stroke="var(--line)" stroke-width="1.5"/>
    <g data-k="don">
      ${Array.from({ length: HALKA }, (_, n) => `<g data-halka="${n}"><circle cx="${CX}" cy="${CY}" r="${R0 + n * DR}" fill="none" stroke="#2f7fd6" stroke-width="6.4"/><circle cx="${CX}" cy="${CY}" r="${R0 + n * DR}" fill="none" stroke="#9cc9fa" stroke-width="1" stroke-dasharray="5 9" opacity=".6"/></g>`).join('')}
      ${[0, 60, 120, 180, 240, 300].map((a) => { const [x, y] = kutup(a, 74); return `<line x1="${CX}" y1="${CY}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="url(#sr-jant)" stroke-width="5" stroke-linecap="round" opacity=".82"/>`; }).join('')}
      <circle cx="${CX}" cy="${CY}" r="75" fill="none" stroke="url(#sr-jant)" stroke-width="6"/>
      <circle cx="${CX}" cy="${CY}" r="20" fill="var(--sr-kapak)" stroke="url(#sr-jant)" stroke-width="3"/>
      <circle cx="${CX}" cy="${CY - 12}" r="2.4" fill="var(--accent)"/><circle cx="${CX}" cy="${CY}" r="5" fill="var(--accent)"/>
    </g>
    <g class="sr-cet"><path d="M${CETX} ${FIS_UST}V${FIS_ALT}" stroke="var(--sr-ciz)" stroke-width="1.5"/>
      ${cizgi.map((m) => `<path d="M${CETX} ${yer(m).toFixed(1)}h${m % 1 ? 5 : 9}" stroke="var(--sr-ciz)" stroke-width="1.5"/>${m % 1 ? '' : `<text x="${CETX + 14}" y="${(yer(m) + 4).toFixed(1)}">${m}</text>`}`).join('')}</g>
    <path data-k="kablo" fill="none" stroke="#2f7fd6" stroke-width="6.4" stroke-linecap="round" stroke-linejoin="round"/>
    <path data-k="iz" fill="none" stroke="#b9dafc" stroke-width="1.5" stroke-dasharray="7 13" stroke-linecap="round" opacity=".7"/>
    <g data-k="kmak"><circle cx="${PX}" cy="${PY}" r="${PR - 2.5}" fill="var(--sr-kapak)" stroke="url(#sr-jant)" stroke-width="3"/><line x1="${PX - 4.5}" y1="${PY}" x2="${PX + 4.5}" y2="${PY}" stroke="var(--accent)" stroke-width="1.8"/></g>
    <g data-k="fis"><g transform="scale(${FK})">${plug(0, 0, 90)}</g></g>
    <path data-k="isaret" d="M${CETX - 3} 0l-8 -5v10z" fill="var(--accent)"/>
  </svg>`;
}

// Gösterilen metre cihazdan gelen değere yumuşakça yaklaşır; hareket sürerken iki haber arası (0,7 sn) tahminle
// doldurulur, geri sıçramaz. Ekran yeniden çizilse de kaldığı yerden sürer.
const G = { mm: null, hedef: 0, yon: 0, t: 0, inis: 5000, kare: 0, son: 0, el: null };
const azHareket = () => matchMedia('(prefers-reduced-motion: reduce)').matches && document.documentElement.dataset.motion !== 'force';

function sahneCiz() {
  const q = (k) => G.el.querySelector(`[data-k="${k}"]`);
  const don = q('don');
  if (!don) return;
  const f = Math.max(0, Math.min(1, G.mm / Math.max(G.inis, 1)));
  const dolu = 1 + (HALKA - 1) * (1 - f);                       // görünen halka (kesirli: en dıştaki solarak çıkar)
  G.el.querySelectorAll('[data-halka]').forEach((h, n) => h.setAttribute('opacity', Math.max(0, Math.min(1, dolu - n)).toFixed(2)));
  const rr = R0 + (dolu - 1) * DR;
  don.setAttribute('transform', `rotate(${((G.mm / 1050) * 540 % 360).toFixed(2)} ${CX} ${CY})`);
  q('kmak').setAttribute('transform', `rotate(${((G.mm / 69) * 90 % 360).toFixed(2)} ${PX} ${PY})`);
  // iki dairenin üst ortak dış teğeti
  const dx = PX - CX, dy = PY - CY, L = Math.hypot(dx, dy), a = Math.atan2(dy, dx) - Math.acos((rr - PR) / L);
  const n = [Math.cos(a), Math.sin(a)];
  const x1 = CX + rr * n[0], y1 = CY + rr * n[1], x2 = PX + PR * n[0], y2 = PY + PR * n[1];
  const fy = FIS_UST + (FIS_ALT - FIS_UST) * f;
  const d = `M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} A${PR} ${PR} 0 0 1 ${FISX} ${PY} L${FISX} ${fy.toFixed(1)}`;
  q('kablo').setAttribute('d', d); q('iz').setAttribute('d', d);
  q('iz').setAttribute('stroke-dashoffset', (-(G.mm * 0.17) % 20).toFixed(2));
  q('fis').setAttribute('transform', `translate(${FISX} ${fy.toFixed(1)})`);
  q('isaret').setAttribute('transform', `translate(0 ${fy.toFixed(1)})`);
}

function kareAt(t) {
  G.kare = 0;
  if (!G.el?.isConnected) return;
  const dt = Math.min(0.1, (t - (G.son || t)) / 1000);
  G.son = t;
  let h = G.hedef;
  if (G.yon) {
    h += G.yon * Math.min((performance.now() - G.t) / 1000, 1.5) * (G.yon > 0 ? 90 : 65);
    h = G.yon > 0 ? Math.min(Math.max(h, G.mm), Math.max(G.inis, G.hedef)) : Math.max(Math.min(h, G.mm), 0);
  }
  G.mm += (h - G.mm) * (1 - Math.exp(-dt * 4));
  if (!G.yon && Math.abs(h - G.mm) < 1) G.mm = h;
  sahneCiz();
  if (G.yon || G.mm !== h) G.kare = requestAnimationFrame(kareAt);
}

function sahneGuncelle(el, w, online) {
  const yon = online && w.state === 'aciliyor' ? 1 : online && w.state === 'sariyor' ? -1 : 0;
  const mm = Math.max(0, w.mm || 0);
  if (mm !== G.hedef || yon !== G.yon) G.t = performance.now();
  G.el = el.querySelector('.sr-sahne'); G.hedef = mm; G.yon = yon; G.inis = w.inis || 5000;
  if (G.mm === null || azHareket() || document.hidden) G.mm = mm;
  if (!G.el) return;
  sahneCiz();
  if (!G.kare) { G.son = 0; G.kare = requestAnimationFrame(kareAt); }
}

const isOnline = (w) => !!(w?.online && w.ts > 1.7e9 && Date.now() / 1000 - w.ts < 100);
const metre = (w) => Math.max(0, w?.mm || 0) / 1000;
const inisM = (w) => (w?.inis || 0) / 1000;
const doluluk = (w) => (w.bilinir && inisM(w) ? Math.min(100, (metre(w) / inisM(w)) * 100) : 0);
const sarimDizi = (w) => (Array.isArray(w?.cat) ? w.cat : null);   // [açık, elle tur (0 otomatik), tur, Y, orta µs, yön, kenar, parkta tur, 4. tur payı, kol, 1. tur payı, kaydırma]
// Bu imza değişmedikçe ekran yeniden çizilmez; yalnız metre/çubuk/zaman güncellenir (cat[2], cat[3] harekette sürekli değişir)
const sig = (M) => {
  const w = M.winder, yol = MOVING.includes(w?.state);
  return JSON.stringify([isOnline(w), w?.state, w?.hata, w?.bilinir, w?.inis, w?.son, boyunda(w), wifi(w).n, M.evW > 50, sarimDizi(w)?.filter((_, i) => i !== 2 && i !== 3), yol ? 0 : w?.dlT]);
};
// iniş boyuna varıldı mı (bir sensör adımı = 4,75 cm pay); wifi -82 dBm altı komutları geciktirir
const boyunda = (w) => !!(w?.bilinir && w.inis && w.mm >= w.inis - 48);
const wifi = (w) => { const r = w?.rssi || 0; return !r ? { n: 0, t: '–' } : r < -82 ? { n: 1, t: 'Zayıf' } : r < -72 ? { n: 2, t: 'Orta' } : { n: 3, t: 'İyi' }; };
let drawn = '', drawnAyar = '';
let cvNo = null;            // cihazın son yanıt numarası: yenisi gelince sonuç ekranda gösterilir
const OLAGAN = ['tamam', 'iniyor', 'toplanıyor'];
const SONUC = { tamam: 'tamamlandı', durdu: 'kablo akmadı, durdu', akim: 'motor zorlandı', dur: 'elle durduruldu', makara: 'kablo makarada boşaldı', sure: 'süre aşımı', geri: 'takıldı, gevşeklik geri sarıldı' };

// Pi yalnız "iletildi" der; komutu cihazın kabul edip etmediği winder/state.cv = [no, komut, sonuç] ile gelir
function cihazYaniti(w) {
  const cv = w?.cv;
  if (!Array.isArray(cv)) return;
  if (cvNo !== null && cv[0] !== cvNo && cv[2] && !OLAGAN.includes(cv[2])) toast(`Cihaz: ${cv[2]}`);
  cvNo = cv[0];
}


// Son toplamanın karnesi: cihaz her 0,5 m'de geçen süreyi (ms) verir. Sensör 47,5 mm'de bir saydığı için dilimdeki gerçek yol nabızdan bulunur.
const T_REF = 82, T_YAVAS = 95;                  // sağlıklı toplama 75–82 sn (2026-12-14 ölçümü); 95'i geçerse bakılmalı
function karne(w) {
  const D = w?.dlT;
  if (!Array.isArray(D) || MOVING.includes(w.state) || w.mm > 60) return null;
  const adim = w.mmn || 47.5, K = Math.round((w.inis || 5000) / adim), yol = [];
  for (let k = 1; k <= K; k++) { const i = Math.min(11, Math.floor((k * adim) / 500)); yol[i] = (yol[i] || 0) + adim; }
  const hiz = yol.map((y, i) => (D[i] > 0 && y > 240 ? (y / D[i]) * 100 : y > 240 ? 0 : null)).filter((h) => h !== null);   // cm/sn; yarım dilimden kısa artık sayılmaz
  if (!hiz.length || hiz.some((h) => !h)) return null;                       // yarım toplama: karne çıkmaz
  return { sn: D.reduce((a, b) => a + b, 0) / 1000, hiz: hiz.reverse() };   // sarım sırası: aşağıdan yukarı
}
function karneKart(w) {
  const k = karne(w);
  if (!k) return '';
  const tepe = Math.max(...k.hiz, 8), orta = k.hiz.reduce((a, b) => a + b, 0) / k.hiz.length;
  const yavas = k.sn > T_YAVAS, zor = k.hiz.findIndex((h, i) => i > 0 && h < orta * 0.6);
  const [cls, yazi] = yavas ? ['bad', 'Yavaşladı'] : zor > 0 ? ['mid', 'Zorlandı'] : ['good', 'Düzgün'];
  const not = yavas ? `Sağlıklı toplama ${T_REF} saniye civarında. Kablo kirlenmiş, soğuktan sertleşmiş ya da üst üste binmiş olabilir.`
    : zor > 0 ? `${num(zor * 0.5, 1)} m sarıldığında belirgin yavaşladı; kabloya orada bak.` : `Sağlıklı toplama 75–${T_REF} saniye sürer. ${T_YAVAS} saniyeyi geçerse burası uyarır.`;
  return `<div class="card sr-karne"><div class="card-head"><h2>Son toplama</h2><span class="badge ${cls}">${yazi}</span></div>
    <div class="sr-sure"><b>${num(k.sn, 0)}</b><span>saniye · ortalama ${num(orta, 1)} cm/sn</span></div>
    <div class="sr-cub" role="img" aria-label="Sarım boyunca hız, saniyede cm">${k.hiz.map((h, i) => `<i class="${i === zor ? 'z' : ''}" style="height:${((h / tepe) * 100).toFixed(0)}%"><em>${num(h, 1)}</em></i>`).join('')}</div>
    <div class="sr-cub-alt"><span>Kalkış, en ağır yük</span><span>Park</span></div>
    <p class="cumle">${not}</p></div>`;
}

// Firebase diziyi parça parça da gönderebilir; son = [mm, h1, h2, tepe, sonuç, ort, taban, ms, %]
function sonSatir(w) {
  const n = w.son;
  return !n || n[4] === '-' || !(n[7] > 0) ? '' : `${num(n[0] / 10, 0)} cm · ${num(n[7] / 1000, 1)} sn · ${SONUC[n[4]] || esc(n[4])}`;
}
function infoLine(w) {
  const eski = Date.now() / 1000 - w.ts > 60 ? ` · ${ago(w.ts)}` : '';
  if (!w.bilinir) return `<b>–</b><span>konum bilinmiyor${eski}</span>`;
  if (w.mm < -24) return `<b>${num(-w.mm / 10, 0)}<small>cm</small></b><span>park noktasının üstünde${eski}</span>`;
  return `<b>${num(metre(w), 2)}<small>m</small></b><span>iniş boyu ${num(inisM(w), 2)} m${eski}</span>`;
}

const SORU = {
  indir: 'Kablo inecek. Altında kimse yok, araç üstü boş mu?',
  topla: 'Soket araçtan çıkarıldı mı? Kablo toplanacak.',
  burasi_park: 'Soket şu an yukarıda, yuvanın ağzında mı? Konum 0 sayılacak; yanlışsa Topla kabloyu yarıda bırakır ya da yuvayı zorlar.',
  makara_bos: 'Kablonun tamamı dışarıda mı? Makara boş sayılacak; yanlışsa çatal kabloyu yanlış tura sarar.',
};
function bagla(el, app) {
  const send = async (b, action) => {
    if (action !== 'dur') b.disabled = true;
    try {
      const r = await app.store.command('sarici', action);
      toast(r.ok ? (action === 'dur' ? 'Dur komutu gitti' : 'Komut cihaza gitti') : (r.msg || 'Başarısız'));
      if (r.needKey) app.go('ayarlar');
    } catch { toast('Komut gönderilemedi'); }
    app.refresh();
  };
  el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.a;
    if (SORU[a] && !confirm(SORU[a])) return;
    send(b, a);
  }));
  const alan = (kaydet, girdi, komut, az, cok, uyari) => el.querySelector(kaydet)?.addEventListener('click', (e) => {
    const v = parseFloat(String(el.querySelector(girdi).value).replace(',', '.'));
    if (!(v >= az && v <= cok)) { toast(uyari); return; }
    send(e.currentTarget, `${komut}:${v.toFixed(2)}`);
  });
  alan('#kc-kaydet', '#kc-inis', 'inis', 0.5, 5.6, 'İniş boyu 0,5–5,6 m arası olmalı');
  alan('#kc-tur0-k', '#kc-tur0', 'catal_tur0', 1, 16, '1–16 tur arası olmalı');
}

export function renderSarici(el, M, app) {
  const w = M.winder || {}, online = isOnline(w), wf = wifi(w);
  const st = STATES[w.state] || { t: w.t || 'Bilinmiyor', cls: 'mid', ic: 'reel' };
  const charging = M.evW > 50, moving = online && MOVING.includes(w.state), offMove = !online || charging || moving;
  cihazYaniti(w);
  drawn = sig(M);
  const uyari = [
    online && w.hata ? alertBox('warn', 'alert', 'Hata', esc(w.hata)) : '',
    online && !w.bilinir ? alertBox('warn', 'alert', 'Konum bilinmiyor', 'Sarıcı ayarları › İnce ayar ile yukarı al; soket yuvaya yanaşınca Konum ve boy › Burası park\'a bas.') : '',
    online && wf.n === 1 ? alertBox('warn', 'wifi', 'Wi-Fi zayıf', `${num(w.rssi, 0)} dBm: komut gecikebilir ya da kaybolabilir. 5 saniyede hareket yoksa yeniden bas.`) : '',
    charging ? alertBox('warn', 'bolt', 'Şarj sürüyor', 'Şarj bitmeden kablo hareket etmez. Dur her zaman çalışır.') : '',
  ].join('');
  el.innerHTML = `
    <div class="card sr-ana">
      <div class="sr-sahne${online ? '' : ' bagsiz'}">${reel(inisM(w) || 5)}
        <div class="sr-ust"><span class="badge ${online ? st.cls : 'bad'}">${icon(online ? st.ic : 'power')}${online ? st.t : 'Kapalı'}</span>
          ${online ? `<span class="sr-wifi n${wf.n}" role="img" aria-label="Wi-Fi ${wf.t}"><i></i><i></i><i></i></span>` : ''}</div>
      </div>
      <div class="sr-pano">
        ${online ? `<div class="sr-metre" id="kc-bilgi">${infoLine(w)}</div>
          <div class="progress"><i id="kc-cubuk" style="width:${doluluk(w)}%"></i></div>
          <div class="sr-dugme">
            <button class="sr-btn" data-a="indir" ${offMove || !w.bilinir || boyunda(w) ? 'disabled' : ''}>${icon('downArrow')}<span>İndir</span></button>
            <button class="sr-btn ana" data-a="topla" ${offMove || !w.bilinir || (w.state === 'sarili' && w.mm <= 0) ? 'disabled' : ''}>${icon('up')}<span>Topla</span></button>
            <button class="sr-btn dur ${moving ? 'aktif' : ''}" data-a="dur">${icon('stop')}<span>Dur</span></button>
          </div>`
    : `<b class="kc-kapali">Kablo çekici kapalı</b><p class="cumle" style="margin-top:4px">Kart açılıp Wi-Fi'ye bağlanınca düğmeler burada belirir. ${w.ts > 1.7e9 ? `Son haber ${ago(w.ts)}.` : 'Henüz haber gelmedi.'}</p>`}
      </div>
    </div>
    ${uyari ? `<div class="alerts sr-uyari">${uyari}</div>` : ''}
    ${online ? karneKart(w) : ''}
    <button class="card sr-git" data-git>${icon('settings')}<div><b>Sarıcı ayarları</b><span>İnce ayar, iniş boyu, çatal, bakım, güvenlik</span></div>${icon('chevron')}</button>`;
  sahneGuncelle(el, w, online);
  el.querySelector('[data-git]').onclick = () => { location.hash = 'sarici-ayar'; };
  bagla(el, app);
}

// ---------------------------------------------------------------- Ayarlar ekranı
// Denenip onaylanan değerler (2026-12-14). Bir şey değişip sarım bozulursa buraya dönülür: [ad, oku, iyi değer, yaz, geri alma komutu]
const CALISAN = [
  ['İniş boyu', (w) => inisM(w), 5, (v) => `${num(v, 2)} m`, 'inis:5.00'],
  ['Çatal', (w) => (w.cat[0] && !w.cat[1] ? 1 : 0), 1, (v) => (v ? 'Otomatik' : 'Otomatik değil'), 'catal_tur:0'],
  ['Turları pencereye kaydır', (w) => w.cat[11], 1, (v) => `${num(v, 0)} mm`, 'catal_kay:1'],
  ['1. turda geri dur', (w) => w.cat[10], 4, (v) => `${num(v, 0)} mm`, 'catal_ilk:4'],
  ['4. turda geri dur', (w) => w.cat[8], 0, (v) => `${num(v, 0)} mm`, 'catal_son:0'],
  ['Kol ortası', (w) => w.cat[4], 1780, (v) => `${num(v, 0)} µs`, 'catal_orta:1780'],
  ['Takılı çatal', (w) => w.cat[9], 40, (v) => `${num(v, 0)} mm`, 'catal_kol:40'],
  ['Servo yönü', (w) => w.cat[5], -1, (v) => (v > 0 ? 'düz' : 'ters'), 'catal_yon'],
  ['İlk tur kenarı', (w) => (w.cat[6] ? 1 : 0), 0, (v) => (v ? 'değişmiş' : 'ilk ayar'), 'catal_bas'],
  ['Parkta sarılı tur', (w) => w.cat[7], 4.93, (v) => num(v, 2), 'catal_tur0:4.93'],
].map(([ad, oku, iyi, yaz, komut]) => ({ ad, oku: (w) => { const v = oku(w); return v == null ? null : Number(v); }, iyi, yaz, komut }));
const farkli = (w) => CALISAN.filter((c) => { const v = c.oku(w); return v != null && Math.abs(v - c.iyi) > 0.006; });

const acik = new Set();                            // açık bölümler yeniden çizimde korunur
const bolum = (id, ic, ad, oz, govde) => `<div class="card ay${acik.has(id) ? ' acik' : ''}" data-bolum="${id}">
  <button class="ay-b" aria-expanded="${acik.has(id)}">${icon(ic)}<div><b>${ad}</b><span>${oz}</span></div>${icon('chevron')}</button><div class="ay-g">${govde}</div></div>`;
const satir = (ad, alt, sag) => `<div class="field"><div><label>${ad}</label><small>${alt}</small></div>${sag}</div>`;
const artiEksi = (komut, v, az, cok, birim, adim = 1) => `<span class="sr-ae"><button class="btn sm ghost" data-a="${komut}:${Math.max(az, v - adim)}" ${v <= az ? 'disabled' : ''} aria-label="Azalt">−</button><b>${num(v, 0)}<small>${birim}</small></b><button class="btn sm ghost" data-a="${komut}:${Math.min(cok, v + adim)}" ${v >= cok ? 'disabled' : ''} aria-label="Artır">+</button></span>`;
const girdi = (id, dugme, yer, etiket) => `<span class="sr-gir"><input class="input num" id="${id}" inputmode="decimal" placeholder="${yer}" aria-label="${etiket}"><button class="btn sm ghost" id="${dugme}">Kaydet</button></span>`;
const seritMetre = (w, online) => (!online ? 'bağlantı yok' : !w.bilinir ? 'konum bilinmiyor' : `${num(metre(w), 2)} m aşağıda`);

export function renderSariciAyar(el, M, app) {
  const w = M.winder || {}, online = isOnline(w), st = STATES[w.state] || STATES.bilinmiyor, wf = wifi(w);
  const charging = M.evW > 50, moving = online && MOVING.includes(w.state);
  const off = !online || charging || moving ? 'disabled' : '', bekle = !online || moving ? 'disabled' : '';
  const cat = online ? sarimDizi(w) : null;
  cihazYaniti(w);
  drawnAyar = sig(M);
  const adimB = (a, ic, t) => `<button class="btn ghost" data-a="${a}" ${off}>${icon(ic)}${t}</button>`;
  const B = { gunluk: '', sarim: '', bakim: '', bilgi: '' };
  if (online) {
    B.gunluk = bolum('ince', 'up', 'İnce ayar', 'Kabloyu 5 ya da 20 cm oynat',
      `<p class="hint">Soket şarj ağzına tam yetişmediğinde ya da yuvaya biraz uzak kaldığında kullan.</p>
      <div class="btn-grid kc-adim">${adimB('asagi:50', 'downArrow', '5 cm sal')}${adimB('yukari:50', 'up', '5 cm topla')}${adimB('asagi:200', 'downArrow', '20 cm sal')}${adimB('yukari:200', 'up', '20 cm topla')}</div>`)
      + bolum('konum', 'gauge', 'Konum ve boy', `İniş boyu ${num(inisM(w), 2)} m`,
        satir('İniş boyu (m)', 'Soket şarj ağzına rahat yetişsin, fazlası yerde kalmasın.', girdi('kc-inis', 'kc-kaydet', num(inisM(w), 2), 'İniş boyu (m)'))
        + satir('Burası park', 'Soket yukarıda, yuvanın ağzındayken bas: konum 0 olur.', `<button class="btn sm ghost" data-a="burasi_park" ${bekle}>${icon('lock')}Sıfırla</button>`)
        + satir('Makara boş', 'Kablonun tamamı dışarıdayken bas: çatal 1. turdan başlar. Makarada 10–15 cm kalması sorun değil.', `<button class="btn sm ghost" data-a="makara_bos" ${bekle}>Ayarla</button>`));
  }
  if (cat) {
    const [ac, elle, , , orta, yon, oda, tur0, son = 0, kol = 40, ilk, kay] = cat, fark = farkli(w);
    const durum = !ac ? 'Kapalı, servo boşta' : elle === 5 ? 'Servo tam ortada' : elle ? `Kol elle ${elle}. turda` : 'Otomatik, yivi izliyor';
    const t = (k, ad) => `<button class="btn ghost ${ac && elle === k ? 'aktif' : ''}" data-a="catal_tur:${k}" ${bekle}>${ad}</button>`;
    B.sarim = bolum('iyi', fark.length ? 'alert' : 'check', 'Çalışan ayarlar', fark.length ? `${fark.length} ayar değişmiş` : 'Hepsi denenmiş değerinde',
      `<p class="hint">14 Aralık 2026'da yarım ağırlıkla denenip onaylanan değerler. Sarım bozulursa önce buraya bak, değişeni geri al.</p>
      <div class="sr-liste">${CALISAN.map((c) => { const v = c.oku(w), f = fark.includes(c); return `<div class="${f ? 'f' : ''}"><span>${c.ad}</span><b>${v == null ? '–' : c.yaz(v)}</b>${f ? `<button class="btn sm ghost" data-a="${c.komut}" ${bekle}>Geri al: ${c.yaz(c.iyi)}</button>` : icon('check')}</div>`; }).join('')}</div>`)
      + bolum('catal', 'reel', 'Çatal ince ayarı', durum,
        `<p class="hint">Çatal, kabloyu makaradaki yive yönlendirir. Kablo düzgün sarılıyorsa dokunma.</p>
        ${satir('Çatal', durum, `<button class="btn sm ghost" data-a="catal:${ac ? 0 : 1}">${ac ? 'Kapat' : 'Aç'}</button>`)}
        ${kay == null ? '' : satir('Turları pencereye kaydır', 'Kablo önceki turun üstüne biniyorsa artır, arada boşluk kalıyorsa azalt.', artiEksi('catal_kay', Number(kay), 0, 6, 'mm'))}
        ${ilk == null ? '' : satir('1. turda geri dur', 'İlk turda kablo kenara sıkışıyorsa artır, 2. yive kaçıyorsa azalt. 5 mm\'yi geçme.', artiEksi('catal_ilk', Number(ilk), 0, 12, 'mm'))}
        ${satir('4. turda geri dur', 'Pencere kenarında servo vınlıyor ya da kol dayanıyorsa artır.', artiEksi('catal_son', Number(son), 0, 10, 'mm'))}`);
    B.bakim = bolum('kurulum', 'settings', 'Çatal kurulumu', 'Yalnız servo ya da kol sökülünce',
      `<p class="hint">Kolu sırayla 1–4. tura götür, çatal o yivin tam karşısında mı bak. Kaymışsa ortayı düzelt. Bitince <b>Otomatik</b>'e bas.</p>
      <div class="btn-grid sr-dort">${[1, 2, 3, 4].map((k) => t(k, `${k}. tur`)).join('')}</div>
      <div class="btn-grid kc-adim" style="margin-top:8px">${t(5, 'Orta (kolu tak)')}<button class="btn ghost ${ac && !elle ? 'aktif' : ''}" data-a="catal_tur:0">Otomatik</button></div>
      ${satir('Kol ortası', 'Çatal bütün turlarda aynı yöne kayıksa düzelt.', artiEksi('catal_orta', Number(orta), 1000, 2000, 'µs', 10))}
      ${satir('Takılı çatal', kol < 37 ? 'Makaralı yeni çatal (32 mm)' : 'İlk çatal (40 mm)', `<button class="btn sm ghost" data-a="catal_kol:${kol < 37 ? 40 : 32}">${kol < 37 ? 'Eski çatal' : 'Yeni çatal'}</button>`)}
      ${satir('Servo yönü', `1. tur düğmesi kolu yanlış kenara götürüyorsa çevir (${yon > 0 ? 'düz' : 'ters'}).`, '<button class="btn sm ghost" data-a="catal_yon">Çevir</button>')}
      ${satir('İlk tur kenarı', `Servo yönüyle birlikte ayarlandı (${oda ? 'değişmiş' : 'ilk ayar'}).`, '<button class="btn sm ghost" data-a="catal_bas">Değiştir</button>')}
      ${satir('Parkta sarılı tur', `Soket parktayken makaradaki tur sayısı (${num(Number(tur0), 2)}).`, girdi('kc-tur0', 'kc-tur0-k', num(Number(tur0), 2), 'Parkta sarılı tur'))}`);
  }
  if (online) {
    B.bakim += bolum('bakim', 'refresh', 'Makarayı elle sarma', 'Koruma kapalı, yalnız bakımda',
      `<p class="hint">Makarayı sıfırdan sararken ya da yivden kayan kabloyu düzeltirken kullan. Kablo inmese de makara döner; kabloyu elinle yive yerleştir. Bitince soketi yuvaya oturt, <b>Burası park</b>'a bas.</p>
      <div class="btn-grid kc-adim">${adimB('sarim_gevset:50', 'downArrow', '5 cm gevşet')}${adimB('sarim_sar:50', 'up', '5 cm sar')}${adimB('sarim_gevset:200', 'downArrow', '20 cm gevşet')}${adimB('sarim_sar:200', 'up', '20 cm sar')}</div>`);
  }
  B.bilgi = bolum('guven', 'shield', 'Güvenlik kuralları', charging ? 'Şarj sürüyor, kablo kilitli' : 'Şarj yok, kablo komut alabilir',
    `<div class="alerts">${alertBox(charging ? 'warn' : 'ok', 'bolt', charging ? 'Şarj sürüyor' : 'Şarj yok', charging ? 'Şarj bitmeden kablo indirilip toplanamaz (Dur her zaman çalışır).' : 'Kablo çekici komut alabilir.')}
      ${alertBox('info', 'lock', 'Parktayken şarj açılmaz', 'Kablo yukarıdayken, hareket hâlindeyken ya da hatada Togg prizi uzaktan açılamaz.')}
      ${alertBox('info', 'bell', 'Şarj bitince', 'Pi "şarj bitti" bildirimi gönderir; kablo aşağıdaysa tek dokunuşla toplayabilirsin.')}</div>`)
    + (online ? bolum('cihaz', 'info', 'Cihaz', `Wi-Fi ${wf.t.toLocaleLowerCase('tr')}`,
      `<div class="sr-liste"><div><span>Wi-Fi sinyali</span><b>${num(w.rssi, 0)} dBm</b></div><div><span>Yerel adres</span><b>${esc(w.ip || '–')}</b></div>
      <div><span>Toplama / iniş gücü</span><b>%${num(w.hz?.[0], 0)} / %${num(w.hz?.[1], 0)}</b></div>${sonSatir(w) ? `<div><span>Son hareket</span><b>${sonSatir(w)}</b></div>` : ''}</div>`) : '');
  const grup = (ad, g) => (g ? `<h3 class="sr-baslik">${ad}</h3><div class="sr-grup">${g}</div>` : '');
  el.innerHTML = `
    <div class="sr-serit"><button class="icon-btn" data-geri aria-label="Sarıcıya dön">${icon('chevron')}</button>
      <div><b>${online ? st.t : 'Kapalı'}</b><span id="sr-serit-m">${seritMetre(w, online)}</span></div>
      <button class="sr-sdur ${moving ? 'aktif' : ''}" data-a="dur" ${online ? '' : 'disabled'}>${icon('stop')}Dur</button></div>
    ${online ? '' : `<div class="alerts sr-uyari" style="margin-top:12px">${alertBox('warn', 'power', 'Kablo çekici kapalı', 'Ayarlar, kart Wi-Fi\'ye bağlanınca görünür.')}</div>`}
    ${grup('Günlük', B.gunluk)}${grup('Sarım', B.sarim)}${grup('Bakım', B.bakim)}${grup('Bilgi', B.bilgi)}`;
  el.querySelector('[data-geri]').onclick = () => { location.hash = 'sarici'; };
  el.querySelectorAll('.ay-b').forEach((b) => b.addEventListener('click', () => {
    const k = b.parentElement, id = k.dataset.bolum;
    if (!acik.delete(id)) acik.add(id);
    k.classList.toggle('acik', acik.has(id)); b.setAttribute('aria-expanded', acik.has(id));
  }));
  bagla(el, app);
}

// Canlı veri: durum aynıysa yalnız metre, çubuk ve "kaç sn önce" güncellenir
export function updateSarici(el, M) {
  if (sig(M) !== drawn) return false;
  const w = M.winder;
  if (!isOnline(w)) return true;
  cihazYaniti(w);
  sahneGuncelle(el, w, true);
  const b = el.querySelector('#kc-bilgi'); if (b) b.innerHTML = infoLine(w);
  const c = el.querySelector('#kc-cubuk'); if (c) c.style.width = `${doluluk(w)}%`;
  return true;
}
export function updateSariciAyar(el, M) {
  if (sig(M) !== drawnAyar) return false;
  cihazYaniti(M.winder);
  const m = el.querySelector('#sr-serit-m'); if (m) m.textContent = seritMetre(M.winder || {}, isOnline(M.winder));
  return true;
}
