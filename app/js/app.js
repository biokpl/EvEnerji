import { store } from './data.js';
import { build } from './model.js';
import { disposeAll, setQuiet } from './charts.js';
import { closeSheet, hydrateIcons, icon, sheetOpen, toast } from './ui.js';
import { renderPano, updatePano } from './views/pano.js';
import { takvim, takvimTahmin } from './takvim.js';
import { bildirimTazele } from './push.js';
import { hizliKayitGerek, openHizliKayit, openSocSheet, renderTogg, updateTogg } from './views/togg.js';
import { renderEv, updateEv } from './views/ev.js';
import { renderCihazlar, updateCihazlar } from './views/cihazlar.js';
import { renderSarici, updateSarici } from './views/sarici.js';
import { renderAyarlar } from './views/ayarlar.js';
import { initKeypad } from './keypad.js';
import { cikisYap, girisYap, oturum } from './auth.js';

// live: canlı veride ne yapılacağı — 'update' (yalnız sayılar), 'render' (yeniden çiz), yok = dokunma
const VIEWS = {
  pano: { title: 'Pano', render: renderPano, update: updatePano },
  togg: { title: 'Togg T10X', render: renderTogg, update: updateTogg },
  ev: { title: 'Ev', render: renderEv, update: updateEv },
  cihazlar: { title: 'Cihazlar', render: renderCihazlar, update: updateCihazlar, live: 'render' },
  sarici: { title: 'Kablo Çekici', render: renderSarici, update: updateSarici, live: 'render' },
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
// Bildirim bağlantısı: #togg/bitis/<oturum> ya da #togg/basla/<oturum> → Togg sekmesi + kısa kayıt penceresi
let bekleyenKayit = null;
function hashOku() {
  const [tab, tur, sid] = location.hash.slice(1).split('/');
  if (tur && sid && (tur === 'bitis' || tur === 'basla')) {
    bekleyenKayit = { tur, sid: decodeURIComponent(sid) };
    history.replaceState(null, '', `#${tab}`);
  }
  return tab;
}
let current = (hashOku() in VIEWS) ? location.hash.slice(1) : 'pano';
let otomatikSoruldu = false;
// Pencere kapanınca: açıkken gelip ertelenen yenilemeyi yap (veri aynıysa refresh kendisi atlar)
window.addEventListener('sheet-kapandi', () => refresh({ silent: true }));
// Uygulama arka plandan öne gelince (telefonu açıp uygulamaya dönünce) bekleyen kayıt yeniden sorulur
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { otomatikSoruldu = false; setTimeout(kayitSor, 1500); }
});
function kayitSor() {
  if (!M || store.mode !== 'live' || store.guncelleniyor || sheetOpen()) return;
  if (bekleyenKayit) {
    if (openHizliKayit(M, app, bekleyenKayit.tur, bekleyenKayit.sid)) bekleyenKayit = null;
    return;
  }
  if (otomatikSoruldu) return;
  otomatikSoruldu = true;
  const g = hizliKayitGerek(M);
  if (g) openHizliKayit(M, app, g[0], g[1]);
}
let M = null;
let lastLiveRender = 0;

hydrateIcons(document.getElementById('nav'));

export const app = {
  store,
  go(tab) { location.hash = tab; },
  refresh,
  setTheme(t) {
    try { localStorage.setItem('evEnerji.theme', t); } catch {}
    applyTheme(); refresh();
  },
};

function applyTheme() {
  let t = 'dark';
  try { t = localStorage.getItem('evEnerji.theme') || 'dark'; } catch {}
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]').content = t === 'light' ? '#eef2f8' : '#060b14';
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
  const { live, winder, ...rest } = store.raw;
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
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === current));
  header();
  const wrap = document.createElement('div');
  wrap.className = silent ? 'view no-anim' : 'view';
  viewEl.replaceChildren(wrap);
  setQuiet(silent);
  try { v.render(wrap, M, app); } finally { setQuiet(false); }
  if (keepScroll) window.scrollTo(0, y);
  setTimeout(kayitSor, 400);
  ogrenmeYaz();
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

// Öğrenme durumunu Pi'ye bildir (değişince): kendi hesaplama modunda Pi bildirimde yüzde/km istemez
function ogrenmeYaz() {
  if (!M || store.mode !== 'live') return;
  const O = M.ogrenme, eski = M.S.ogrenme || {};
  const yeni = { mod: O.oto ? 'oto' : 'ogren', sor: !O.oto || !!O.kontrol };
  if (eski.mod === yeni.mod && eski.sor === yeni.sor) return;
  store.patch('settings/ogrenme', { ...yeni, hata: O.maeKmsiz == null ? null : Math.round(O.maeKmsiz * 10) / 10,
    guncel: new Date().toISOString().slice(0, 16) }).catch(() => {});
}

// Uygulama açıkken kablo çekilirse (güç birden düşer) Pi'yi beklemeden bitiş penceresi açılır
let oncekiSarj = null;
function sarjDususu() {
  const a = M.activeSession;
  if (a && M.evW > 50 && !a.kopuk) { 
    // dolu: hesaplanan yüzde hedefe 8 puandan yakın (Pi'deki dolu_mu ile aynı) → bitiş yüzdesi sorulmaz
    oncekiSarj = { id: a.id, w: M.evW, dolu: a.socNow != null && a.socNow >= (Number(M.car.hedef_yuzde) || 100) - 8 };
    return;
  }
  if (oncekiSarj && !M.evKopuk && M.evW < 50) {
    const p = oncekiSarj;
    oncekiSarj = null;
    const otomatik = M.aracTaze || (M.ogrenme?.oto && !M.ogrenme.kontrol);
    if (p.w > 1000 && !p.dolu && !otomatik && !sheetOpen() && store.mode === 'live') openHizliKayit(M, app, 'bitis', p.id);
  }
}

function onLive() {
  if (!store.raw) return;
  M = build(store.raw);
  header();
  sarjDususu();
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

// Şarj kartı canlı veride yeniden çizildiği için "yüzde gir" düğmesi buradan yakalanır
viewEl.addEventListener('click', (e) => {
  if (e.target.closest('[data-soc]') && M) openSocSheet(M, app);
});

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
  app.setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
});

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
  if (kind === 'live') return onLive();
  if (kind === 'reload') { if (M) header(); refresh({ silent: true }); setTimeout(kayitSor, 400); return; }
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; refresh(); });
});

applyTheme();
initKeypad();
// Test seçeneği: adres ?hareket=1 ile açılırsa "hareketi azalt" ayarı yok sayılır (önizlemede animasyonları görmek için)
if (/[?&]hareket=1/.test(location.search)) document.documentElement.dataset.motion = 'force';
// Araç resmini açılışta bir kez çözüp bellekte tut: Pano/Togg sekmesinde beklemeden görünsün
const carImg = new Image();
carImg.src = 'img/t10x.webp';
carImg.decode?.().catch(() => {});
window.__evCarImg = carImg;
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
