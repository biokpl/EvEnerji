// Tema: otomatik (gün doğumu–batımı), hep koyu ya da hep açık. Sayfa çizilmeden önce çalışsın diye düz betik (modül değil).
// Otomatikteyken üstteki düğmeyle değiştirilen tema yalnız o kullanım içindir: uygulama kapanınca, 10 dakikadan uzun
// arka planda kalınca ya da gün doğumu/batımında yeniden saate göre döner.
window.evTema = (() => {
  const MOD = 'evEnerji.tema', GECICI = 'evEnerji.temaGecici', R = Math.PI / 180, GUN = 864e5;
  const ENLEM = 41.01, BOYLAM = 28.97;                              // İstanbul
  const oku = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const yaz = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* özel mod */ } };

  // O günün doğuş ve batış anı (ms). ms: günün herhangi bir anı. Hata payı 1-2 dakika.
  function gunes(ms) {
    const n = Math.floor((ms + 3 * 3600e3) / GUN) - 10957;                // Türkiye takvim günü (2000-01-01 = 0)
    const J = n - BOYLAM / 360;
    const g = (357.5291 + 0.98560028 * J) % 360;
    const C = 1.9148 * Math.sin(g * R) + 0.02 * Math.sin(2 * g * R) + 0.0003 * Math.sin(3 * g * R);
    const l = (g + C + 282.9372) % 360;
    const ogle = J + 0.0053 * Math.sin(g * R) - 0.0069 * Math.sin(2 * l * R);
    const sd = Math.sin(l * R) * Math.sin(23.4397 * R), cd = Math.cos(Math.asin(sd));
    const yari = Math.acos((Math.sin(-0.833 * R) - Math.sin(ENLEM * R) * sd) / (Math.cos(ENLEM * R) * cd)) / R / 360;
    const an = (j) => (j + 10957.5) * GUN;
    return { dogus: an(ogle - yari), batis: an(ogle + yari) };
  }
  const gec = { oku() { try { return sessionStorage.getItem(GECICI); } catch { return null; } },
    yaz(v) { try { if (v == null) sessionStorage.removeItem(GECICI); else sessionStorage.setItem(GECICI, v); } catch { /* özel mod */ } } };
  yaz(GECICI, null);                                                // eski sürümün sabaha kadar kalan geçici seçimi
  let gizlendi = 0;
  document.addEventListener('visibilitychange', () => {             // app.js'teki dinleyiciden önce kayıtlı: tema hemen düzelir
    if (document.hidden) gizlendi = Date.now();
    else if (gizlendi && Date.now() - gizlendi > 10 * 60e3) gec.yaz(null);
  });
  const gunduzMu = (ms = Date.now()) => { const { dogus, batis } = gunes(ms); return ms >= dogus && ms < batis; };
  function sonrakiGecis(ms = Date.now()) {
    return [gunes(ms), gunes(ms + GUN)].flatMap((x) => [x.dogus, x.batis]).find((x) => x > ms);
  }
  const mod = () => { const m = oku(MOD); return m === 'light' || m === 'dark' ? m : 'auto'; };
  function simdi(ms = Date.now()) {
    const m = mod();
    if (m !== 'auto') return m;
    try { const g = JSON.parse(gec.oku()); if (g && ms < g.bitis && (g.t === 'light' || g.t === 'dark')) return g.t; } catch { /* yok say */ }
    return gunduzMu(ms) ? 'light' : 'dark';
  }
  return {
    gunes, sonrakiGecis, mod, simdi,
    modSec(m) { gec.yaz(null); yaz(MOD, m === 'auto' ? null : m); },
    degistir(t, ms = Date.now()) {                                  // üstteki düğme
      if (mod() !== 'auto') return yaz(MOD, t);
      gec.yaz(t === (gunduzMu(ms) ? 'light' : 'dark') ? null : JSON.stringify({ t, bitis: sonrakiGecis(ms) }));
    },
  };
})();
document.documentElement.dataset.theme = window.evTema.simdi();
