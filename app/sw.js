// Çevrimdışı önbellek (yalnız uygulama dosyaları; Firebase verisi önbelleğe alınmaz).
const CACHE = 'evenerji-v19.4';
// Sürümden bağımsız dosyalar (yazı tipi, Google giriş kütüphanesi): güncellemede silinmez.
// Eskiden sürümle birlikte gidiyor, sonraki açılış bunlar internetten yeniden inene dek bekliyordu.
const SABIT = 'evenerji-sabit-1';
const YAZI = 'https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&display=swap';   // index.html ile aynı
const GIRIS = ['app', 'auth'].map((a) => `https://www.gstatic.com/firebasejs/10.12.2/firebase-${a}.js`);   // js/auth.js ile aynı
const sabitMi = (u) => FONTS.test(u.hostname) || (u.hostname === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/'));
async function sabitHazirla() {
  const c = await caches.open(SABIT);
  for (const ad of await caches.keys()) {                     // telefonda zaten varsa taşı, yeniden indirme
    if (ad === SABIT) continue;
    const eski = await caches.open(ad);
    for (const r of await eski.keys()) if (sabitMi(new URL(r.url)) && !(await c.match(r))) await c.put(r, await eski.match(r));
  }
  const al = async (u) => { const r = await fetch(u); if (r.ok) await c.put(u, r.clone()); return r; };
  await Promise.all(GIRIS.map(async (u) => (await c.match(u)) || al(u)));
  const css = await (await al(YAZI)).text();
  const latin = [...css.matchAll(/\/\* latin(?:-ext)? \*\/[^}]*?url\((https:[^)]+)\)/g)].map((m) => m[1]);
  await Promise.all([...new Set(latin)].map(async (u) => (await c.match(u)) || al(u)));
}
const ASSETS = [
  './', './index.html', './manifest.json', './css/app.css', './vendor/echarts.min.js',
  './js/tema.js', './js/app.js', './js/data.js', './js/demo.js', './js/model.js', './js/ogrenme.js', './js/push.js', './js/takvim.js', './js/yolculuk.js', './js/gidis.js', './js/mesafe.js', './js/tariff.js', './js/ui.js', './js/charts.js', './js/keypad.js', './js/auth.js',
  './js/views/pano.js', './js/views/togg.js', './js/views/sahne.js', './js/views/klima.js', './js/views/canli.js', './js/views/ekran_hava.js', './vendor/manrope-1.woff2', './vendor/manrope-2.woff2', './js/views/ev.js', './js/views/cihazlar.js', './js/views/sarici.js', './js/views/ayarlar.js', './js/fatura.js',
  './img/t10x.webp', './img/t10x-sahne.webp', './img/t10x-sahne-g.webp', './img/t10x-far.webp', './img/t10x-ust.webp', './img/ev-sahne.webp', './img/ev-gunduz.webp', './img/ev-gunduz-kablo.webp', './img/ev-sahne-kablo.webp', './img/kapi-maske.webp', './img/sarici-makara.webp', './img/sarici-kablo.webp',
  './img/canli/bos-gunduz.webp', './img/canli/bos-gece.webp', './img/canli/kablo-gunduz.webp', './img/canli/kablo-gece.webp', './img/canli/kat.webp', './img/canli/kat2.webp', './img/canli/kar.webp', './img/canli/arac-kar.webp', './img/canli/arac.webp', './img/canli/arac-g.webp', './img/canli/bolge.webp', './img/canli/yol.webp', './img/canli/arac_m.webp', './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' → tarayıcının HTTP önbelleğindeki eski kopya değil, sunucudaki yeni dosya iner
  // (yoksa yeni sürüm kurulurken bazı dosyalar 10 dk'lık GitHub önbelleğinden eski gelip sürümler karışıyordu)
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => sabitHazirla().catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SABIT).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Seyrek değişen dosyalar (resim, ikon, grafik kütüphanesi, yazı tipi): önce önbellekten anında ver,
// arkada sessizce tazele. Kod dosyaları aşağıda her açılışta sunucuya doğrulatılır.
const STATIC = /\/(img|icons|vendor)\//;
const FONTS = /^fonts\.(googleapis|gstatic)\.com$/;

function cacheFirst(e) {
  const fresh = fetch(e.request).then((res) => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(sabitMi(new URL(e.request.url)) ? SABIT : CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  });
  e.waitUntil(fresh.then(() => {}, () => {}));
  return caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fresh);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.hostname.endsWith('firebasedatabase.app')) return;
  // Google giriş kütüphanesi sürüm numaralı adreste: değişmez, önbellekten anında
  if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) { e.respondWith(cacheFirst(e)); return; }
  if (url.origin !== location.origin && !FONTS.test(url.hostname)) return;   // Google girişi: tarayıcıya bırak
  if ((url.origin === location.origin && STATIC.test(url.pathname)) || FONTS.test(url.hostname)) {
    e.respondWith(cacheFirst(e));
    return;
  }
  // Uygulama dosyaları: önce telefondaki kopya (anında açılır), arkada sunucudan tazelenir.
  // Her yayında CACHE sürümü değiştiği için yeni sürüm kurulumda bütünüyle iner; dosyalar karışmaz.
  const ag = fetch(e.request, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  });
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => {
    if (hit) { e.waitUntil(ag.then(() => {}, () => {})); return hit; }
    return ag.catch(() => caches.match('./index.html'));
  }));
});

// ---- Uygulama içi bildirim (Pi'den Web Push)
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Ev Enerji', body: e.data ? e.data.text() : '' }; }
  const url = new URL(d.url || './', self.registration.scope).href;
  e.waitUntil(self.registration.showNotification(d.title || 'Ev Enerji', {
    body: d.body || '', tag: d.tag, renotify: true, timestamp: d.ts || Date.now(),
    icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', lang: 'tr',
    requireInteraction: (d.oncelik || 3) >= 5,
    data: { url }, actions: d.buton ? [{ action: 'ac', title: d.buton }] : [],
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || self.registration.scope;
  e.waitUntil((async () => {
    const pencereler = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = pencereler.find((c) => c.url.startsWith(self.registration.scope));
    if (w) {
      await w.focus();
      try { await w.navigate(url); } catch { w.postMessage({ tip: 'git', url }); }
      return;
    }
    await self.clients.openWindow(url);
  })());
});
