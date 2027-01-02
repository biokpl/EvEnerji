// Veri katmanı: Firebase Realtime Database (REST + canlı akış) veya örnek veri.
import { buildDemo, tickDemo } from './demo.js';
import { iso } from './ui.js';
import { authBaslat, jeton, oturum } from './auth.js';

const DEFAULT_FB = "https://ev-enerji-default-rtdb.europe-west1.firebasedatabase.app";
const LS = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { return null; } };

// Son veri telefonda saklanır: açılışta anında çizilir, arkada güncellenir (yavaş bağlantıda bekletmesin)
const ONBELLEK = 'evEnerji.sonVeri';
const onbellekOku = () => { try { return JSON.parse(LS(ONBELLEK) || 'null'); } catch { return null; } };
const onbellekYaz = (raw) => { try { LS(ONBELLEK, JSON.stringify(raw)); } catch { /* yer yoksa geç */ } };

const subs = new Set();
let es = null, esWinder = null, esKlima = null, demoTimer = null, refreshTimer = null;

export const store = {
  raw: null,
  mode: 'loading',        // 'live' | 'demo' | 'loading' | 'giris' (veritabanı kilitli, giriş gerekli)
  reason: '',
  online: false,
  lastLive: 0,
  akisAn: 0,              // canlı akışın son açılışı
  guncelleniyor: false,   // önbellekteki veri gösteriliyor, taze veri bekleniyor
  get fb() { return LS('evEnerji.fb') || DEFAULT_FB; },
  get forcedDemo() { return LS('evEnerji.demo') === '1'; },
  setForcedDemo(on) { LS('evEnerji.demo', on ? '1' : null); location.reload(); },
  get key() { return LS('evEnerji.key') || ''; },
  setKey(k) { LS('evEnerji.key', k || null); },
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  emit(kind = 'all') { subs.forEach((fn) => fn(kind)); },

  async init() {
    if (this.forcedDemo) return this.startDemo('Demo modu açık (Ayarlar).');
    const eski = onbellekOku();
    if (eski?.devices) {
      this.raw = eski; this.mode = 'live'; this.online = true; this.guncelleniyor = true;
      this.emit('all');
    }
    // Google oturumu: giriş/çıkışta sayfa yeniden yüklenir; saatlik jeton yenilemesinde canlı akış yeni jetonla yeniden açılır
    await authBaslat(() => {
      if (!oturum.user) { LS(ONBELLEK, null); ozelSil(); }
      if (!oturum.user || this.mode === 'giris') location.reload();
      else if (this.mode === 'live') this.startStreams();
    });
    try {
      const raw = await loadAll(this.fb);
      const enabled = Object.values(raw.devices || {}).filter((d) => d.enabled);
      const hasData = Object.keys(raw.settings?.bills || {}).length || raw.settings?.ev_history;
      if (!enabled.length && !hasData) return this.startDemo('Henüz cihaz bağlanmadı; örnek verilerle gösteriliyor.');
      const ilk = !this.guncelleniyor;
      this.raw = raw;
      this.mode = 'live';
      this.online = true;
      this.guncelleniyor = false;
      onbellekYaz(raw);
      this.startStreams();
      refreshTimer = setInterval(() => this.reload(), 120e3);
      // Arka plandan dönünce canlı akış donmuş olabilir: veri akmıyorsa yeniden açılır
      const akisBak = (ms) => { if (!document.hidden && this.mode === 'live' && Date.now() - Math.max(this.lastLive, this.akisAn) > ms) this.startStreams(); };
      setInterval(() => akisBak(30e3), 10e3);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) { akisBak(5e3); this.reload(); } });
      this.emit(ilk ? 'all' : 'reload');
    } catch (e) {
      console.warn(e);
      this.guncelleniyor = false;
      if (e.status === 401) { LS(ONBELLEK, null); ozelSil(); this.raw = null; this.mode = 'giris'; this.reason = oturum.user ? 'Bu hesabın erişim izni yok.' : ''; this.emit('giris'); return; }
      this.startDemo('Sunucuya ulaşılamadı; örnek verilerle gösteriliyor.');
    }
  },

  startDemo(reason) {
    this.mode = 'demo';
    this.reason = reason;
    this.online = true;
    this.raw = buildDemo();
    clearInterval(demoTimer);
    demoTimer = setInterval(() => { tickDemo(this.raw); this.lastLive = Date.now(); this.emit('live'); }, 4000);
    this.emit('all');
  },

  async reload() {
    if (this.mode !== 'live') return;
    try {
      const raw = await loadAll(this.fb);
      raw.live = canliBirlestir(raw.live, this.raw.live);
      this.raw = raw;
      onbellekYaz(raw);
      this.online = true;
      this.emit('reload');
    } catch { this.online = false; this.emit('live'); }
  },

  startStreams() {
    es?.close(); esWinder?.close(); esKlima?.close(); this.akisAn = Date.now();
    es = stream(`${this.fb}/live.json`, (path, data) => {
      this.raw.live = applyPatch(this.raw.live || {}, path, data);
      this.lastLive = Date.now(); this.online = true;
      this.emit('live');
    }, () => { this.online = false; this.emit('live'); });
    esWinder = stream(`${this.fb}/winder/state.json`, (path, data) => {
      this.raw.winder = { ...(this.raw.winder || {}), state: applyPatch(this.raw.winder?.state || {}, path, data) };
      this.emit('live');
    });
    esKlima = stream(`${this.fb}/klima.json`, (path, data) => { this.raw.klima = applyPatch(this.raw.klima || {}, path, data); this.emit('live'); });
  },

  // ---------- yazma
  async put(path, value) {
    if (this.mode === 'demo') { setPath(this.raw, path, value); this.emit('all'); return; }
    await req('PUT', `${this.fb}/${path}.json`, value);
    setPath(this.raw, path, value);
    this.emit('all');
  },

  // Birden çok alt yolu tek istekte yazar (ör. cihaz sırası). Ekran hemen güncellenir,
  // sunucu reddederse veri yeniden yüklenip eski hâline döner.
  async patch(path, obj) {
    Object.entries(obj).forEach(([k, v]) => setPath(this.raw, `${path}/${k}`, v));
    this.emit('reload');
    if (this.mode === 'demo') return;
    try { await req('PATCH', `${this.fb}/${path}.json`, obj); }
    catch (e) { this.reload(); throw e; }
  },

  async command(device, action) {
    if (this.mode === 'demo') return demoCommand(this, device, action);
    if (!this.key) return { ok: false, msg: 'Kontrol anahtarı girilmemiş (Ayarlar).', needKey: true };
    const ts = Date.now();
    const nonce = crypto.getRandomValues(new Uint32Array(2)).join('');
    const sig = await hmacHex(this.key, `${device}|${action}|${ts}|${nonce}`);
    const { name } = await req('POST', `${this.fb}/commands.json`, { device, action, ts, nonce, sig });
    for (const son = Date.now() + 20e3; Date.now() < son;) {
      await sleep(300);
      const r = await req('GET', `${this.fb}/command_results/${name}.json`).catch(() => null);
      if (r) { req('DELETE', `${this.fb}/command_results/${name}.json`).catch(() => {}); return r; }
    }
    req('DELETE', `${this.fb}/commands/${name}.json`).catch(() => {});   // sonradan kendiliğinden uygulanmasın
    return { ok: false, msg: 'Pi yanıt vermedi. Servis çalışıyor mu?' };
  },
};

// ---------- Firebase yardımcıları
// Veritabanı isteklerine oturum jetonu eklenir (kurallar yalnız sahibin hesabına izin verir)
const withAuth = (url, tok) => (tok ? `${url}${url.includes('?') ? '&' : '?'}auth=${encodeURIComponent(tok)}` : url);

async function req(method, url, body) {
  const r = await fetch(withAuth(url, await jeton()), { method, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  if (!r.ok) { const e = new Error(`${method} ${r.status}`); e.status = r.status; throw e; }
  return r.json();
}
const q = (start) => `?orderBy=${encodeURIComponent('"$key"')}&startAt=${encodeURIComponent(`"${start}"`)}`;

async function loadAll(fb) {
  const get = (p, query = '') => req('GET', `${fb}/${p}.json${query}`).catch(() => null);
  const [devices, live, months, sessions, settings, status, discovered, winder, hava, arac, aracYol, klima] = await Promise.all(
    ['devices', 'live', 'months', 'sessions', 'settings', 'status', 'discovered', 'winder', 'hava', 'arac', 'arac_yol', 'klima'].map((p) => get(p)));
  if (devices === null && status === null) {
    // ikisi de boşsa yine de sunucu yanıt verdi mi kontrol et
    await req('GET', `${fb}/status.json`);
  }
  const now = new Date();
  const dStart = `${now.getFullYear() - 1}-01-01`;
  const hStart = iso(new Date(now.getTime() - 30 * 864e5));
  const ids = Object.keys(devices || {});
  const [days, hours] = await Promise.all([
    Promise.all(ids.map((id) => get(`days/${id}`, q(dStart)))),
    Promise.all(ids.map((id) => get(`hours/${id}`, q(hStart)))),
  ]);
  const pack = (arr) => Object.fromEntries(ids.map((id, i) => [id, arr[i] || {}]));
  return { devices: devices || {}, live: live || {}, months: months || {}, sessions: sessions || {}, settings: settings || {},
    status: status || {}, discovered: discovered || {}, winder: winder || {}, hava: hava || {}, arac: arac || null, arac_yol: aracYol || {}, klima: klima || {}, days: pack(days), hours: pack(hours) };
}

// Klima ekranının kabin görseli Togg'a ait: herkese açık depoda yoktur, girişle veritabanından bir kez iner ve telefonda saklanır
const OZEL = 'evenerji-sabit-1', KABIN = 'kabin-1', ozelAd = (k) => new URL(`_ozel/${KABIN}/${k}`, document.baseURI).href;   // OZEL: sw.js SABIT ile aynı
const ozelSil = () => caches?.open(OZEL).then(async (c) => { for (const r of await c.keys()) if (r.url.includes('/_ozel/')) await c.delete(r); }).catch(() => {});
export async function kabinGorsel() {
  const ad = ['kabin', 'maske', 'isik'];
  try {
    const c = await caches.open(OZEL), var_ = await Promise.all(ad.map((k) => c.match(ozelAd(k))));
    if (var_.every(Boolean)) return Object.fromEntries(await Promise.all(ad.map(async (k, i) => [k, await var_[i].blob()])));
    if (store.mode !== 'live') return null;
    const g = await req('GET', `${store.fb}/gorsel/${KABIN}.json`), out = {};
    for (const k of ad) { out[k] = new Blob([Uint8Array.from(atob(g[k]), (x) => x.charCodeAt(0))], { type: k === 'isik' ? 'image/png' : 'image/webp' }); await c.put(ozelAd(k), new Response(out[k])); }
    return out;
  } catch (e) { console.warn('Kabin görseli alınamadı', e); return null; }
}

function stream(url, onData, onError) {
  const s = new EventSource(withAuth(url, oturum.token));
  const h = (e) => { try { const { path, data } = JSON.parse(e.data); onData(path, data); } catch {} };
  s.addEventListener('put', h);
  s.addEventListener('patch', (e) => {
    try {
      const { path, data } = JSON.parse(e.data);
      for (const [k, v] of Object.entries(data || {})) onData(`${path.replace(/\/$/, '')}/${k}`, v);
    } catch {}
  });
  s.onerror = () => onError && onError();
  return s;
}

/** Sunucudan okunan ile akıştan gelen canlı veri: her cihazda yeni olan geçerlidir. */
export function canliBirlestir(sunucu, akis) {
  const out = { ...(sunucu || {}) };
  for (const [id, L] of Object.entries(akis || {})) if (!out[id] || (L?.ts || 0) >= (out[id].ts || 0)) out[id] = L;
  return out;
}

function applyPatch(obj, path, data) {
  const parts = path.split('/').filter(Boolean);
  if (!parts.length) return data || {};
  const root = { ...obj };
  let o = root;
  parts.slice(0, -1).forEach((p) => { o[p] = { ...(o[p] || {}) }; o = o[p]; });
  if (data === null) delete o[parts.at(-1)]; else o[parts.at(-1)] = data;
  return root;
}

function setPath(obj, path, value) {
  const parts = path.split('/').filter(Boolean);
  let o = obj;
  parts.slice(0, -1).forEach((p) => { o = o[p] ||= {}; });
  if (value === null) delete o[parts.at(-1)]; else o[parts.at(-1)] = value;
}

async function hmacHex(key, msg) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- demo komutları
async function demoCommand(st, device, action) {
  await sleep(600);
  const raw = st.raw;
  if (device === 'sarici') {
    const w = raw.winder.state;
    const [ad, deger] = action.split(':');
    if (['indir', 'topla', 'asagi', 'yukari'].includes(ad) && (raw.live.togg?.w || 0) > 50) return { ok: false, msg: 'Şarj sürüyor; önce şarjı bitir.' };
    if (ad === 'dur') { clearInterval(w._t); w.state = 'durdu'; w.ts = Date.now() / 1000; st.emit('live'); return { ok: true, msg: 'Kablo çekiciye iletildi' }; }
    if (ad === 'inis') { w.inis = Math.round(parseFloat(deger) * 1000); st.emit('live'); return { ok: true, msg: 'Kablo çekiciye iletildi' }; }
    if (ad === 'burasi_park') { w.mm = 0; w.state = 'sarili'; w.bilinir = true; st.emit('live'); return { ok: true, msg: 'Kablo çekiciye iletildi' }; }
    if (ad.startsWith('catal') || ad === 'makara_bos') {
      const yer = { catal: 0, catal_tur: 1, catal_orta: 4, catal_tur0: 7, catal_son: 8, catal_kol: 9, catal_ilk: 10, catal_kay: 11 }[ad];
      if (yer != null) w.cat[yer] = ad === 'catal' ? deger === '1' : parseFloat(deger);
      if (ad === 'catal_yon') w.cat[5] = -w.cat[5];
      if (ad === 'catal_bas') w.cat[6] = w.cat[6] ? 0 : 1;
      st.emit('live');
      return { ok: true, msg: 'Kablo çekiciye iletildi' };
    }
    const asagi = ad === 'indir' || ad === 'asagi';
    const hedef = ad === 'indir' ? w.inis : ad === 'topla' ? 0 : Math.max(0, w.mm + (asagi ? 1 : -1) * parseFloat(deger || 0));
    w.state = asagi ? 'aciliyor' : 'sariyor';
    clearInterval(w._t);
    w._t = setInterval(() => {
      w.mm += Math.sign(hedef - w.mm) * Math.min(Math.abs(hedef - w.mm), 300);
      w.ts = Date.now() / 1000;
      if (w.mm === hedef) { clearInterval(w._t); w.state = w.mm === 0 ? 'sarili' : w.mm >= w.inis ? 'acik' : 'durdu'; }
      st.emit('live');
    }, 500);
    st.emit('live');
    return { ok: true, msg: 'Kablo çekiciye iletildi' };
  }
  if (device === 'klima') {
    if (action === 'oku') return { ok: true };
    const [, h, m] = action.split(':'), k = raw.klima ||= {};
    Object.assign(k, h ? { durum: 'aciliyor', istek_hedef: +h, istek_mod: +m } : { durum: 'kapaniyor' }); st.emit('live');
    setTimeout(() => { Object.assign(k, { durum: 'bosta', acik: !!h, hedef: +h || k.hedef, mod: +m || null, bas: h ? Date.now() / 1000 : null }); st.emit('live'); }, 4000);
    return { ok: true, msg: 'Araca iletildi' };
  }
  const L = raw.live[device];
  if (!L) return { ok: false, msg: 'Cihaz çevrimdışı' };
  const m = raw.devices[device];
  if (action === 'on' && m.type === 'ev_sarj' && ['sarili', 'sariyor', 'aciliyor'].includes(raw.winder?.state?.state))
    return { ok: false, msg: 'Kablo sarılı; önce kabloyu aç.' };
  L.on = action === 'on';
  if (!L.on) { L.w = 0; L.a = 0; }
  st.emit('live');
  return { ok: true, msg: L.on ? 'Açıldı' : 'Kapatıldı' };
}
