import { store } from './data.js';
import { build } from './model.js';
import { disposeAll, setQuiet } from './charts.js';
import { closeSheet, hydrateIcons, icon, sheetOpen, toast } from './ui.js';
import { renderPano, updatePano } from './views/pano.js';
import { takvim, takvimTahmin } from './takvim.js';
import { bildirimTazele } from './push.js';
import { gelisHazirla } from './views/sahne.js';
import { renderTogg, updateTogg } from './views/togg.js';
import { klimaGizle, renderKlima, updateKlima } from './views/klima.js';
import { renderEv, updateEv } from './views/ev.js';
import { renderCihazlar, updateCihazlar } from './views/cihazlar.js';
import { renderSarici, renderSariciAyar, updateSarici, updateSariciAyar } from './views/sarici.js';
import { renderAyarlar } from './views/ayarlar.js';
import { gunIsigi, havaVer } from './views/canli.js';
import { EkranHava } from './views/ekran_hava.js';
import { initKeypad } from './keypad.js';
import { cikisYap, girisYap, oturum } from './auth.js';

// live: canlı veride ne yapılacağı — 'update' (yalnız sayılar), 'render' (yeniden çiz), yok = dokunma
const VIEWS = {
  pano: { title: 'Pano', render: renderPano, update: updatePano },
  togg: { title: 'Togg T10X', render: renderTogg, update: updateTogg },
  'togg-klima': { title: 'Klima', render: renderKlima, update: updateKlima },      // Togg sekmesinin içi, tam ekran
  ev: { title: 'Ev', render: renderEv, update: updateEv },
  cihazlar: { title: 'Cihazlar', render: renderCihazlar, update: updateCihazlar, live: 'render' },
  sarici: { title: 'Kablo Çekici', render: renderSarici, update: updateSarici, live: 'render' },
  'sarici-ayar': { title: 'Sarıcı ayarları', render: renderSariciAyar, update: updateSariciAyar, live: 'render' },   // Sarıcı sekmesinin içi
  ayarlar: { title: 'Ayarlar', render: renderAyarlar },
};

const viewEl = document.getElementById('view');

// Tek dokunuşla kontrol anahtarı: bildirimdeki ".../#anahtar=XXXX" bağlantısı.
// "#" sonrası sunucuya gitmez; anahtar telefona kaydedilip adresten hemen silinir.
let keySaved = false;
{
  const m = location.hash.match(/^#anahtar=([\w-]{16,})$/);
  if (m) {
    store.setKey(m[1]);
    keySaved = true;
    history.replaceState(null, '', location.pathname + '#cihazlar');
  }
}
// Eski bildirimler #togg/bitis/<oturum> biçiminde olabilir: yalnız sekme adı alınır
const { evTema } = window;                                         // js/tema.js (index.html'de önden yüklenir)
const hashOku = () => location.hash.slice(1).split('/')[0];
let current = (hashOku() in VIEWS) ? hashOku() : 'pano';
// Pencere kapanınca: açıkken gelip ertelenen yenilemeyi yap (veri aynıysa refresh kendisi atlar)
window.addEventListener('sheet-kapandi', () => refresh({ silent: true }));
let M = null;
let lastLiveRender = 0;

hydrateIcons(document.getElementById('nav'));

export const app = {
  store,
  go(tab) { location.hash = tab; },
  refresh,
  setTheme(m) { evTema.modSec(m); applyTheme(); refresh(); },      // Ayarlar: auto | light | dark
};

function applyTheme() {
  const t = evTema.simdi();
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]').content = t === 'light' ? '#eeeef2' : '#08080b';
  document.getElementById('themeBtn').innerHTML = icon(t === 'light' ? 'moon' : 'sun');
}

// Üst satır: kayıtlı değil, şu an AÇIK olan priz sayısı
function liveSub(M) {
  if (!M.enabled.length) return 'Fatura verisi · cihaz bekleniyor';
  const sw = M.enabled.filter((d) => d.type !== 'ana_sayac' && d.type !== 'kablo_sarici');
  if (!sw.length) return 'Canlı';
  const now = Date.now() / 1000;
  const reach = sw.filter((d) => d.live?.ts && now - d.live.ts < 120 && d.live.ok !== false);
  if (!reach.length) return sw.length > 1 ? 'Prizler çevrimdışı' : 'Priz çevrimdışı';
  const on = reach.filter((d) => d.live.on !== false).length;
  if (on) return `Canlı · ${on} cihaz açık`;
  return sw.length > 1 ? 'Canlı · tüm prizler kapalı' : 'Canlı · priz kapalı';
}

function header() {
  const conn = document.getElementById('conn');
  const stale = store.mode === 'live' && store.raw?.status?.ts && Date.now() / 1000 - store.raw.status.ts > 300;
  conn.className = `conn ${store.mode === 'demo' ? 'demo' : !store.online || stale ? 'off' : 'on'}`;
  let sub = 'Ev Enerji';
  if (store.mode === 'demo') sub = 'Örnek veri';
  else if (store.guncelleniyor) sub = 'Güncelleniyor…';
  else if (!store.online) sub = 'Bağlantı yok';
  else if (stale) sub = 'Pi yanıt vermiyor';
  else if (M?.activeSession) sub = 'Togg şarj oluyor';
  else if (M) sub = liveSub(M);
  document.getElementById('subtxt').textContent = sub;
  document.getElementById('banner').innerHTML = store.mode === 'demo'
    ? `<div class="banner">${icon('info')}<span>${store.reason} Kurulum bitince gerçek veriye kendiliğinden geçer.</span></div>` : '';
}

// Ekrandaki verinin imzası: değişmediyse arka plan yenilemesi hiçbir şeye dokunmaz.
// Saat de imzaya girer ki gün/saat dönümünde grafikler kendiliğinden güncellensin.
let shownSig = '';
function dataSig() {
  const { live, winder, klima, ...rest } = store.raw;
  const d = new Date();
  return `${current}|${document.documentElement.dataset.theme}|${d.toDateString()} ${d.getHours()}|${JSON.stringify(rest)}`;
}
const busy = () => sheetOpen() || document.activeElement?.matches('input,select,textarea');

// silent: arka plan yenilemesi — veri aynıysa atla, değiştiyse animasyonsuz ve tek karede değiştir
function refresh({ keepScroll = true, silent = false, force = false } = {}) {
  if (!store.raw) return;
  const sig = dataSig();
  if (silent && !force && (sig === shownSig || busy())) return;
  shownSig = sig;
  const y = window.scrollY;
  M = build(store.raw);
  disposeAll();
  const v = VIEWS[current];
  document.getElementById('title').textContent = v.title;
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === current.split('-')[0]));
  header();
  if (current !== 'togg-klima') klimaGizle();
  const wrap = document.createElement('div');
  wrap.className = silent ? 'view no-anim' : 'view';
  viewEl.replaceChildren(wrap);
  setQuiet(silent);
  try { v.render(wrap, M, app); } finally { setQuiet(false); }
  if (keepScroll) window.scrollTo(0, y);
  takvimYaz();
  if (!bildirimTazelendi && store.mode === 'live') { bildirimTazelendi = true; bildirimTazele(store); }
}
let bildirimTazelendi = false;

// Tahmini bakım tarihini Pi'ye bildir (hatırlatma için; değişince)
function takvimYaz() {
  if (!M || store.mode !== 'live') return;
  const t = takvimTahmin(takvim(M));
  if (t.bakim && t.bakim !== M.S.car?.takvim_tahmin?.bakim) store.patch('settings/car/takvim_tahmin', t).catch(() => {});
}

function onLive() {
  if (!store.raw) return;
  M = build(store.raw);
  header();
  const v = VIEWS[current];
  const wrap = viewEl.querySelector('.view');
  if (!wrap) return;
  // update false dönerse (diziliş değişti) yeniden çizime düşer
  if (v.update && v.update(wrap, M) !== false) return;
  if (v.live === 'render' && (v.update || Date.now() - lastLiveRender > 10e3) && !sheetOpen() && !document.activeElement?.matches('input,select')) {
    lastLiveRender = Date.now();
    const y = window.scrollY;
    wrap.innerHTML = '';
    wrap.classList.add('no-anim');
    v.render(wrap, M, app);
    window.scrollTo(0, y);
  }
}

document.getElementById('nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) location.hash = b.dataset.tab;
});
window.addEventListener('hashchange', () => {
  closeSheet();
  const t = hashOku();
  if (t in VIEWS && t !== current) { current = t; refresh({ keepScroll: false }); window.scrollTo(0, 0); }
});
document.getElementById('themeBtn').addEventListener('click', () => {
  evTema.degistir(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  applyTheme(); refresh();
});
// Gün doğumu/batımında tema kendiliğinden döner; pencere açıkken ya da yazı yazılırken bekler
function temaKontrol() {
  if (document.hidden || busy() || evTema.simdi() === document.documentElement.dataset.theme) return;
  applyTheme(); refresh({ silent: true, force: true });
}
setInterval(temaKontrol, 30 * 1000);
document.addEventListener('visibilitychange', temaKontrol);
// Gerçek hava: Togg sahnesi ve ekranın camı (damla, kar) her sayfada aynı bilgiyi izler
const ekranHava = new EkranHava(() => (gunIsigi() > 0.4 ? 'img/ev-gunduz.webp' : 'img/ev-sahne.webp'));
function havaEkrana() { const h = store.raw?.status?.hava || null; havaVer(h); ekranHava.hava(h); }
window.addEventListener('sheet-kapandi', temaKontrol);

// Veritabanı kilitli ve oturum yok (ya da yetkisiz hesap): Google ile giriş ekranı
function renderGiris() {
  document.getElementById('title').textContent = 'Ev Enerji';
  document.getElementById('subtxt').textContent = 'Giriş gerekli';
  document.getElementById('banner').innerHTML = '';
  const u = oturum.user;
  viewEl.innerHTML = `
    <div class="card giris">
      <div class="giris-ic">${icon('lock')}</div>
      <h2>Verilerin korunuyor</h2>
      <p class="hint">Ev Enerji yalnız senin Google hesabınla açılır. Bir kez giriş yapman yeterli; telefon seni hatırlar.</p>
      ${u ? `<p class="giris-hata">${store.reason || ''} (${u.email})</p>` : ''}
      ${oturum.hata && !u ? `<p class="giris-hata">${oturum.hata}</p>` : ''}
      <button class="btn primary" id="gGiris">${icon('key')}${u ? 'Başka hesapla giriş yap' : 'Google ile giriş yap'}</button>
    </div>`;
  document.getElementById('gGiris').onclick = async (e) => {
    e.currentTarget.disabled = true;
    try { if (u) await cikisYap(); await girisYap(); } catch (err) { toast(`Giriş yapılamadı: ${err.code || err.message}`, 4000); e.currentTarget.disabled = false; }
  };
}

let pending = false;
store.subscribe((kind) => {
  if (kind === 'giris') return renderGiris();
  havaEkrana();
  if (kind === 'live') return onLive();
  if (kind === 'reload') { if (M) header(); refresh({ silent: true }); return; }
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; refresh(); });
});

applyTheme();
const kaydir = () => document.documentElement.classList.toggle('kaydi', window.scrollY > 12);   // üst şerit buzlanması
window.addEventListener('scroll', kaydir, { passive: true });
// Aşağı çekip yenileme: tarayıcınınki bütün sayfayı alt menüyle birlikte esnetiyordu (CSS'te kapatıldı).
// Bunda sayfa yerinde durur, yalnız üstteki halka iner; eşiği geçip bırakınca sayfa yenilenir.
(() => {
  const ptr = document.createElement('div'); ptr.className = 'ptr'; ptr.setAttribute('aria-hidden', 'true'); document.body.append(ptr);
  const ESIK = 70; let y0 = null;
  const sifirla = () => { ptr.style.transition = ''; ptr.style.transform = ''; ptr.style.opacity = ''; ptr.classList.remove('hazir'); };
  window.addEventListener('touchstart', (e) => {
    y0 = window.scrollY <= 0 && e.touches.length === 1 && !sheetOpen() && !e.target.closest('.sheet, .klima, input, textarea, select') ? e.touches[0].clientY : null;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const d = e.touches[0].clientY - y0;
    if (d <= 0 || window.scrollY > 0) return sifirla();
    const g = Math.min(d * 0.5, ESIK + 20);
    ptr.style.transition = 'none'; ptr.style.opacity = Math.min(1, g / 35);
    ptr.style.transform = `translate(-50%, ${g}px) rotate(${g * 4}deg)`;
    ptr.classList.toggle('hazir', g >= ESIK);
  }, { passive: true });
  const bitir = () => {
    if (y0 == null) return; y0 = null;
    if (ptr.classList.contains('hazir')) { ptr.classList.add('donuyor'); setTimeout(() => location.reload(), 300); } else sifirla();
  };
  window.addEventListener('touchend', bitir, { passive: true });
  window.addEventListener('touchcancel', () => { y0 = null; sifirla(); }, { passive: true });
})();
initKeypad();
// Test seçeneği: adres ?hareket=1 ile açılırsa "hareketi azalt" ayarı yok sayılır (önizlemede animasyonları görmek için)
if (/[?&]hareket=1/.test(location.search)) document.documentElement.dataset.motion = 'force';
// Araç resmini açılışta bir kez çözüp bellekte tut: Pano/Togg sekmesinde beklemeden görünsün
const carImg = new Image();
carImg.src = `img/t10x-sahne${document.documentElement.dataset.theme === 'light' ? '-g' : ''}.webp`;
carImg.decode?.().catch(() => {});
window.__evCarImg = carImg;
setTimeout(gelisHazirla, 600);   // Togg sekmesinin açılış animasyonu
viewEl.innerHTML = `<div class="empty" style="padding-top:80px">${icon('bolt')}<br>Veriler yükleniyor…</div>`;
store.init();
if (keySaved) setTimeout(() => toast('Kontrol anahtarı kaydedildi ✓ Prizleri artık buradan açıp kapatabilirsin', 4500), 1200);

// Gün/saat dönümü için 5 dk'da bir sessiz kontrol (veri ya da saat değiştiyse fark ettirmeden yeniden çizer)
setInterval(() => refresh({ silent: true }), 5 * 60 * 1000);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.tip === 'git' && e.data.url) { const h = new URL(e.data.url).hash; if (h) location.hash = h; }
  });
}
