// Kablo çekici (ESP32-C3, Kablo Sarıcı projesi). İki ekran:
//   #sarici        makara (göbeğinde durum ve metre), İndir / Dur / Topla, son toplamanın hız karnesi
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

// Makara: cad/baski_*.scad ölçüleriyle Blender'da alınmış iki katman (368 mm'lik kare). Gövde gerçek devriyle döner;
// mavi kablo halkası sarılı kalan boyu gösterir (parkta tam tur, iniş boyunda boş).
const CEVRE = 2 * Math.PI * 173.2, DEV_M = 4.93 / 5 * 360;       // halka çevresi; bir metre kabloda makaranın dönüşü (derece)
const makara = (gobek) => `<div class="sr-makara">
    <img src="img/sarici-makara.webp" alt="" data-k="don" width="800" height="800">
    <svg data-k="kab" viewBox="0 0 368 368" aria-hidden="true"><defs><mask id="sr-m" maskUnits="userSpaceOnUse" x="0" y="0" width="368" height="368"><circle data-k="yay" cx="184" cy="184" r="173.2" fill="none" stroke="#fff" stroke-width="17" stroke-linecap="round" transform="rotate(-90 184 184)"/></mask></defs>
      <image href="img/sarici-kablo.webp" width="368" height="368" mask="url(#sr-m)"/></svg>
    <i class="sr-isik"></i><div class="sr-gobek" id="kc-bilgi">${gobek}</div></div>`;

// Gösterilen metre cihazdan gelen değere yumuşakça yaklaşır; hareket sürerken iki haber arası (0,7 sn) tahminle
// doldurulur, geri sıçramaz. Ekran yeniden çizilse de kaldığı yerden sürer.
const G = { mm: null, hedef: 0, yon: 0, t: 0, inis: 5000, kare: 0, son: 0, el: null, v: 0, h0: null, t0: 0 };
// makaranın dönüşü süs değil, durum göstergesi: cihazda 'animasyonları azalt' açık olsa da akıcı döner
const azHareket = () => false;

function sahneCiz() {
  const q = (k) => G.el.querySelector(`[data-k="${k}"]`), don = q('don'), yay = q('yay'), m = q('m'), kab = q('kab');
  if (!don) return;
  const dolu = 1 - Math.max(0, Math.min(1, G.mm / Math.max(G.inis, 1)));
  const aci = ((G.mm / 1000) * DEV_M % 360).toFixed(2);
  don.style.transform = `rotate(${aci}deg)`;
  if (kab) kab.style.transform = `rotate(${aci}deg)`;            // kablo halkası da makarayla döner (GPU'da, akıcı)
  const ilr = G.el.closest('.sr-ana')?.querySelector('.sr-tus.aktif [data-k="ilr"]');   // etkin düğmedeki ilerleme
  if (ilr) ilr.style.transform = `scaleX(${(G.yon > 0 ? 1 - dolu : dolu).toFixed(3)})`;
  yay.style.display = dolu < 0.004 ? 'none' : '';
  yay.setAttribute('stroke-dasharray', dolu > 0.996 ? 'none' : `${(dolu * CEVRE).toFixed(1)} ${CEVRE.toFixed(1)}`);
  if (m) m.textContent = num(G.mm / 1000, 2);                    // rakam da makarayla birlikte akar
}

function kareAt(t) {
  G.kare = 0;
  if (!G.el?.isConnected) return;
  const dt = Math.min(0.1, (t - (G.son || t)) / 1000);
  G.son = t;
  let h = G.hedef;
  if (G.yon) {
    // hareket: ölçülen hızla sabit akış + küçük yumuşak düzeltme (sıçrama/duraklama yok)
    const tahmin = G.hedef + G.yon * G.v * Math.min((performance.now() - G.t) / 1000, 1.2);
    let hiz = G.yon * G.v + (tahmin - G.mm) * 1.2;
    if (G.yon * hiz < 0) hiz = 0;                                  // hareket yönünün tersine asla gitme
    G.mm += hiz * dt;
    G.mm = G.yon > 0 ? Math.min(G.mm, Math.max(G.inis, G.hedef)) : Math.max(G.mm, 0);
    h = G.mm;
  } else {
    G.mm += (h - G.mm) * (1 - Math.exp(-dt * 5));
    if (Math.abs(h - G.mm) < 1) G.mm = h;
  }
  sahneCiz();
  if (G.yon || G.mm !== h) G.kare = requestAnimationFrame(kareAt);
}

function sahneGuncelle(el, w, online) {
  const yon = online && w.state === 'aciliyor' ? 1 : online && w.state === 'sariyor' ? -1 : 0;
  const mm = Math.max(0, w.mm || 0);
  const simdi = performance.now();
  if (yon !== G.yon) { G.v = yon > 0 ? 77 : yon < 0 ? 62 : 0; G.h0 = mm; G.t0 = simdi; }   // tipik hız (mm/sn) ile başla
  else if (yon && mm !== G.hedef && simdi - G.t0 > 300) {                  // ölçülen hıza yavaşça uy
    const v = Math.abs(mm - G.h0) / ((simdi - G.t0) / 1000);
    if (v > 10 && v < 250) G.v += (v - G.v) * 0.35;
    G.h0 = mm; G.t0 = simdi;
  }
  if (mm !== G.hedef || yon !== G.yon) G.t = simdi;
  G.el = el.querySelector('.sr-makara'); G.hedef = mm; G.yon = yon; G.inis = w.inis || 5000;
  if (G.el) { G.el.classList.toggle('iner', yon > 0); G.el.classList.toggle('topl', yon < 0); }
  if (G.mm === null || azHareket() || document.hidden) G.mm = mm;
  if (!G.el) return;
  sahneCiz();
  if (!G.kare) { G.son = 0; G.kare = requestAnimationFrame(kareAt); }
}

const isOnline = (w) => !!(w?.online && w.ts > 1.7e9 && Date.now() / 1000 - w.ts < 100);
const metre = (w) => Math.max(0, w?.mm || 0) / 1000;
const inisM = (w) => (w?.inis || 0) / 1000;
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
const SONUC = { tamam: 'tamamlandı', durdu: 'kablo sarılamadı', akim: 'motor zorlandı', dur: 'elle durduruldu', makara: 'kablo makarada boşaldı', sure: 'süre aşımı', geri: 'kablo inemedi, gevşeklik geri sarıldı' };
// Son hareketin sonucu, yöne ve vardığı yere göre: Topla parkta bittiyse (soket oturunca motor durur) "parkta"
function sonuc(w, o) {
  const yon = String(w?.kay || '').split(' | ').pop().charAt(0);   // I = İndir, T = Topla/ince ayar, S = sarım bakımı
  if (w?.state === 'sarili' && ['tamam', 'durdu', 'akim'].includes(o)) return 'parkta';
  if (o === 'durdu') return yon === 'I' ? 'kablo inemedi' : 'kablo sarılamadı';
  return SONUC[o] || esc(o || '');
}

// Pi yalnız "iletildi" der; komutu cihazın kabul edip etmediği winder/state.cv = [no, komut, sonuç] ile gelir
function cihazYaniti(w) {
  const cv = w?.cv;
  if (!Array.isArray(cv)) return;
  if (cvNo !== null && cv[0] !== cvNo && cv[2] && !OLAGAN.includes(cv[2])) toast(`Cihaz: ${cv[2]}`);
  cvNo = cv[0];
}


// Son toplamanın karnesi: cihaz her 0,5 m'de geçen süreyi (ms) verir. Sensör 47,5 mm'de bir saydığı için dilimdeki gerçek yol nabızdan bulunur.
// sağlıklı toplama metre başına ~16 sn (2026-12-14: 5,0 m 75–82 sn; 2026-12-16: 5,5 m 87–89 sn); 19 sn/m'yi geçerse bakılmalı
const tRef = (w) => Math.round(16.4 * (w?.inis || 5000) / 1000), tYavas = (w) => Math.round(19 * (w?.inis || 5000) / 1000);
function karne(w) {
  const D = w?.dlT;
  if (!Array.isArray(D) || MOVING.includes(w.state) || w.mm > 60) return null;
  const adim = w.mmn || 47.5, K = Math.round((w.inis || 5000) / adim), yol = [];
  for (let k = 1; k <= K; k++) { const i = Math.min(11, Math.floor((k * adim) / 500)); yol[i] = (yol[i] || 0) + adim; }
  const hiz = yol.map((y, i) => (D[i] > 0 && y > 240 ? (y / D[i]) * 100 : y > 240 ? 0 : null)).filter((h) => h !== null);   // cm/sn; yarım dilimden kısa artık sayılmaz
  if (!hiz.length || hiz.some((h) => !h)) return null;                       // yarım toplama: karne çıkmaz
  return { sn: D.reduce((a, b) => a + b, 0) / 1000, hiz: hiz.reverse() };   // sarım sırası: aşağıdan yukarı
}
// Son toplama yalnız yavaşsa ya da bir yerde belirgin zorlandıysa uyarı olarak görünür (2026-12-16: kart kaldırıldı)
function yavasUyari(w) {
  const k = karne(w);
  if (!k) return '';
  const orta = k.hiz.reduce((a, b) => a + b, 0) / k.hiz.length, T = tRef(w);
  const zor = k.hiz.findIndex((h, i) => i > 0 && h < orta * 0.6);
  if (k.sn > tYavas(w)) return alertBox('warn', 'alert', 'Son toplama yavaştı', `${num(k.sn, 0)} saniye sürdü, normali ${T} saniye civarı. Kablo kirlenmiş, soğuktan sertleşmiş ya da üst üste binmiş olabilir.`);
  if (zor > 0) return alertBox('warn', 'alert', 'Toplamada zorlandı', `${num(zor * 0.5, 1)} m sarıldığında belirgin yavaşladı; kabloya orada bak.`);
  return '';
}

// Firebase diziyi parça parça da gönderebilir; son = [mm, h1, h2, tepe, sonuç, ort, taban, ms, %]
function sonSatir(w) {
  const n = w.son;
  return !n || n[4] === '-' || !(n[7] > 0) ? '' : `${num(n[0] / 10, 0)} cm · ${num(n[7] / 1000, 1)} sn · ${sonuc(w, n[4])}`;
}
// Makaranın göbeğindeki yazı; metre sahneCiz ile akar
function gobek(w, online, st) {
  if (!online) return '<b class="y">Kapalı</b><span>bağlantı yok</span>';
  if (!w.bilinir) return `<span class="${st.cls}">${st.t}</span><b class="y">Konum yok</b><span>Burası park'a bas</span>`;
  if (w.state === 'sarili') return `<b class="y">Parkta</b><span>${w.mm < -24 ? `${num(-w.mm / 10, 0)} cm yukarıda` : 'kablo toplu'}</span>`;
  const renk = w.state === 'aciliyor' ? 'ind' : w.state === 'sariyor' ? 'top' : st.cls;
  return `<span class="${renk}">${st.t}</span><b><i data-k="m">${num(metre(w), 2)}</i><small>m</small></b><span>${MOVING.includes(w.state) ? 'dışarıda' : 'kablo dışarıda'}</span>`;
}
// Makaranın altındaki üç kısa bilgi
function bilgiler(w) {
  const wf = wifi(w), iner = w.state === 'aciliyor', n = w.son;
  const sn = MOVING.includes(w.state) ? Math.max(0, iner ? (w.inis - w.mm) / 78 : w.mm / 64) : 0;      // ölçülen ortalama hızlar, mm/sn
  const orta = sn ? ['Kalan süre', `≈ ${num(Math.ceil(sn / 5) * 5, 0)}`, 'sn', iner ? 'inişin bitmesine' : 'parka'] : n?.[7] > 0 ? ['Son hareket', num(n[7] / 1000, 0), 'sn', sonuc(w, n[4])] : ['Son hareket', '–', '', ''];
  return [['İniş boyu', num(inisM(w), 2), 'm', 'ayarlı uzunluk'], orta, ['Wi-Fi', wf.t, '', w.rssi ? `${num(w.rssi, 0)} dBm` : '']]
    .map(([a, b, c, d]) => `<div><span>${a}</span><b>${b}${c ? `<small>${c}</small>` : ''}</b><em>${esc(d)}</em></div>`).join('');
}

const SORU = {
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
    online ? yavasUyari(w) : '',
    charging ? alertBox('warn', 'bolt', 'Şarj sürüyor', 'Şarj bitmeden kablo hareket etmez. Dur her zaman çalışır.') : '',
  ].join('');
  const inemez = offMove || !w.bilinir || boyunda(w), toplanmaz = offMove || !w.bilinir || (w.state === 'sarili' && w.mm <= 0);
  // İndir mavi (kablo araca, şarja), Topla açık turuncu (kablo eve, parka), Dur kırmızı ve hep görünür
    const iner = online && w.state === 'aciliyor', topl = online && w.state === 'sariyor';
  const dugme = (a, ic, ad, alt, kapali, aktif) => `<button class="sr-tus ${a}${aktif ? ' aktif' : ''}" data-a="${a}" ${kapali ? 'disabled' : ''}>
      <i>${icon(ic)}</i><b>${ad}</b><span>${alt}</span>${aktif ? '<u data-k="ilr"></u>' : ''}</button>`;
  const altI = iner ? 'kablo iniyor…' : boyunda(w) ? 'kablo aşağıda' : `araca · ${num(inisM(w), 2)} m`;
  const altT = topl ? 'kablo sarılıyor…' : w.state === 'sarili' && w.mm <= 0 ? 'kablo parkta' : 'eve · parka';
  el.innerHTML = `
    <div class="sr-ana${online ? '' : ' bagsiz'}">${makara(gobek(w, online, st))}
      ${online ? `<div class="sr-bilgi" id="kc-bilgiler">${bilgiler(w)}</div>
      <div class="sr-tuslar">${dugme('indir', 'downArrow', 'İndir', altI, inemez && !iner, iner)}${dugme('topla', 'up', 'Topla', altT, toplanmaz && !topl, topl)}
        <button class="sr-durt${moving ? ' aktif' : ''}" data-a="dur">${icon('stop')}<b>Dur</b></button></div>`
    : `<p class="sr-yok">Kart açılıp Wi-Fi'ye bağlanınca düğmeler burada belirir. ${w.ts > 1.7e9 ? `Son haber ${ago(w.ts)}.` : 'Henüz haber gelmedi.'}</p>`}
    </div>
    ${uyari ? `<div class="alerts sr-uyari">${uyari}</div>` : ''}
    <button class="card sr-git" data-git>${icon('settings')}<div><b>Sarıcı ayarları</b><span>İnce ayar, iniş boyu, çatal, bakım, güvenlik</span></div>${icon('chevron')}</button>`;
  sahneGuncelle(el, w, online);
  el.querySelector('[data-git]').onclick = () => { location.hash = 'sarici-ayar'; };
  bagla(el, app);
}

// ---------------------------------------------------------------- Ayarlar ekranı
// Denenip onaylanan değerler (2026-12-14; iniş boyu 2026-12-16: 5,55 m). Bir şey değişip sarım bozulursa buraya dönülür: [ad, oku, iyi değer, yaz, geri alma komutu]
const CALISAN = [
  ['İniş boyu', (w) => inisM(w), 5.55, (v) => `${num(v, 2)} m`, 'inis:5.55'],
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
      `<p class="hint">16 Aralık 2026'da eski ağırlıkla, kablonun tamamı salınarak denenip onaylanan değerler (iniş boyu 5,55 m). Sarım bozulursa önce buraya bak, değişeni geri al.</p>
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

// Canlı veri: durum aynıysa yalnız makara, metre ve kalan süre güncellenir
export function updateSarici(el, M) {
  if (sig(M) !== drawn) return false;
  const w = M.winder;
  if (!isOnline(w)) return true;
  cihazYaniti(w);
  sahneGuncelle(el, w, true);
  const b = el.querySelector('#kc-bilgiler'); if (b) b.innerHTML = bilgiler(w);
  return true;
}
export function updateSariciAyar(el, M) {
  if (sig(M) !== drawnAyar) return false;
  cihazYaniti(M.winder);
  const m = el.querySelector('#sr-serit-m'); if (m) m.textContent = seritMetre(M.winder || {}, isOnline(M.winder));
  return true;
}
