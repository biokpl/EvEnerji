// Kablo çekici (ESP32-C3, Kablo Sarıcı projesi): durum, indir/topla/dur, ince ayar, şarjla kilit kuralı.
// Cihaz winder/state yazar ({online, state, d, t, mm, inis, bilinir, hata, ts}); komutlar Pi'ye imzalı gider,
// Pi şarj kilidini denetleyip winder/cmd'ye yazar.
import { ago, alertBox, esc, icon, num, toast } from '../ui.js';

const STATES = {
  sarili: { t: 'Park: yukarıda', cls: 'good', ic: 'lock' },
  acik: { t: 'Kablo aşağıda', cls: 'mid', ic: 'plug' },
  sariyor: { t: 'Toplanıyor…', cls: 'mid', ic: 'up' },
  aciliyor: { t: 'İniyor…', cls: 'mid', ic: 'downArrow' },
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

// Sahne: makara kutunun tam ortasında; kablo sağ üstteki küçük makaradan dikey iner. Her şey tek sayıdan
// (gösterilen metre) çizilir: makara açısı, sarılı halkalar, kablo boyu ve fiş hep birbiriyle uyumludur.
const CX = 150, CY = 112, R0 = 34, DR = 8, HALKA = 6;      // makara merkezi, en iç halka, halka aralığı, halka sayısı
const PX = 250, PY = 34, PR = 11;                           // küçük makara
const FIS_UST = 66, FIS_ALT = 204;                          // fişin kablo girişi: parkta / en altta
const FISX = PX + PR;
const kutup = (a, rr) => [CX + rr * Math.cos((a * Math.PI) / 180), CY + rr * Math.sin((a * Math.PI) / 180)];
function reel() {
  return `
  <svg class="kc-svg" viewBox="0 4 300 290" aria-hidden="true" style="--cable:#4d86b8;--cable-hi:#9cc4e4">
    <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--accent-d)"/><stop offset="1" stop-color="var(--accent)"/></linearGradient>
      <radialGradient id="kc-isik"><stop offset="0" stop-color="var(--accent)" stop-opacity=".28"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient></defs>
    <circle class="kc-hale" cx="${CX}" cy="${CY}" r="112" fill="url(#kc-isik)"/>
    <circle cx="${CX}" cy="${CY}" r="92" fill="var(--card-hi)" stroke="var(--line)" stroke-width="2"/>
    <g data-k="don">
      ${Array.from({ length: HALKA }, (_, n) => `<g data-halka="${n}"><circle cx="${CX}" cy="${CY}" r="${R0 + n * DR}" fill="none" stroke="var(--cable)" stroke-width="7.5"/><circle cx="${CX}" cy="${CY}" r="${R0 + n * DR}" fill="none" stroke="var(--cable-hi)" stroke-width="1.2" stroke-dasharray="4 6" opacity=".75"/></g>`).join('')}
      ${[0, 60, 120, 180, 240, 300].map((a) => { const [x, y] = kutup(a, 84); return `<line x1="${CX}" y1="${CY}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="url(#rg)" stroke-width="4" stroke-linecap="round" opacity=".6"/>`; }).join('')}
      <circle cx="${CX}" cy="${CY}" r="85" fill="none" stroke="url(#rg)" stroke-width="5"/>
      <circle cx="${CX}" cy="${CY}" r="22" fill="var(--card-solid)" stroke="url(#rg)" stroke-width="4"/>
      <circle cx="${CX}" cy="${CY - 13}" r="2.6" fill="var(--accent)"/>
      <circle cx="${CX}" cy="${CY}" r="6" fill="var(--accent)"/>
    </g>
    <path data-k="kablo" fill="none" stroke="var(--cable)" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>
    <path data-k="iz" fill="none" stroke="var(--cable-hi)" stroke-width="1.6" stroke-dasharray="7 13" stroke-linecap="round" opacity=".85"/>
    <g data-k="kmak"><circle cx="${PX}" cy="${PY}" r="${PR - 3}" fill="var(--card-solid)" stroke="url(#rg)" stroke-width="3"/><line x1="${PX - 5}" y1="${PY}" x2="${PX + 5}" y2="${PY}" stroke="var(--accent)" stroke-width="2"/></g>
    <g data-k="fis">${plug(0, 0, 90)}</g>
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
  G.el = el.querySelector('.reel-stage'); G.hedef = mm; G.yon = yon; G.inis = w.inis || 5000;
  if (G.mm === null || azHareket() || document.hidden) G.mm = mm;
  if (!G.el) return;
  G.el.classList.toggle('hareketli', !!yon);
  sahneCiz();
  if (!G.kare) { G.son = 0; G.kare = requestAnimationFrame(kareAt); }
}
export { reel };

const isOnline = (w) => !!(w?.online && w.ts > 1.7e9 && Date.now() / 1000 - w.ts < 100);
const metre = (w) => Math.max(0, w?.mm || 0) / 1000;
const inisM = (w) => (w?.inis || 0) / 1000;
const doluluk = (w) => (w.bilinir && inisM(w) ? Math.min(100, (metre(w) / inisM(w)) * 100) : 0);
// Bu imza değişmedikçe ekran yeniden çizilmez; yalnız metre/çubuk/zaman güncellenir
const sig = (M) => { const w = M.winder; return JSON.stringify([isOnline(w), w?.state, w?.hata, w?.bilinir, w?.inis, w?.son, boyunda(w), zayif(w), M.evW > 50, catSig(w)]); };
// 72 sarım yardımcısı: cat = [açık, elle tur (0 otomatik), tur, Y mm, orta µs, yön, 1. tur oda tarafı, parkta tur]
const catSig = (w) => (Array.isArray(w?.cat) ? [w.cat[0], w.cat[1], w.cat[4], w.cat[5], w.cat[6], w.cat[7], w.cat[8]] : null);
// iniş boyuna varıldı mı (bir sensör adımı = 4,75 cm pay); wifi -82 dBm altı komutları geciktirir
const boyunda = (w) => !!(w?.bilinir && w.inis && w.mm >= w.inis - 48);
const zayif = (w) => (w?.rssi || 0) < -82;
let drawn = '';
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

// Firebase diziyi parça parça da gönderebilir; son = [mm, h1, h2, tepe, sonuç, ort, taban, ms, %]
function sonSatir(w) {
  const n = w.son;
  if (!n || n[4] === '-' || n[7] == null || !(n[7] > 0)) return '';
  return `Son hareket: ${num(n[0] / 10, 0)} cm · ${num(n[7] / 1000, 1)} sn · ${SONUC[n[4]] || esc(n[4])}`;
}

function infoLine(w) {
  const eski = Date.now() / 1000 - w.ts > 60 ? ` · ${ago(w.ts)}` : '';
  if (!w.bilinir) return `<b>–</b><span>konum bilinmiyor${eski}</span>`;
  if (w.mm < -24) return `<b>${num(-w.mm / 10, 0)} cm</b><span>park noktasının üstünde${eski}</span>`;
  const m = metre(w);
  return `<b>${num(m, 2)} m</b><span>${m < 0.05 ? 'kablo yukarıda' : 'kablo aşağıda'} · iniş boyu ${num(inisM(w), 2)} m${eski}</span>`;
}

export function renderSarici(el, M, app) {
  const w = M.winder || {};
  const online = isOnline(w);
  const st = STATES[w.state] || { t: w.t || 'Bilinmiyor', cls: 'mid', ic: 'reel' };
  const charging = M.evW > 50;
  const moving = online && MOVING.includes(w.state);
  const offMove = !online || charging || moving;
  const neden = !online ? '' : charging ? 'Şarj sürerken kablo hareket etmez.' : '';
  cihazYaniti(w);
  drawn = sig(M);
  el.innerHTML = `
    <div class="card hero">
      <div class="reel-stage${online ? '' : ' bagsiz'}">${reel()}</div>
      <div class="state-pill">${online ? `<span class="badge ${st.cls}">${icon(st.ic)}${st.t}</span>` : `<b class="kc-kapali">Kablo çekici kapalı</b>
        <p class="cumle" style="margin:4px auto 0;max-width:280px">Kart açılıp Wi-Fi'ye bağlanınca düğmeler burada belirir. ${w.ts > 1.7e9 ? `Son haber ${ago(w.ts)}.` : 'Henüz haber gelmedi.'}</p>`}
        ${online ? `<div class="kc-metre" id="kc-bilgi">${infoLine(w)}</div>
        <div class="progress" style="max-width:260px;margin:10px auto 0"><i id="kc-cubuk" style="width:${doluluk(w)}%"></i></div>` : ''}</div>
      ${online && w.hata ? `<div style="position:relative;z-index:1;margin-top:12px">${alertBox('warn', 'alert', 'Hata', esc(w.hata))}</div>` : ''}
      ${online ? `<div class="kc-dugme">
        <button class="kc-btn indir" data-a="indir" ${offMove || !w.bilinir || boyunda(w) ? 'disabled' : ''}>${icon('downArrow')}<span>İndir</span></button>
        <button class="kc-btn topla" data-a="topla" ${offMove || !w.bilinir || (w.state === 'sarili' && w.mm <= 0) ? 'disabled' : ''}>${icon('up')}<span>Topla</span></button>
        <button class="kc-btn dur ${moving ? 'aktif' : ''}" data-a="dur" ${!online ? 'disabled' : ''}>${icon('stop')}<span>Dur</span></button>
      </div>` : ''}
      ${neden ? `<div class="hint" style="position:relative;z-index:1;margin-top:8px;text-align:center">${neden}</div>` : ''}
      ${online && !w.bilinir ? `<div style="position:relative;z-index:1;margin-top:12px">${alertBox('warn', 'alert', 'Konum bilinmiyor', 'Adım adım yukarı al, soket yuvaya yanaşınca "Burası park"a bas.')}</div>` : ''}
      ${online && sonSatir(w) ? `<div class="muted" style="position:relative;z-index:1;font-size:12px;margin-top:10px;text-align:center">${sonSatir(w)}</div>` : ''}
      ${online && zayif(w) ? `<div style="position:relative;z-index:1;margin-top:10px">${alertBox('warn', 'wifi', 'Wi-Fi zayıf', `${num(w.rssi, 0)} dBm: komutlar gecikebilir.`)}</div>` : ''}
    </div>
    ${online ? `<div class="card"><h2>İnce ayar</h2>
      <div class="btn-grid kc-adim">
        <button class="btn ghost" data-a="asagi:50" ${offMove ? 'disabled' : ''}>${icon('downArrow')}5 cm sal</button>
        <button class="btn ghost" data-a="yukari:50" ${offMove ? 'disabled' : ''}>${icon('up')}5 cm topla</button>
        <button class="btn ghost" data-a="asagi:200" ${offMove ? 'disabled' : ''}>${icon('downArrow')}20 cm sal</button>
        <button class="btn ghost" data-a="yukari:200" ${offMove ? 'disabled' : ''}>${icon('up')}20 cm topla</button>
      </div>
      <div class="field" style="margin-top:6px"><label>İniş boyu (m)<small>Soket şarj ağzına rahat yetişsin, fazlası yerde kalmasın.</small></label>
        <span style="display:flex;gap:8px;align-items:center"><input class="input num" id="kc-inis" inputmode="decimal" placeholder="${num(inisM(w), 2)}" aria-label="İniş boyu (m)">
        <button class="btn sm ghost" id="kc-kaydet">Kaydet</button></span></div>
      <div class="field"><label>Burası park<small>Soket yukarıda, yuvanın ağzındaysa konumu 0 yapar.</small></label>
        <button class="btn sm ghost" data-a="burasi_park" ${moving || !online ? 'disabled' : ''}>${icon('lock')}Sıfırla</button></div>
      <div class="field"><label>Makara boş<small>Kablonun tamamı dışarıdayken bas: çatal 1. turdan başlar. Makarada 10–15 cm kalması sorun değil.</small></label>
        <button class="btn sm ghost" data-a="makara_bos" ${moving || !online ? 'disabled' : ''}>Ayarla</button></div>
    </div>
    <div class="card"><h2>Makara sarımı (bakım)</h2>
      <p class="hint">Yalnız makarayı sıfırdan sararken ya da yivden kayan kabloyu düzeltirken kullan. Koruma kapalı: kablo aşağı inmese de makara döner. Kabloyu elinle yive yerleştir. Bitince soketi yuvaya oturt, "Burası park"a bas.</p>
      <div class="btn-grid kc-adim">
        <button class="btn ghost" data-a="sarim_gevset:50" ${offMove ? 'disabled' : ''}>${icon('downArrow')}Sarımı 5 cm gevşet</button>
        <button class="btn ghost" data-a="sarim_sar:50" ${offMove ? 'disabled' : ''}>${icon('up')}Sarımı 5 cm sar</button>
        <button class="btn ghost" data-a="sarim_gevset:200" ${offMove ? 'disabled' : ''}>${icon('downArrow')}Sarımı 20 cm gevşet</button>
        <button class="btn ghost" data-a="sarim_sar:200" ${offMove ? 'disabled' : ''}>${icon('up')}Sarımı 20 cm sar</button>
      </div>
    </div>
    ${Array.isArray(w.cat) ? catKart(w, moving) : ''}` : ''}
    <div class="card">
      <h2>Güvenlik kuralları</h2>
      <div class="alerts">
        ${alertBox(charging ? 'warn' : 'ok', 'bolt', charging ? 'Şarj sürüyor' : 'Şarj yok', charging ? 'Şarj bitmeden kablo indirilip toplanamaz (Dur her zaman çalışır).' : 'Kablo çekici komut alabilir.')}
        ${alertBox('info', 'lock', 'Parktayken şarj açılmaz', 'Kablo yukarıdayken, hareket halindeyken ya da hatada Togg prizi uzaktan açılamaz.')}
        ${alertBox('info', 'bell', 'Şarj bitince', 'Pi "şarj bitti" bildirimi gönderir; kablo aşağıdaysa buradan tek dokunuşla toplayabilirsin.')}
      </div>
    </div>`;

  sahneGuncelle(el, w, online);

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
    if (a === 'indir' && !confirm('Kablo inecek. Altında kimse yok, araç üstü boş mu?')) return;
    if (a === 'topla' && !confirm('Soket araçtan çıkarıldı mı? Kablo toplanacak.')) return;
    if (a === 'burasi_park' && !confirm('Soket şu an yukarıda, yuvanın ağzında mı? Konum 0 sayılacak; yanlışsa Topla kabloyu yarıda bırakır ya da yuvayı zorlar.')) return;
    send(b, a);
  }));
  el.querySelector('#kc-kaydet')?.addEventListener('click', (e) => {
    const m = parseFloat(String(el.querySelector('#kc-inis').value).replace(',', '.'));
    if (!(m >= 0.5 && m <= 5.6)) { toast('İniş boyu 0,5–5,6 m arası olmalı'); return; }
    send(e.currentTarget, `inis:${m.toFixed(2)}`);
  });
  el.querySelector('#kc-tur0-k')?.addEventListener('click', (e) => {
    const n = parseFloat(String(el.querySelector('#kc-tur0').value).replace(',', '.'));
    if (!(n >= 1 && n <= 16)) { toast('1–16 tur arası olmalı'); return; }
    send(e.currentTarget, `catal_tur0:${n.toFixed(2)}`);
  });
}

// 72 sarım yardımcısı (servolu çatal) ayarı
function catKart(w, moving) {
  const [acik, elle, , , orta, yon, oda, tur0, son = 3, kol = 40, ilk, kay] = w.cat;
  const t = (k) => `<button class="btn ghost ${elle === k ? 'aktif' : ''}" data-a="catal_tur:${k}" ${moving ? 'disabled' : ''}>${k}. tur</button>`;
  return `<div class="card"><h2>Sarım yardımcısı</h2>
    <p class="hint">Servolu çatal kabloyu makarada sıradaki tura yönlendirir. Ayar: kolu 1–4. tura götür, çatal o yivin tam karşısında mı bak. Kaymışsa ortayı 10 µs adımlarla düzelt. Bitince "Otomatik"e bas.</p>
    <div class="field"><label>Durum<small>${acik ? (elle === 5 ? 'Servo tam ortada (kolu takmak için)' : elle ? `Kol elle ${elle}. turda` : 'Açık: kablo boyuna göre otomatik') : 'Kapalı: servo boşta'}</small></label>
      <button class="btn sm ghost" data-a="catal:${acik ? 0 : 1}">${acik ? 'Kapat' : 'Aç'}</button></div>
    <div class="btn-grid kc-adim">${t(1)}${t(2)}${t(3)}${t(4)}</div>
    <div class="btn-grid kc-adim" style="margin-top:6px"><button class="btn ghost ${elle === 5 ? 'aktif' : ''}" data-a="catal_tur:5" ${moving ? 'disabled' : ''}>Orta (kolu tak)</button><button class="btn ghost ${acik && !elle ? 'aktif' : ''}" data-a="catal_tur:0">Otomatik</button></div>
    <div class="field" style="margin-top:6px"><label>Kol ortası<small>${orta} µs</small></label>
      <span style="display:flex;gap:8px"><button class="btn sm ghost" data-a="catal_orta:${orta - 10}">−10</button><button class="btn sm ghost" data-a="catal_orta:${orta + 10}">+10</button></span></div>
    ${ilk == null ? '' : `<div class="field"><label>1. turda geri dur<small>Çatal ilk turda kabloyu sıkıştırıyorsa artır; kablo 2. yive kaçıyorsa azalt (şimdi ${num(Number(ilk), 0)} mm)</small></label>
      <span style="display:flex;gap:8px"><button class="btn sm ghost" data-a="catal_ilk:${Math.max(0, Number(ilk) - 1)}">−1</button><button class="btn sm ghost" data-a="catal_ilk:${Math.min(12, Number(ilk) + 1)}">+1</button></span></div>`}
    ${kay == null ? '' : `<div class="field"><label>Turları pencereye kaydır<small>Çatal makaradaki yivi izler. Kablo önceki turun üstüne biniyorsa artır, arada boşluk kalıyorsa azalt (şimdi ${num(Number(kay), 0)} mm)</small></label>
      <span style="display:flex;gap:8px"><button class="btn sm ghost" data-a="catal_kay:${Math.max(0, Number(kay) - 1)}">−1</button><button class="btn sm ghost" data-a="catal_kay:${Math.min(6, Number(kay) + 1)}">+1</button></span></div>`}
    <div class="field"><label>4. turda geri dur<small>Servo 4. turda zorlanıyorsa artır (şimdi ${num(Number(son), 0)} mm)</small></label>
      <span style="display:flex;gap:8px"><button class="btn sm ghost" data-a="catal_son:${Math.max(0, Number(son) - 1)}">−1</button><button class="btn sm ghost" data-a="catal_son:${Math.min(10, Number(son) + 1)}">+1</button></span></div>
    <div class="field"><label>Çatal kolu<small>${kol < 37 ? 'Makaralı yeni çatal (32 mm)' : 'İlk çatal (40 mm)'}. Çatalı değiştirince buradan seç</small></label>
      <button class="btn sm ghost" data-a="catal_kol:${kol < 37 ? 40 : 32}">${kol < 37 ? 'Eski çatal' : 'Yeni çatal'}</button></div>
    <div class="field"><label>Servo yönü<small>1. tur düğmesi kolu yanlış kenara götürüyorsa çevir (${yon > 0 ? 'düz' : 'ters'})</small></label>
      <button class="btn sm ghost" data-a="catal_yon">Çevir</button></div>
    <div class="field"><label>İlk tur kenarı<small>Kablo makaraya ${oda ? 'oda' : 'pencere/köşe'} tarafındaki yivden başlıyor</small></label>
      <button class="btn sm ghost" data-a="catal_bas">Değiştir</button></div>
    <div class="field"><label>Parkta sarılı tur<small>Soket parktayken makarada kaç tur var (şimdi ${num(Number(tur0), 2)})</small></label>
      <span style="display:flex;gap:8px;align-items:center"><input class="input num" id="kc-tur0" inputmode="decimal" placeholder="${num(Number(tur0), 2)}" aria-label="Parkta sarılı tur">
      <button class="btn sm ghost" id="kc-tur0-k">Kaydet</button></span></div>
  </div>`;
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
