// Togg ekranı: yıl özeti, verimlilik, aylık şarj, oturum listesi
import { axisStyle, colors, cubukVurgu, disposeAll, mount } from '../charts.js';
import { build } from '../model.js';
import { AYLAR, AY_K, GUN_K, closeSheet, dur, esc, hm, icon, kwh, num, openSheet, pct, tl, toast, watt } from '../ui.js';
import { chargeCard } from './pano.js';
import { BAKIM_AY, BAKIM_KM, takvim, tkIkon } from '../takvim.js';
import { HIZLAR, IL, TATIL, YEDEK, havaHazir, planla, yerKoord, yolHavasi, yolMesafesi } from '../yolculuk.js';

import { openYerler } from '../gidis.js';
import { karneYollari } from '../ogrenme.js';
import { klimaKart } from './klima.js';
import { aracDurum, aracGelis, camRakam, bolumler, hizli, sahne, sahneGuncelle } from './sahne.js';

let bolum = 'arac';                // Togg sekmesinin açık bölümü
let showAll = false;
let yilSec = null;                 // Togg yıl özeti: seçilen yıl (null = içinde bulunulan yıl)
let yilOnbellek = null;            // geçmiş yıl modeli: aynı veri ve yıl için yeniden hesaplanmaz

// Verisi olan yıllar: ev şarjları, DC kayıtları, aktarılan geçmiş (en yeni başta)
function yillar(M) {
  const set = new Set([M.y]);
  M.sessions.forEach((x) => set.add(new Date(x.start * 1000).getFullYear()));
  (M.disSarj || []).forEach((d) => set.add(new Date(d.start * 1000).getFullYear()));
  Object.keys(M.history?.days || {}).forEach((k) => set.add(Number(k.slice(0, 4))));
  return [...set].filter((v) => v > 2000 && v <= M.y).sort((a, b) => b - a);
}
function yilModeli(M, yil) {
  if (yil === M.y) return M;
  if (yilOnbellek?.raw !== M.raw) yilOnbellek = { raw: M.raw, yil: {} };
  return yilOnbellek.yil[yil] ||= build(M.raw, { now: new Date(yil, 11, 31, 23, 59).getTime() });
}
// Sürüşün beklenene göre sözü: yol kartı ve karne aynı ölçüyü kullanır
const farkSozu = (f) => (Math.round(Math.abs(f)) < 1 ? { yuz: '', ad: 'beklendiği gibi' } : { yuz: `%${num(Math.abs(f))}`, ad: f < 0 ? 'az' : 'fazla' });
// LPG'li araca göre biriken: aracı aldığından beri bütün yıllar. Yol aracın km sayacından, gider evde ve dışarıda ödenenden.
export function tasarruf(M) {
  const c = M.car, lpg100 = ((Number(c.lpg_l100) || 10) * (Number(c.lpg_tl) || 50.7)) / 100;
  const Y = yillar(M).map((y) => yilModeli(M, y)), evTl = Y.reduce((t, x) => t + (x.evTl || 0), 0);
  const odo = Number(M.raw?.arac?.odo) || 0, bas = c.takvim?.tescil || null;
  if (odo > 0) { const gider = evTl + (M.disSarj || []).reduce((t, d) => t + (Number(d.tl) || 0), 0); return { km: odo, lpgTl: odo * lpg100, gider, tl: odo * lpg100 - gider, bas }; }
  // km sayacı okunamıyorsa: yalnız evde şarjla gidilen yol, yıl yıl
  const km = Y.reduce((t, x) => t + (x.per100Duvar > 0 ? (x.evYtd / x.per100Duvar) * 100 : 0), 0);
  return km > 0 ? { km, lpgTl: km * lpg100, gider: evTl, tl: km * lpg100 - evTl, bas } : null;
}

// Şarj sürerken akımın kesildiği anlar (Pi yazar): sessions/{cihaz}/{sid}/kesinti/{başlangıç} = {sn, tur, v}
const KES_NEDEN = { akim: 'Araca akım gitmedi', priz: 'Priz kapanmıştı', okunamadi: 'Prize ulaşılamadı (elektrik ya da Wi-Fi)', elektrik: 'Evde elektrik kesintisi' };
const kesintiler = (s) => Object.entries(s.kesinti || {}).map(([k, v]) => ({ t: Number(k), ...v })).filter((k) => k.sn > 0).sort((a, b) => a.t - b.t);
const kesSure = (sn) => (sn < 90 ? `${Math.round(sn)} sn` : dur(sn / 60));
const hms = (t) => new Date(t * 1000).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function kesintiHtml(s) {
  const L = kesintiler(s);
  if (!L.length) return '';
  return `<div class="kes"><div class="kes-b"><b>${L.length} kesinti</b><span>toplam ${kesSure(L.reduce((t, k) => t + k.sn, 0))}</span></div>
    ${L.map((k) => `<div class="kes-s"><div><b>${hms(k.t)} – ${hms(k.t + k.sn)}</b><small>${KES_NEDEN[k.tur] || 'Akım gelmedi'}${k.v ? ` · priz ${num(k.v)} V` : ''}</small></div><span>${kesSure(k.sn)}</span></div>`).join('')}</div>`;
}

function sessItem(M, s) {
  const kes = kesintiler(s).length;
  const d = new Date(s.start * 1000);
  const live = !!(M.activeSession && M.activeSession.id === s.id);   // canlı veriye göre (Pi'nin bitiş kaydını beklemez)
  const cost = M.sarjTl(s);
  return `
  <button class="sess-item ev ${live ? 'live' : ''}" data-sid="${esc(s.sid)}" data-dev="${esc(s.dev)}">
    <div class="sess-date"><b>${d.getDate()}</b><span>${AY_K[d.getMonth()]}</span></div>
    <div class="sess-main">
      <div class="t">${live ? 'Şarj sürüyor' : `${GUN_K[d.getDay()]} ${hm(s.start)}${s.end ? ' – ' + hm(s.end) : ''}`}</div>
      <div class="s">${live ? `Başlangıç ${hm(s.start)}` : s.end || s.minutes ? dur(s.minutes ?? ((s.end - s.start) / 60)) : 'Bitti · kaydediliyor'}${s.socStart != null ? ` · ${s.socAuto ? '≈' : ''}%${num(s.socStart)}→${s.socEnd != null || s.full || s.socGercek ? '' : '≈'}%${num(s.socEnd ?? s.socEst)}` : ''}${s.per100 ? ` · ${num(s.per100, 1)} kWh/100 km` : ''}${s.odo ? ` · ${num(s.odo)} km` : ''}${kes ? ` · <span class="kes-n">${kes} kesinti</span>` : ''}</div>
    </div>
    <div class="sess-amt"><b>${tl(cost, 0)}</b>${num(s.kwh, 1)} kWh</div>
  </button>`;
}

// Dışarıda (DC) şarj satırı: iade bekleniyorsa iade sonrası tutar gösterilir
function disItem(d) {
  const t = new Date(d.start * 1000);
  return `
  <button class="sess-item dis" data-dis="${esc(d.id)}">
    <div class="sess-date"><b>${t.getDate()}</b><span>${AY_K[t.getMonth()]}</span></div>
    <div class="sess-main">
      <div class="t">${d.yer === 'DC' ? 'Dışarıda' : esc(d.yer)} DC · ${GUN_K[t.getDay()]} ${hm(d.start)}</div>
      <div class="s">${d.iadeBirim ? `${num(d.birim, 2)} → ${num(d.iadeBirim, 2)} ₺ (iade)` : `${d.socA != null ? `%${num(d.socA)}→%${num(d.socB)} · ` : ''}${num(d.birim, 2)} ₺/kWh${d.odo ? ` · ${num(d.odo)} km` : ''}`}</div>
    </div>
    <div class="sess-amt"><b>${d.oto ? '≈ ' : ''}${tl(d.tl, 0)}</b>${num(d.kwh, 1)} kWh</div>
  </button>`;
}

function openDis(M, d, app) {
  let onay = 0;
  const alan = (id, ad, v, not = '') => `<div class="field"><div><label for="${id}">${ad}</label>${not ? `<small>${not}</small>` : ''}</div>
    <input class="input num" id="${id}" inputmode="decimal" value="${v ?? ''}" placeholder="–"></div>`;
  openSheet(`
    <h3>${esc(d.yer)} DC şarj</h3>
    <div class="sh-sub">${new Date(d.start * 1000).toLocaleString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', hour: '2-digit', minute: '2-digit' })}</div>
    <div class="mini-stats" style="grid-template-columns:1fr 1fr 1fr">
      <div><b>${num(d.kwh, 2)}</b><span>kWh</span></div>
      <div><b>${num(d.odenen)}</b><span>ödenen ₺</span></div>
      <div><b>${num(d.tl)}</b><span>${d.iadeBirim ? 'iade sonrası ₺' : 'net ₺'}</span></div>
    </div>
    ${alan('dz-kwh', 'Şarj edilen kWh', d.kwh, d.oto ? 'Araç verisinden hesaplandı' : '')}
    ${alan('dz-bf', '₺/kWh', d.birim, d.oto ? 'Trugo indirimli fiyatı' : '')}
    ${alan('dz-iade', 'İade sonrası ₺/kWh', d.iadeBirim, 'İndirim sonradan iade edilecekse; yoksa boş')}
    ${alan('dz-km', 'Kilometre', d.odo)}
    <div class="field"><div><label for="dz-yer">Yer</label></div><input class="input" id="dz-yer" value="${esc(d.yer)}" style="width:130px;text-align:right"></div>
    <div class="btn-row" style="margin-top:14px">
      <button class="btn ghost" id="sil" style="color:var(--bad)">${icon('trash')}<span>Sil</span></button>
      <button class="btn primary" id="save">${icon('check')}Kaydet</button>
    </div>`, (sh) => {
    const $ = (id) => sh.querySelector(id);
    $('#save').onclick = async () => {
      const kwh = ondalikSayi($('#dz-kwh').value), birim = ondalikSayi($('#dz-bf').value);
      const iade = $('#dz-iade').value.trim() ? ondalikSayi($('#dz-iade').value) : null;
      const km = parseInt(String($('#dz-km').value).replace(/\D/g, ''), 10);
      if (!(kwh > 0 && kwh < 200)) return toast('kWh 0–200 arası olmalı');
      if (!(birim > 0 && birim < 50)) return toast('₺/kWh gir');
      if (iade != null && !(iade > 0 && iade < 50)) return toast('İade fiyatı geçersiz');
      try {
        await app.store.patch(`settings/dis_sarj/${d.id}`, { kwh, birim, iade_birim: iade, oto: null, odo: Number.isFinite(km) && km > 0 ? km : null, yer: $('#dz-yer').value.trim().slice(0, 30) || 'DC' });
        closeSheet(); toast('Kaydedildi');
      } catch { toast('Kaydedilemedi'); }
    };
    $('#sil').onclick = async (e) => {
      if (!onay) { onay = 1; const sp = e.currentTarget.querySelector('span'); sp.textContent = 'Emin misin?'; setTimeout(() => { onay = 0; sp.textContent = 'Sil'; }, 4000); return; }
      try { await app.store.patch('settings/dis_sarj', { [d.id]: null }); closeSheet(); toast('Silindi'); } catch { toast('Silinemedi'); }
    };
  });
}

const ondalikSayi = (v) => { const t = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.'); const x = t ? Number(t) : NaN; return Number.isFinite(x) ? x : NaN; };

function openSession(M, s, app) {
  const cost = M.sarjTl(s);
  const sktt = s.tl_sktt ?? s.kwh * M.t.sktt_tl;
  const olc = s.socAuto || s.socStart == null ? null : s.socEnd ?? (s.socGercek ? s.socEst : null);     // araçtan okunan son yüzde
  const soc = olc != null ? Math.max(0, olc - s.socStart) : (s.kwh * M.car.eff) / M.car.battery_kwh * 100;
  const ended = !!s.end;
  const sEff = !s.socAuto && s.socStart != null && s.socEnd != null && s.kwh > 1 ? ((s.socEnd - s.socStart) / 100) * M.car.battery_kwh / s.kwh : null;
  const d = new Date(s.start * 1000);
  openSheet(`
    <h3>${d.getDate()} ${AYLAR[d.getMonth()]} ${d.getFullYear()}</h3>
    <div class="sh-sub">${hm(s.start)}${s.end ? ` – ${hm(s.end)} · ${dur(s.minutes ?? (s.end - s.start) / 60)}` : ' · sürüyor'}</div>
    <div class="mini-stats">
      <div><b>${num(cost, 2)}</b><span>₺ tuttu</span></div>
      <div><b>${num(s.kwh, 2)}</b><span>kWh</span></div>
      <div><b>+${pct(soc)}</b><span>${olc != null ? '' : '≈ '}batarya</span></div>
    </div>
    <div class="mini-stats">
      <div><b>${watt(s.peak_w)}</b><span>tepe güç</span></div>
      <div><b>${s.avg_w ? watt(s.avg_w) : '–'}</b><span>ortalama</span></div>
      <div><b>${num(sktt, 0)}</b><span>son kaynakta ₺</span></div>
    </div>
    ${s.socStart != null ? `<p class="chart-note" style="margin:4px 0 6px">${s.socAuto ? '≈ ' : ''}%${num(s.socStart)} → ${s.socAuto ? `<b>%${num(s.socEnd)}</b> (Araç Doldu · Başlangıç Hesaplandı)` : s.socEnd != null ? `<b>%${num(s.socEnd)}</b>` : (s.full ? `%${num(s.socEst)} (Araç Doldu)` : s.socGercek ? `<b>%${num(s.socEst)}</b> (Şu An)` : `≈ %${num(s.socEst)} (Tahmin)`)}${s.km >= 1 ? ` · ${s.kmTahmini ? '≈ ' : ''}+${num(s.km)} km Menzil` : ''}${sEff ? ` · Bu Şarjda Verim %${num(sEff * 100)}` : ''}</p>` : ''}
    ${kesintiHtml(s)}
    <div class="field">
      <div><label for="odo">Kilometre sayacı</label><small>Araçtan kendiliğinden gelir.</small></div>
      <input class="input num" id="odo" inputmode="numeric" placeholder="km" value="${s.odo ?? ''}">
    </div>
    <div class="field">
      <div><label for="note">Not</label></div>
      <input class="input" id="note" placeholder="ör. uzun yol öncesi" value="${esc(s.note ?? '')}" style="width:170px">
    </div>
    <div class="btn-row" style="margin-top:14px">
      ${ended ? `<button class="btn ghost" id="sil" style="color:var(--bad)">${icon('trash')}<span>Sil</span></button>` : '<button class="btn ghost" id="cancel">Kapat</button>'}
      <button class="btn primary" id="save">${icon('check')}Kaydet</button>
    </div>
    ${ended ? '<p class="chart-note" style="margin:8px 2px 0">Sil: şarj listeden ve şarj hesaplarından çıkar; ölçülen enerji günlük ve aylık tüketimde kalır.</p>' : ''}`, (sh) => {
    let onay = 0;
    sh.querySelector('#cancel')?.addEventListener('click', () => closeSheet());
    sh.querySelector('#sil')?.addEventListener('click', async (e) => {
      if (!onay) { onay = 1; const sp = e.currentTarget.querySelector('span'); sp.textContent = 'Emin misin?'; setTimeout(() => { onay = 0; sp.textContent = 'Sil'; }, 4000); return; }
      try { await app.store.put(`settings/sarj_sil/${s.sid}`, Date.now()); closeSheet(); toast('Silindi'); } catch { toast('Silinemedi'); }
    });
    sh.querySelector('#save').onclick = async () => {
      const odo = parseInt(sh.querySelector('#odo').value.replace(/\D/g, ''), 10);
      const note = sh.querySelector('#note').value.trim();
      try {
        await app.store.put(`sessions/${s.dev}/${s.sid}/odo`, Number.isFinite(odo) ? odo : null);
        await app.store.put(`sessions/${s.dev}/${s.sid}/note`, note || null);
        closeSheet(); toast('Kaydedildi');
      } catch { toast('Kaydedilemedi'); }
    };
  });
}

// Üç zamanlı tarife: son 30 günün saatlik ölçümüyle aylık fatura karşılaştırması
function ucCard(M) {
  const u = M.ucz;
  if (!u) return '';
  const fark = u.tek - u.ucHepGece;
  const verdict = fark > 20
    ? `Togg'u gece (22–06) şarj edersen üç zamanlıda ayda ≈ <b>${num(fark)} ₺</b> daha az ödersin.`
    : u.tek - u.uc > 20 ? `Şu anki kullanımınla bile üç zamanlı ayda ≈ <b>${num(u.tek - u.uc)} ₺</b> daha ucuz.`
      : 'Şu anki tüketimle tek zamanlı daha uygun ya da fark çok küçük.';
  const togg = u.toggGece != null
    ? `Togg şarjında gece diliminin payı: <b>%${num(u.toggGece * 100)}</b>.`
    : "Togg'un hangi saatlerde şarj olduğu ilk ev şarjlarından sonra ölçülecek.";
  return `
    <div class="card">
      <div class="card-head"><h2>Üç Zamanlı Tarife</h2><span class="muted" style="font-size:12px;font-weight:700">${u.n < 7 ? 'Ön Tahmin' : `Son ${u.n} Gün`}</span></div>
      <p class="hint">Aylık fatura (≈ ${num(u.ayKwh)} kWh) iki tarifede:</p>
      <div class="mini-stats" style="grid-template-columns:1fr 1fr 1fr">
        <div><b>${num(u.tek)}</b><span>Tek Zamanlı ₺</span></div>
        <div><b>${num(u.uc)}</b><span>Üç Zamanlı ₺</span></div>
        <div><b style="color:${fark > 20 ? 'var(--good)' : 'inherit'}">${num(u.ucHepGece)}</b><span>Togg Hep Gece ₺</span></div>
      </div>
      <p class="chart-note">${verdict} ${togg}</p>
      <p class="chart-note">Üç zamanlıda kademe yok; gece ${num(u.fiyat.gece, 2)} · gündüz ${num(u.fiyat.gunduz, 2)} · puant ${num(u.fiyat.puant, 2)} ₺/kWh (Ayarlar'dan değişir).${u.varsayim ? ' Ana şalter olmadığı için evin geri kalanının saat dağılımı varsayıldı (gündüz %45 · puant %35 · gece %20).' : ''} Limit aşılırsa iki tarifede de son kaynak fiyatı uygulanır.</p>
    </div>`;
}

// Şarj kararı: gelecek yıl Togg evde mi (limit aşılır), DC'de mi (limit içinde kalınır)? Değerler canlı veriden.
// Araç şimdi: son şarjdan bu yana iş yolları düşülerek tahmini pil, menzil ve ileriye bakış (şarj sürmüyorken)
// Yolculuklar: aracın kendi yol bilgisayarından; bedel bu ayki ev şarjı birim maliyetiyle (şarj kaybı dahil)
let yolHepsi = false;
export function yollarCard(M) {
  const Y = M.yollar || [];
  if (!Y.length) return '';
  const birim = M.toggAyBirim(M.mi);
  const bedel = (y) => (y.tukTop ? ((y.km * y.tukTop) / 100 / M.carEff) * birim : null);
  const para = (v) => (v != null ? `${num(v)} ₺` : '–');
  const gunId = (y) => new Date(y.zaman * 1000).toDateString();
  const gun = (t) => { const d = new Date(t * 1000), b = new Date(), dun = new Date(b); dun.setDate(b.getDate() - 1); return d.toDateString() === b.toDateString() ? 'Bugün' : d.toDateString() === dun.toDateString() ? 'Dün' : d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' }); };
  const topla = (L) => ({ km: L.reduce((t, y) => t + y.km, 0), tl: L.reduce((t, y) => t + (bedel(y) || 0), 0) });
  const s = Y[0], h = topla(Y.filter((y) => Date.now() / 1000 - y.zaman < 7 * 86400));
  // Tüketim sözü: önceki yolların km ağırlıklı ortalamasına göre
  const on = Y.slice(1, 40).filter((y) => y.tuk > 0), onKm = on.reduce((t, y) => t + y.km, 0);
  const ort = onKm >= 30 ? on.reduce((t, y) => t + y.tuk * y.km, 0) / onKm : null;
  const fark = ort && s.tuk ? Math.round((s.tuk / ort - 1) * 100) : null;
  // Karneye giren yolculukta karnenin ölçüsü kullanılır (hava ve trafik hesaba katılır); iki kart çelişmesin
  const krn = karneYollari(Y, M.hava).find((p) => p.t2 === s.zaman), kf = krn ? farkSozu(krn.fark) : null;
  const soz = kf ? `<em class="${!kf.yuz ? '' : krn.fark < 0 ? 'iyi' : 'cok'}">${kf.yuz ? `beklenenden ${kf.yuz} ${kf.ad}` : kf.ad}</em>` : fark == null ? '' : Math.abs(fark) < 5 ? '<em>her zamanki gibi</em>' : `<em class="${fark < 0 ? 'iyi' : 'cok'}">her zamankinden %${Math.abs(fark)} ${fark < 0 ? 'az' : 'fazla'}</em>`;
  // Liste o günün bütün yolculuklarını gösterir (en sondaki dahil); gün başlığındaki toplam görünen satırların toplamıdır
  const liste = Y.slice(0, yolHepsi ? 40 : 5), enUzun = Math.max(...liste.map((y) => y.km));
  const gunler = [...new Set(liste.map(gunId))];
  return `
  <div class="card yc">
    <div class="yc-ust"><span>Son yolculuk</span><span>${gun(s.zaman)}</span></div>
    <div class="yc-ana"><b class="num">${num(s.km, 1)}<small>km</small></b>${bedel(s) != null ? `<b class="num tl">${num(bedel(s))}<small>₺</small></b>` : ''}</div>
    <div class="yc-yol" aria-hidden="true"><i></i><span class="yc-oto"><img src="img/t10x-ust.webp" alt="" width="26" height="55"></span></div>
    <div class="yc-uc"><div><b>${hm(s.zaman - s.dk * 60)}</b><span>çıkış</span></div>
      <div><b>${dur(s.dk)}</b><span>${s.hiz ? `ortalama ${num(s.hiz)} km/sa` : 'sürdü'}</span></div>
      <div><b>${hm(s.zaman)}</b><span>varış</span></div></div>
    ${s.tuk ? `<p class="yc-tuk">${icon('bolt')}<span>100 km'de <b>${num(s.tuk)} kWh</b></span>${soz}</p>` : ''}
    ${s.sur_tuk ? `<p class="kr-not">Araç ayrıca ${dur(s.dur_dk).replace(' 0 dk', '')} park hâlinde açık kaldı ve ≈ ${num(((s.tukTop - s.tuk) * s.km) / 100)} kWh harcadı. Tutara bu da dahil.</p>` : ''}
    ${Y.length > 1 ? `<div class="yc-onc">${gunler.map((g) => { const L = liste.filter((y) => gunId(y) === g), t = topla(L); return `
      <section class="yc-g"><div class="yc-gun"><b>${gun(L[0].zaman)}</b><span>${num(t.km)} km · ${num(t.tl)} ₺</span></div>
${L.map((y) => `<div class="yc-sat"><div><b>${hm(y.zaman - y.dk * 60)} – ${hm(y.zaman)}${y === s ? '<em>son</em>' : ''}</b><span>${dur(y.dk)}${y.tuk ? ` · ${num(y.tuk)} kWh/100 km` : ''}</span></div>
        <div><b>${num(y.km, 1)} km</b><span>${para(bedel(y))}</span></div><i style="width:${((y.km / enUzun) * 100).toFixed(1)}%"></i></div>`).join('')}</section>`; }).join('')}</div>
    <div class="yc-hafta"><span>Son 7 gün</span><b>${num(h.km)} km · ${num(h.tl)} ₺</b></div>` : '<p class="kr-not">Yolculuklar bundan sonra burada birikir</p>'}
    ${Y.length > 5 ? `<button class="btn ghost" id="yl-more" style="margin-top:12px">${yolHepsi ? 'Daha az göster' : 'Tümünü göster'}</button>` : ''}
  </div>`;
}

// Önümüzdeki günlerin sonunda beklenen pil yüzdesi (ogrenme.js simdiDurum.gunler): ince çubuklar
function gunSerit(A) {
  const g = A.gunler.slice(0, 7);
  if (g.length < 2) return '';
  return `<div class="gs" role="img" aria-label="Gün sonunda beklenen pil yüzdesi">${g.map((x) =>
    `<div class="${x.soc < A.alt ? 'az' : ''}"><div class="s"><i style="height:${x.soc}%"></i></div><b>${x.soc < 1 ? '–' : num(x.soc)}</b><span>${GUN_K[new Date(x.ts * 1000).getDay()]}</span></div>`).join('')}</div>`;
}

function aracSimdiCard(M) {
  const A = M.aracSimdi;
  if (!A) return '';
  const alt = A.sarjda && A.cikis ? `${A.cikis.not} yaklaşık %${num(A.cikis.soc)}`
    : A.altinda ? `${A.altinNot} %${A.alt} altı` : 'Şarj gerekmiyor';
  return `
  <div class="card simdi">
    <div class="gs-b num"><b>${A.altinda ? A.isGunu : '10+'}</b><span>iş günü yeter</span><em>${alt}</em></div>
    ${gunSerit(A)}
  </div>`;
}

// Yer listesi: önce Antalya ve Adana (nereye), sonra 81 il alfabetik, sonra tatil yerleri; en sonda elle km
const yerSecenek = (secili, ozel = false) => {
  const opt = (ad) => `<option${ad === secili ? ' selected' : ''}>${ad}</option>`;
  const iller = IL.map(([ad]) => ad);
  return `${ozel ? `<optgroup label="Sık">${['Antalya', 'Adana'].map(opt).join('')}</optgroup>` : ''}
    <optgroup label="İller">${iller.filter((x) => !ozel || !['Antalya', 'Adana'].includes(x)).map(opt).join('')}</optgroup>
    <optgroup label="Tatil yerleri">${TATIL.map(([ad]) => opt(ad)).join('')}</optgroup>
    ${ozel ? '<option value="-1">Başka (km gir)…</option>' : ''}`;
};

function yarinGun() {
  const y = new Date(Date.now() + 864e5);
  return `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
}

function openYolculuk(M) {
  const gun0 = yarinGun();
  let yol = 1;                                                     // 1 tek yön, 2 gidiş-dönüş
  let dcTur = 'ind';                                               // DC: indirimli (kampanyalı istasyon) / indirimsiz
  openSheet(`
    <div class="yp-bas"><h3>Yolculuk planla</h3><button class="yp-kapat" id="cancel" aria-label="Kapat">✕</button></div>
    <div class="yp-giris">
      <label class="yp-g"><span>Nereden</span><select class="input" id="yp-n">${yerSecenek('İstanbul')}</select></label>
      <label class="yp-g"><span>Nereye</span><select class="input" id="yp-s">${yerSecenek('Antalya', true)}</select></label>
      <div class="yp-g"><span>Çıkış</span><div class="yp-tarih"><input class="input" type="date" id="yp-t" value="${gun0}">
        <select class="input" id="yp-saat">${Array.from({ length: 38 }, (_, i) => { const h = 4 + Math.floor(i / 2), m = i % 2 ? '30' : '00'; const v = `${String(h).padStart(2, '0')}:${m}`; return `<option${v === '08:00' ? ' selected' : ''}>${v}</option>`; }).join('')}</select></div></div>
      <div class="yp-g"><span>Yol</span><div class="yp-seg" id="yp-y"><button data-y="1" class="on">Tek yön</button><button data-y="2">Gidiş-dönüş</button></div></div>
      <label class="yp-g"><span>Otoyol hızı</span><select class="input" id="yp-h">${HIZLAR.map(([h], i) => `<option value="${i}"${h === 120 ? ' selected' : ''}>${h} km/sa</option>`).join('')}</select></label>
      <div class="yp-g"><span>DC fiyatı (Trugo)</span><div class="yp-seg" id="yp-dc"><button data-dc="ind" class="on">${num(Number(M.car.public_tl) || 12, 2)} ₺</button><button data-dc="tam">${num(Number(M.car.public_tl_tam) || 14.98, 2)} ₺</button></div></div>
      <label class="yp-g yp-tam" id="yp-kmf" style="display:none"><span>Tek yön km</span><input class="input num" id="yp-km" inputmode="numeric" placeholder="km"></label>
    </div>
    <div id="yp-sonuc" class="kr-cam yp-sonuc"></div>`, (sh) => {
    sh.querySelector('#cancel').onclick = () => closeSheet();
    let sira = 0;                                                  // geç gelen hava cevabı yeni seçimi ezmesin
    const hesap = (yenile = true) => {
      const buSira = ++sira;
      const nereden = sh.querySelector('#yp-n').value, nereye = sh.querySelector('#yp-s').value;
      const elle = nereye === '-1';
      sh.querySelector('#yp-kmf').style.display = elle ? '' : 'none';
      const out = sh.querySelector('#yp-sonuc');
      let km;
      if (elle) km = parseInt(String(sh.querySelector('#yp-km').value).replace(/\D/g, ''), 10);
      else if (nereden === nereye) { out.innerHTML = '<p class="kr-not" style="margin:0">Nereden ve nereye aynı</p>'; return; }
      else km = yolMesafesi(nereden, nereye);
      if (!(km > 0)) { out.innerHTML = '<p class="kr-not" style="margin:0">Tek yön km gir</p>'; return; }
      const kalkis = yerKoord(nereden) || [41.01, 28.97], varisK = elle ? kalkis : yerKoord(nereye);
      const gun = sh.querySelector('#yp-t').value || gun0;
      const hiz = HIZLAR[Number(sh.querySelector('#yp-h').value)];
      // Plan hemen çizilir: saklı hava tahmini, yoksa bugünün sıcaklığı; tazesi arkadan gelince yerinde güncellenir
      const yer = [varisK[0], varisK[1], gun, kalkis[0], kalkis[1]], hazir = havaHazir(...yer);
      const T = hazir?.T ?? null;
      if (yenile && !hazir?.taze) yolHavasi(...yer).then((t) => { if (t != null && t !== T && buSira === sira && sh.isConnected) hesap(false); });
      const planOpt = { km, gidisDonus: yol === 2, T: T ?? M.ogrenme?.bugunT, M, katsayi: hiz[1], lpgKatsayi: hiz[2], dcFiyat: dcTur === 'tam' ? (Number(M.car.public_tl_tam) || 14.98) : (Number(M.car.public_tl) || 12) };
      let P = planla(planOpt);
      const hedefAd = elle ? 'Varış' : nereye;
      // Şarj: şu anki yüzdeden çıkış yüzdesine; en geç ne zaman takılmalı (çıkış 08:00)
      const A = M.activeSession?.socNow != null ? { soc: M.activeSession.socNow } : M.aracSimdi ? { soc: M.aracSimdi.soc } : null;
      const cap = Number(M.car.battery_kwh) || 89.6;
      const eksik = A ? Math.max(0, P.hedefBasla - A.soc) : null;
      const kwhPriz = A ? (eksik / 100) * cap / (M.carEff || 0.87) : null;
      const kw = Math.max(1, (M.sessions.find((x) => x.peak_w)?.peak_w || 1900) / 1000);
      const saat = A ? kwhPriz / kw : null;
      const cikisSaat = sh.querySelector('#yp-saat').value || '08:00';
      const hm2c = (d) => d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
      const cikis = new Date(`${gun}T${cikisSaat}:00`), tak = A ? new Date(cikis.getTime() - saat * 3600e3) : null;
      // Yetişmiyorsa: şimdi takılırsa çıkışa kadar ulaşılacak yüzde; plan bu yüzdeyle yeniden kurulur
      const kalanSaat = Math.max(0, (cikis - Date.now()) / 3600e3);
      const yetismez = A && eksik > 0.5 && tak < new Date();
      if (yetismez) P = planla({ ...planOpt, baslaSoc: Math.floor(Math.min(P.hedefBasla, A.soc + (kalanSaat * kw * (M.carEff || 0.87) / cap) * 100)) });
      const buyuk = (t) => t.charAt(0).toLocaleUpperCase('tr-TR') + t.slice(1);
      const baslik = !A ? `${buyuk(new Date(cikis - 864e5).toLocaleDateString('tr-TR', { weekday: 'long' }))} akşamı şarj et`
        : eksik <= 0.5 ? 'Ek şarj gerekmiyor'
          : tak < new Date() ? 'Hemen şarja tak'
            : `${buyuk(tak.toLocaleDateString('tr-TR', { weekday: 'long' }))} ${tak.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}'de şarja tak`;
      const alt = yetismez ? `Şu an %${num(A.soc)} → ${hm2c(cikis)}'de %${num(P.basla)} · %${num(P.hedefBasla)} için ${saat >= 1 ? `${Math.round(saat)} saat` : `${Math.round(saat * 60)} dk`} gerekiyor`
        : A && eksik > 0.5 ? `Şu an %${num(A.soc)} · evde ${num(kwhPriz)} kWh · ${saat >= 1 ? `${Math.round(saat)} saat` : `${Math.round(saat * 60)} dk`}` : A ? `Şu an %${num(A.soc)}` : '';
      // Saatler: ortalama hız seçilen hızın %85'i (şehir çıkışı, yavaşlama); DC molaları eklenir
      const ortHiz = hiz[0] * 0.85;
      const saatAt = (k) => new Date(cikis.getTime() + (k / ortHiz) * 3600e3
        + P.duraklar.filter((d) => d.km < k).reduce((t, d) => t + d.dk, 0) * 60e3);
      const hm2 = (d) => d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
      const varisT = saatAt(km);                                       // varış (gidiş-dönüşte dönüş noktası)
      const sureDk = Math.round((varisT - cikis) / 60e3);
      const sureYaz = (dk) => `${Math.floor(dk / 60)} sa ${dk % 60} dk`;
      const gunFarki = varisT.toDateString() !== cikis.toDateString() ? ' (ertesi gün)' : '';
      // Rota şeridi: başlangıç, DC durakları, (dönüş noktası), varış
      const pos = (k) => Math.min(100, Math.max(0, (k / P.topKm) * 100));
      const noktalar = [
        { k: 0, ad: nereden, ust: hm2(cikis), alt: `%${num(P.basla)}`, tur: 'bas' },
        ...P.duraklar.map((d, j) => ({ k: d.km, ust: d.km < km ? hm2(saatAt(d.km)) : '', alt: `%${d.son}<em>${d.dk}′</em>`, tur: 'dc', no: j + 1 })),   // varış saati · çıkış % · mola dk
        ...(yol === 2 ? [{ k: km, ad: hedefAd, ust: hm2(varisT), alt: P.varis != null ? `%${num(P.varis)}` : '', tur: 'don' }] : []),
        { k: P.topKm, ad: yol === 2 ? nereden : hedefAd, ust: yol === 2 ? '' : hm2(varisT), alt: `%${num(yol === 2 ? P.donus : P.varis)}`, tur: 'son' },
      ];
      // Şehir noktasına çok yakın DC durağının saati şehrin saatiyle çakışmasın
      for (const n of noktalar) if (n.tur === 'dc' && noktalar.some((o) => o.tur !== 'dc' && Math.abs(pos(o.k) - pos(n.k)) < 9)) n.ust = '';
      const serit = `<div class="yp-rota">
        <div class="yp-cizgi"></div>
        ${noktalar.map((n) => `<div class="yp-n ${n.tur}${pos(n.k) > 88 ? ' sag' : pos(n.k) < 12 ? ' sol' : ''}" style="left:${pos(n.k).toFixed(1)}%">
          <small class="ad">${esc(n.ad || '')}</small><small>${esc(n.ust)}</small><i>${n.tur === 'dc' ? icon('bolt') : ''}</i><b>${n.alt}</b></div>`).join('')}
      </div>`;
      const dc = dcTur === 'tam' ? (Number(M.car.public_tl_tam) || 14.98) : (Number(M.car.public_tl) || 12);
      out.innerHTML = `
        <div class="yp-ana"><span>${baslik}</span><b>%${num(P.basla)}</b></div>
        ${alt ? `<p class="kr-not" style="margin:2px 0 0">${alt}</p>` : ''}
        ${serit}
        <div class="yp-sure">${icon('clock')}<span><b>${hm2(cikis)} → ${hm2(varisT)}</b>${gunFarki} · ${yol === 2 ? 'tek yön ' : ''}${sureYaz(sureDk)}${(() => { const m = P.duraklar.filter((d) => d.km < km).reduce((t, d) => t + d.dk, 0); return m ? ` <small>· ${m} dk mola dahil</small>` : ''; })()}</span>${T != null ? `<em class="yp-hava" title="Yol boyu ortalama sıcaklık">${icon('thermo')}${num(T, 0)}°</em>` : ''}</div>
        <div class="yp-izgara">
          <div><b>${num(P.topKm)} km</b><span>${num(P.c, 1)} kWh/100 km</span></div>
          <div><b>${num(P.menzil)} km</b><span>otoyol menzili</span></div>
          <div><b>${P.dcDurak ? `${P.molaDk} dk` : 'Yok'}</b><span>${P.dcDurak ? `${P.dcDurak} DC molası` : 'DC molası'}</span></div>
          <div class="yesil"><b>${num(P.tl)} ₺</b><span>Toplam Masraf</span></div>
          <div class="yp-ikili"><b>${num(P.evTl)} ₺ / ${num(P.dcTl)} ₺</b><span>Ev / DC fiyatı</span></div>
          <div class="lpg"><b>${num(P.lpgTl)} ₺</b><span>LPG'li araçla</span></div>
        </div>
        <p class="kr-not yp-not" data-son>Tüketimin ${num(P.temel, 1)} → ${hiz[0]} km/sa'te ${num(P.c, 1)} · durağa %${YEDEK} ile (${num(P.yedekKm)} km yedek) · DC ${num(dc, 2)} ₺, 150 kW · ortalama hız ≈ ${num(ortHiz)} km/sa</p>
        ${elle ? '' : `<a class="btn primary yp-harita" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${nereye}, Türkiye`)}">${icon('car')}Haritada aç, araca gönder</a>
        <p class="kr-not">Google Haritalar'da yeri seç → <b>Paylaş</b> → <b>Trumore</b></p>`}`;
    };
    sh.querySelectorAll('#yp-dc button').forEach((b) => b.addEventListener('click', () => {
      dcTur = b.dataset.dc;
      sh.querySelectorAll('#yp-dc button').forEach((x) => x.classList.toggle('on', x === b));
      hesap();
    }));
    sh.querySelectorAll('#yp-y button').forEach((b) => b.addEventListener('click', () => {
      yol = Number(b.dataset.y);
      sh.querySelectorAll('#yp-y button').forEach((x) => x.classList.toggle('on', x === b));
      hesap();
    }));
    for (const id of ['#yp-n', '#yp-s', '#yp-t', '#yp-h', '#yp-saat']) sh.querySelector(id).addEventListener('change', () => hesap());
    sh.querySelector('#yp-km').addEventListener('change', () => hesap());
    hesap();
  });
}

// Sürüş karnesi (yolculuk yolculuk, havaya göre beklenenle kıyas) + LPG'ye göre tasarruf kumbarası
function karneCard(M) {
  const c = M.car;
  const parca = karneYollari(M.yollar, M.hava).slice(-6);
  const birim = M.toggAyBirim(M.mi) / (M.carEff || 0.87);                       // bataryaya giren 1 kWh'in ₺'si
  const kart = parca.map((p) => {
    return { p, tl: ((p.bek - p.ger) / 100) * p.km * birim };
  });
  const son = kart[kart.length - 1];
  const tas = tasarruf(M), biriken = tas ? tas.tl : null;
  const K = c.kumbara || {};
  const hedef = Number(K.tutar) || 0;
  const oran = hedef && biriken != null ? Math.min(100, (biriken / hedef) * 100) : null;
  if (!son && biriken == null) return '';
  return `
  <div class="card karar karne evde">
    <div class="kr-head">
      <div><div class="kr-lbl">Sürüş karnesi</div>
        <div class="kr-title">${son ? (() => { const f = farkSozu(son.p.fark); return f.yuz ? `Beklenenden <span style="color:var(${son.p.fark < 0 ? '--good' : '--mid'})">${f.yuz}</span> ${f.ad}` : 'Tam beklendiği gibi'; })() : 'Sürüş bekleniyor'}</div></div>
      ${son ? `<span class="kr-pill" style="--pc:${son.p.fark <= 0 ? 'var(--good)' : 'var(--mid)'}">${son.tl >= 0 ? '+' : '−'}${num(Math.abs(son.tl))} ₺</span>` : ''}
    </div>
    ${son ? `<p class="kr-not">Son sürüş: ${new Date(son.p.t2 * 1000).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} · ${num(son.p.km)} km · ${num(son.p.T, 0)} °C · ort. ${num(son.p.hiz, 0)}&nbsp;km/s<br>Bu hava ve trafikte beklenen ${num(son.p.bek, 1)} · aracın ölçtüğü ${num(son.p.ger, 1)} kWh/100 km</p>
    ${(() => {
      const fark = kart.map((k) => -k.p.fark), ort = fark.reduce((t, x) => t + x, 0) / fark.length;
      const iyi = fark.filter((x) => x >= 0).length, enIyi = Math.max(...fark), enKotu = Math.min(...fark);
      const yz = (x) => (Math.abs(x) < 0.05 ? '%0' : `${x > 0 ? '+' : '−'}%${num(Math.abs(x), Math.abs(x) < 1 ? 1 : 0)}`);
      return `<div class="kn-ozet">
        <div><b style="color:${ort >= 0 ? 'var(--good)' : 'var(--mid)'}">${yz(ort)}</b><span>son ${kart.length} sürüş ortalaması</span></div>
        <div><span style="color:var(--good)">${iyi} verimli</span><br><span style="color:var(--mid)">${kart.length - iyi} fazla</span><br><small>en iyi ${yz(enIyi)} · en kötü ${yz(enKotu)}</small></div>
      </div>`;
    })()}` : ''}
    ${biriken != null ? `<div class="kr-cam">
      <div class="kr-row" style="margin-top:0"><span class="kr-lbl">Tasarruf kumbarası${tas.bas ? ` · ${new Date(tas.bas).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })}’dan beri` : ''}</span><button class="kn-hedef" id="kn-hedef">${icon('edit')}</button></div>
      <div class="kn-tutar"><b>≈ ${num(biriken)} ₺</b><span>LPG'li araca göre cebinde kaldı</span></div>
      <div class="kr-not">${num(tas.km)} km · LPG ${num(tas.lpgTl)} ₺ − şarj ${num(tas.gider)} ₺</div>
      ${hedef ? `<div class="kr-bar"><i style="width:${oran.toFixed(1)}%;background:var(--good)"></i></div>
      <p class="kr-not">${esc(K.ad || 'Hedef')}: ${num(hedef)} ₺ · %${num(oran)}${oran >= 100 ? ' · hedefe ulaştın' : ` · ≈ ${num(hedef - biriken)} ₺ kaldı`}</p>`
      : '<p class="kr-not">Bir hedef koy (örneğin kışlık lastik); ilerlemesini burada izle.</p>'}
    </div>` : ''}
  </div>`;
}

function openKumbara(M, app) {
  const K = M.car.kumbara || {};
  openSheet(`
    <h3>Kumbara hedefi</h3>
    <div class="field"><div><label for="kb-ad">Hedef</label></div><input class="input" id="kb-ad" value="${esc(K.ad || '')}" placeholder="Kışlık lastik"></div>
    <div class="field"><div><label for="kb-t">Tutar (₺)</label></div><input class="input num" id="kb-t" inputmode="numeric" value="${K.tutar || ''}" placeholder="₺"></div>
    <div class="btn-row" style="margin-top:14px"><button class="btn ghost" id="cancel">Vazgeç</button><button class="btn primary" id="save">${icon('check')}Kaydet</button></div>`, (sh) => {
    sh.querySelector('#cancel').onclick = () => closeSheet();
    sh.querySelector('#save').onclick = async () => {
      const t = parseInt(String(sh.querySelector('#kb-t').value).replace(/\D/g, ''), 10);
      try {
        await app.store.patch('settings/car/kumbara', { ad: sh.querySelector('#kb-ad').value.trim() || null, tutar: t > 0 ? t : null });
        closeSheet(); toast('Kaydedildi');
      } catch { toast('Kaydedilemedi'); }
    };
  });
}

// Bakım ve evrak takvimi: 12 aylık zaman şeridi + dönem halkalı satırlar; dokununca ayrıntı ve tek dokunuşla yenileme
let tkAcik = null;
const tkRenk = (k) => (k <= 7 ? 'var(--bad)' : k <= 30 ? 'var(--mid)' : 'var(--good)');
const tkKalan = (k) => (k < 0 ? [String(-k), 'gün geçti'] : k === 0 ? ['Bugün', ''] : k < 60 ? [String(k), 'gün']
  : k < 365 ? [String(Math.round(k / 30)), 'ay'] : [(k / 365).toFixed(1).replace('.', ','), 'yıl']);
const tkTarih = (d, ay = 'short') => d.toLocaleDateString('tr-TR', { day: 'numeric', month: ay, year: 'numeric' });

function takvimCard(M) {
  const L = takvim(M);
  const ilk = L[0];
  // Zaman şeridi: bu aydan itibaren 12 ay; 12 ay içindeki kalemler işaretlenir
  const bugun = new Date(), bas = new Date(bugun.getFullYear(), bugun.getMonth(), 1), son = new Date(bas.getFullYear(), bas.getMonth() + 12, 1);
  const konum = (d) => ((d - bas) / (son - bas)) * 100;
  const aylar = Array.from({ length: 12 }, (_, i) => new Date(bas.getFullYear(), bas.getMonth() + i, 1));
  const yakin = L.filter((x) => x.tarih < son), uzak = L.length - yakin.length;
  // Kutucuğu saran köşeli çerçeve: üst ortadan saat yönünde, dönemin geçen kısmı kadar dolar
  const CERCEVE = 'M23 3.5H30A12.5 12.5 0 0 1 42.5 16V30A12.5 12.5 0 0 1 30 42.5H16A12.5 12.5 0 0 1 3.5 30V16A12.5 12.5 0 0 1 16 3.5Z';
  const halka = (x) => `<svg class="tk-halka" viewBox="0 0 46 46"><path d="${CERCEVE}" class="iz" pathLength="100"/>
      <path d="${CERCEVE}" class="dolu" pathLength="100" stroke-dasharray="${(x.oran * 100).toFixed(1)} 100"/></svg>`;
  return `
  <div class="card karar takvim evde">
    <div class="kr-head">
      <div><div class="kr-lbl">Bakım ve evrak</div>
        <div class="kr-title">${ilk ? `Sıradaki: ${ilk.kisa || ilk.ad}` : 'Takvim'}</div>
        ${ilk ? `<div class="tk-alt" style="color:${ilk.kalan <= 30 ? tkRenk(ilk.kalan) : `var(--tk-${ilk.ikon})`}">${ilk.tahmini ? '≈ ' : ''}${tkKalan(ilk.kalan).join(' ')} · ${tkTarih(ilk.tarih, 'long')}</div>` : ''}</div>
      <button class="kr-pill tk-duzen" id="tk-duzen">${icon('edit')}Düzenle</button>
    </div>
    <div class="tk-serit">
      <div class="tk-cizgi"><b style="left:${konum(bugun).toFixed(1)}%"></b>
        ${Object.values(yakin.reduce((g, x) => { const k = x.tarih.toDateString(); (g[k] ||= []).push(x); return g; }, {})).map((grup) => {
          const x = grup[0];
          return `<i class="tk-nokta${x.kalan <= 30 ? ' yakin' : ''}" data-tk="${x.id}" style="left:${konum(x.tarih).toFixed(1)}%;--tc:var(--tk-${x.ikon});--uc:${tkRenk(x.kalan)}" title="${esc(grup.map((g) => g.kisa || g.ad).join(' · '))}">${tkIkon(x.ikon)}${grup.length > 1 ? `<em>${grup.length}</em>` : ''}</i>`;
        }).join('')}</div>
      <div class="tk-aylar">${aylar.map((d) => `<span>${AY_K[d.getMonth()].slice(0, 3)}</span>`).join('')}</div>
      ${uzak ? `<div class="tk-uzak">+${uzak} kalem 12 aydan sonra ›</div>` : ''}
    </div>
    <div class="kr-cam tk-liste">
      ${L.map((x) => {
        const [n, b] = tkKalan(x.kalan);
        const acik = tkAcik === x.id;
        return `<div class="tk-kalem${acik ? ' acik' : ''}${x.kalan <= 30 ? ' yakin' : ''}" style="--tc:var(--tk-${x.ikon});--uc:${tkRenk(x.kalan)}" data-tk="${x.id}">
        <button class="tk-satir" data-tk-ac="${x.id}" aria-expanded="${acik}">
          <span class="tk-ikon">${halka(x)}${tkIkon(x.ikon)}</span>
          <span class="tk-orta"><b>${x.ad}</b><small>${x.tahmini ? '≈ ' : ''}${tkTarih(x.tarih)}${x.not ? ` · ${esc(x.not)}` : ''}</small></span>
          <span class="tk-sag"><b>${x.tahmini ? '≈' : ''}${n}</b><small>${b}</small></span>
        </button>
        <div class="tk-detay">
          <div class="tk-donem"><span>${tkTarih(x.bas)}</span><span>%${Math.round(x.oran * 100)} geçti</span><span>${tkTarih(x.tarih)}</span></div>
          <div class="tk-bar"><i style="width:${(x.oran * 100).toFixed(1)}%"></i></div>
          <div class="tk-cipler"><span>${icon('clock')}${esc(x.donem)}</span><span>${icon('bell')}30 · 7 · 1 gün önce</span></div>
          ${x.eylem ? `<button class="tk-eylem" data-tk-eylem="${x.id}">${icon('check')}<span>${x.eylem.etiket}</span></button>` : ''}
        </div>
      </div>`;
      }).join('')}
    </div>
  </div>`;
}

function takvimEtkilesim(el, M, app) {
  const kart = el.querySelector('.takvim');
  if (!kart) return;
  const ac = (id) => {
    tkAcik = tkAcik === id ? null : id;
    kart.querySelectorAll('.tk-kalem').forEach((k) => {
      const a = k.dataset.tk === tkAcik;
      k.classList.toggle('acik', a);
      k.querySelector('.tk-satir').setAttribute('aria-expanded', a);
    });
  };
  kart.querySelectorAll('[data-tk-ac]').forEach((b) => b.addEventListener('click', () => ac(b.dataset.tkAc)));
  kart.querySelectorAll('.tk-nokta').forEach((b) => b.addEventListener('click', () => {
    if (tkAcik !== b.dataset.tk) ac(b.dataset.tk);
    kart.querySelector(`.tk-kalem[data-tk="${b.dataset.tk}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }));
  // İki dokunuşla onay: ilkinde soru, ikincisinde kayıt (4 sn içinde)
  kart.querySelectorAll('[data-tk-eylem]').forEach((b) => b.addEventListener('click', async () => {
    const x = takvim(M).find((k) => k.id === b.dataset.tkEylem);
    if (!x?.eylem) return;
    if (!b.classList.contains('onay')) {
      b.classList.add('onay');
      b.querySelector('span').textContent = `${x.eylem.onay} Tekrar dokun`;
      setTimeout(() => { if (b.isConnected) { b.classList.remove('onay'); b.querySelector('span').textContent = x.eylem.etiket; } }, 4000);
      return;
    }
    try {
      await app.store.patch('settings/car/takvim', x.eylem.yama(M.S.car?.takvim || {}));
      toast('Kaydedildi');
    } catch { toast('Kaydedilemedi'); }
  }));
}

function openTakvim(M, app) {
  const T = M.S.car?.takvim || {};
  const alan = (id, ad, alt, tip = 'date', ph = '') => `<div class="field"><div><label for="tk-${id}">${ad}</label>${alt ? `<small>${alt}</small>` : ''}</div>
    <input class="input${tip === 'date' ? '' : ' num'}" ${tip === 'date' ? 'type="date"' : 'inputmode="numeric"'} id="tk-${id}" value="${esc(String(T[id] ?? ''))}" placeholder="${ph}"></div>`;
  openSheet(`
    <h3>Bakım ve evrak</h3>
    <div class="sh-sub">Yaklaşınca 30, 7 ve 1 gün önce hatırlatılır</div>
    ${alan('bakim_km', 'Son bakım km', 'Hiç bakım yapılmadıysa boş bırak', 'num', 'km')}
    ${alan('tescil', 'Tescil tarihi', 'İlk bakım ve ilk muayene buna göre')}
    ${alan('bakim_tarih', 'Son bakım tarihi', 'Hiç bakım yapılmadıysa tescil tarihi')}
    ${alan('bakim_aralik_km', 'Bakım aralığı (km)', 'Servis kitapçığındaki değer', 'num', String(BAKIM_KM))}
    ${alan('bakim_aralik_ay', 'Bakım aralığı (ay)', '', 'num', String(BAKIM_AY))}
    ${alan('muayene', 'Muayene tarihi', 'Yeni araçta ilk muayene 3 yıl sonra')}
    ${alan('kasko', 'Kasko bitişi', '')}
    ${alan('trafik', 'Trafik sigortası bitişi', '')}
    <div class="btn-row" style="margin-top:14px">
      <button class="btn ghost" id="cancel">Vazgeç</button>
      <button class="btn primary" id="save">${icon('check')}Kaydet</button>
    </div>`, (sh) => {
    sh.querySelector('#cancel').onclick = () => closeSheet();
    sh.querySelector('#save').onclick = async () => {
      const v = {};
      for (const id of ['tescil', 'bakim_tarih', 'muayene', 'kasko', 'trafik']) v[id] = sh.querySelector(`#tk-${id}`).value || null;
      for (const id of ['bakim_km', 'bakim_aralik_km', 'bakim_aralik_ay']) {
        const n = parseInt(String(sh.querySelector(`#tk-${id}`).value).replace(/\D/g, ''), 10);
        v[id] = Number.isFinite(n) && n > 0 ? n : null;
      }
      try { await app.store.patch('settings/car/takvim', v); closeSheet(); toast('Kaydedildi'); } catch { toast('Kaydedilemedi'); }
    };
  });
}

// Dışarıda (DC) şarj ekle: yüzde ve km araçtan gelir, yalnız kWh ve fiyat girilir. eksik: Pi'nin fark ettiği şarj
function openDcEkle(M, app, eksik = null) {
  openSheet(`
    <h3>Dışarıda şarj</h3>
    <div class="sh-sub">${eksik ? `${new Date(eksik.ts).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}${eksik.bas != null ? ` · %${num(eksik.bas)} → %${num(eksik.soc)}` : ''}` : 'İstasyon fişindeki ya da uygulamasındaki değerler'}</div>
    <div class="field"><div><label for="de-kwh">Şarj edilen kWh</label>${eksik?.kwh ? `<small>Araç verisine göre ≈ ${num(eksik.kwh, 1)} kWh</small>` : ''}</div>
      <input class="input num" id="de-kwh" inputmode="decimal" placeholder="kWh"></div>
    <div class="field"><div><label for="de-bf">₺/kWh</label></div>
      <input class="input num" id="de-bf" inputmode="decimal" value="${num(Number(M.car.public_tl) || 12, 2)}"></div>
    <div class="btn-row" style="margin-top:14px">
      <button class="btn ghost" id="cancel">${eksik ? 'Şarj değildi' : 'Vazgeç'}</button>
      <button class="btn primary" id="save">${icon('check')}Kaydet</button>
    </div>`, (sh) => {
    sh.querySelector('#cancel').onclick = async () => {
      if (eksik) { try { await app.store.patch('settings/dis_yok', { [eksik.ts]: true }); } catch { return toast('Kaydedilemedi'); } }
      closeSheet();
    };
    sh.querySelector('#save').onclick = async () => {
      const kwh = ondalikSayi(sh.querySelector('#de-kwh').value), birim = ondalikSayi(sh.querySelector('#de-bf').value);
      if (!(kwh > 0 && kwh < 200)) return toast('Şarj edilen kWh gir');
      if (!(birim > 0 && birim < 50)) return toast('₺/kWh gir');
      const ts = eksik ? eksik.ts : Date.now(), odo = eksik?.odo ?? M.aracSimdi?.odo ?? null;
      try { await app.store.patch('settings/dis_sarj', { [ts]: { ts, kwh, birim, odo, yer: 'Dışarıda' } }); closeSheet(); toast('Kaydedildi'); } catch { toast('Kaydedilemedi'); }
    };
  });
}

// Tüketim kartı: bugünkü havada 100 km'de ne yakar, başka havalarda ne yakardı (model: ogrenme.js)
export function ogrenmeCard(M) {
  const O = M.ogrenme;
  if (!O) return '';
  const T = O.bugunT, ort = M.aracSimdi?.gercek?.ort, m = O.model, cap = M.cap;
  const yuzde = (kwh) => `%${num((kwh / cap) * 100)}`;
  const gunKm = O.kmM?.haftaIci;
  let sutun = '', soz = 'Sürüş biriktikçe havaya göre tüketimin burada görünecek.';
  if (m) {
    // 0–20 °C arası beş sütun; bugüne en yakın olanın yerine bugünün sıcaklığı gelir
    const L = [0, 5, 10, 15, 20].map((t) => ({ t }));
    if (T != null) L[Math.max(0, Math.min(4, Math.round(T / 5)))] = { t: T, bugun: true };
    L.forEach((x) => { x.c = m.tahmin(x.t); });
    const enCok = Math.max(...L.map((x) => x.c));
    sutun = `<div class="kr-lbl hs-ad">Hava sıcaklığına göre 100 km'de kWh</div>
    <div class="hs" role="img" aria-label="Hava sıcaklığına göre 100 km'de tüketim">${L.map((x) => `
      <div class="${x.bugun ? 'bu' : ''}"><b>${num(x.c, 1)}</b><span class="s"><i style="height:${((x.c / enCok) * 100).toFixed(1)}%"></i></span><span>${num(x.t)} °C</span>${x.bugun ? '<em>bugün</em>' : ''}</div>`).join('')}</div>`;
    const fark = T != null ? Math.round((m.tahmin(T) / m.tahmin(20) - 1) * 100) : null;
    soz = fark == null ? 'Bugünün hava sıcaklığı henüz gelmedi.'
      : fark >= 2 ? `Hava soğuk olduğu için ılık güne göre <b>%${fark} fazla</b> yakar.` : 'Hava ılık, ısıtma tüketimi artırmıyor.';
  }
  const satir = (ad, deger) => `<div class="hs-sat"><span>${ad}</span><b>${deger}</b></div>`;
  return `
  <div class="card karar ogren evde">
    <div class="kr-head">
      <div><div class="kr-lbl">Bugün 100 km'de ne yakar?</div>
        <div class="kr-title">${O.bugun != null ? `≈ ${num(O.bugun, 1)} kWh <small>bataryanın ${yuzde(O.bugun)}'${EK(Math.round((O.bugun / cap) * 100))}</small>` : 'Veri bekleniyor'}</div></div>
      ${T != null ? `<span class="kr-pill">${icon('thermo')}${num(T, 0)} °C</span>` : ''}
    </div>
    <p class="hs-soz">${soz}</p>
    ${sutun}
    <div class="kr-cam">
      ${O.bugun != null && gunKm > 0 ? satir(`İş günü yolun (≈ ${num(gunKm)} km)`, `≈ ${yuzde((O.bugun * gunKm) / 100)} batarya`) : ''}
      ${m ? satir('Park hâlinde günlük kayıp', `≈ ${num(m.s, 1)} kWh`) : ''}
      ${ort ? satir('Araç ekranındaki ortalama', `${num(ort, 1)} kWh/100 km`) : ''}
      ${satir('Prizden çekilenin bataryaya giren kısmı', `%${num(M.carEff * 100)}`)}
    </div>
  </div>`;
}
// Sayının okunuşuna göre iyelik eki: %20'si, %19'u, %18'i
const EK = (n) => (n % 10 ? ['', 'i', 'si', 'ü', 'ü', 'i', 'sı', 'si', 'i', 'u'][n % 10]
  : ['ı', 'u', 'si', 'u', 'ı', 'si', 'ı', 'i', 'i', 'ı'][Math.floor(n / 10) % 10]);

// Karar eşiği: son kaynak fiyatı ölçeği; solu evde kârlı, sağı DC kârlı; "şu an" ve "eşik" işaretli
function esikBolum(k, evde) {
  const lo = Math.min(k.sktt, k.esikSktt), hi = Math.max(k.sktt, k.esikSktt);
  const pay = Math.max(0.8, (hi - lo) * 1.6);
  const a = Math.floor((lo - pay) * 2) / 2, b = Math.ceil((hi + pay) * 2) / 2;
  const x = (v) => Math.min(100, Math.max(0, ((v - a) / (b - a)) * 100)).toFixed(1);
  const fark = Math.abs(k.sktt - k.esikSktt), oran = (fark / k.sktt) * 100;
  const yon = evde ? 'artarsa' : 'düşerse';
  return `
    <div class="kr-cam kx">
      <div class="kr-row" style="margin-top:0"><span class="kr-lbl">${icon('trend')} Karar ne zaman değişir?</span><span class="kr-not" style="margin:0">son kaynak ₺/kWh</span></div>
      <div class="kx-ust"><b class="num">${num(fark, 2)} ₺</b><span>(%${num(oran)}) ${yon}<br>${evde ? "DC'ye geçmek kârlı olur" : 'evde şarj yeniden kârlı'}</span></div>
      <div class="kx-olcek" style="--e:${x(k.esikSktt)}%;--s:${x(k.sktt)}%">
        <div class="kx-serit"><i class="ev"></i><i class="dc"></i></div>
        <div class="kx-esik"><span>eşik ${num(k.esikSktt, 2)}</span></div>
        <div class="kx-simdi"><span>şu an ${num(k.sktt, 2)}</span></div>
      </div>
      <div class="kx-alt"><span>${icon('home')}Evde kârlı</span><span>DC kârlı${icon('bolt')}</span></div>
      <p class="kr-not">Son kaynak fiyatı her ay güncellenir; eşik, ${k.yil} için evde ve indirimli DC'nin eşit tuttuğu fiyattır.</p>
    </div>`;
}

// Limit yolu (sade): yılın tüketimi tek ince çizgi; limite kadar turkuaz, sonrası kırmızı; limit ayı işaretli
function limitBolum(k) {
  const gun = Array.from({ length: 12 }, (_, i) => new Date(k.yil, i + 1, 0).getDate());
  const yil = gun.reduce((t, g) => t + g, 0);
  let top = 0;
  const kum = gun.map((g) => (top += (k.top * g) / yil));
  const ust = Math.max(kum[11], k.L);
  const lp = ((k.L / ust) * 100).toFixed(1);
  const asim = kum.findIndex((v) => v > k.L);
  const sag = asim < 0 ? 'Limit aşılmıyor' : `${AYLAR[asim]} ayında dolar`;
  const not = k.hepsiSktt ? `${k.yil - 1} limiti aşıldı; ${k.yil} boyunca son kaynak fiyatı geçerli.`
    : k.asimAyi ? `${AYLAR[k.asimAyi - 1]} ayında aşılır${k.skttBas ? `; ${AYLAR[k.skttBas - 1]} ayından son kaynak` : ''}.` : '';
  return `
    <div class="kr-cam ly">
      <div class="kr-row" style="margin-top:0"><span class="kr-lbl">${k.yil} limit yolu</span><span class="ly-sag">${sag}</span></div>
      <div class="ly-cizgi" style="--l:${lp}%;--f:${((Math.min(kum[11], k.L) / ust) * 100).toFixed(1)}%">
        <i class="ic"></i>${asim >= 0 ? '<i class="dis"></i>' : ''}
        <b class="ly-isaret"><span>limit ${num(k.L)} kWh</span></b>
      </div>
      <div class="ly-uc"><span>Ocak</span><span>yıl sonu ≈ ${num(kum[11])} kWh</span></div>
      ${not ? `<p class="kr-not">${not}</p>` : ''}
    </div>`;
}

function kararCard(M) {
  const k = M.karar;
  if (!k) return '';
  const evde = k.evdeKarli;
  const enBuyuk = Math.max(k.evde, k.evdeLimitsiz || 0, k.dcInd, k.dcTam);
  const w = (x) => `${Math.max(0, (x / enBuyuk) * 100).toFixed(1)}%`;
  const asildi = M.exceedDate === 'gecti';                 // bu yılın limiti aşıldıysa şu an zaten son kaynak
  const evPay = k.H * k.sktt;                              // evde seçeneğinde evin payı (son kaynak)
  const satir = (ad, top, parcalar, soluk) => `
    <div class="kr-row${soluk ? ' soluk' : ''}"><span>${ad}</span><b>≈ ${num(top)} ₺</b></div>
    <div class="kr-bar${soluk ? ' soluk' : ''}">${parcalar.map(([x, c]) => `<i style="width:${w(x)};background:${c}"></i>`).join('')}</div>`;
  const dcYaz = (v) => num(v, v % 1 ? 2 : 0);
  // 1 kWh fiyatları (ev: prizden, kayıp dahil → 100 km için duvar tüketimi; DC: kWh doğrudan bataryaya ≈ araç tüketimi)
  const suan = M.toggAyBirim(M.mi);
  const bfSatirlar = [
    ...(asildi ? [] : [{ ad: 'Evde · şu an', b: suan, km: suan * M.per100Duvar, ic: 'home', c: 'var(--ev)' }]),
    { ad: asildi ? 'Evde · şu an (limit aşıldı)' : 'Evde · limit aşılırsa', b: k.toggBirim, km: k.toggBirim * M.per100Duvar, ic: 'home', c: 'var(--bad)' },
    { ad: 'DC indirimli', b: k.dc, km: (k.dc * M.maliyetTuk), ic: 'bolt', c: 'var(--mid)' },
    { ad: 'DC indirimsiz', b: k.dcTamFiyat, km: (k.dcTamFiyat * M.maliyetTuk), ic: 'bolt', c: 'var(--mid)' },
  ];
  const enUcuz = Math.min(...bfSatirlar.map((r) => r.km));
  bfSatirlar.forEach((r) => { r.ucuz = r.km === enUcuz; });
  const bfMax = Math.max(...bfSatirlar.map((r) => r.b));
  return `
  <div class="card karar ${evde ? 'evde' : 'dc'}">
    <div class="kr-head">
      <div><div class="kr-lbl">Şarj kararı · ${k.yil}</div>
        <div class="kr-title">${evde ? 'Evde şarj daha kârlı' : 'DC şarj daha kârlı'}</div></div>
      <span class="kr-pill">${icon(evde ? 'home' : 'bolt')}${evde ? 'Evde' : 'DC'}</span>
    </div>
    <p class="kr-sub">${evde ? "İndirimli DC'ye göre" : 'Evde şarja göre'} yılda <b>≈ ${num(k.fark)} ₺</b> tasarruf</p>
    <div class="kr-bars">
      ${asildi
        ? satir('Evde şarj · şu an (limit aşıldı)', k.evde, [[evPay, 'var(--home)'], [k.evde - evPay, 'var(--ev)']], false)
        : `${k.evdeLimitsiz ? satir('Evde şarj · şu an', k.evdeLimitsiz, [[k.evNormal, 'var(--home)'], [k.evdeLimitsiz - k.evNormal, 'var(--ev)']], false) : ''}
      ${satir('Evde şarj · limit aşılırsa', k.evde, [[evPay, 'var(--home)'], [k.evde - evPay, 'var(--ev)']], false)}`}
      ${satir(`DC indirimli · ${dcYaz(k.dc)} ₺`, k.dcInd, [[k.evNormal, 'var(--home)'], [k.evHakTl, 'var(--ev)'], [(k.T - k.hak) * k.dc, 'var(--mid)']], false)}
      ${satir(`DC indirimsiz · ${dcYaz(k.dcTamFiyat)} ₺`, k.dcTam, [[k.evNormal, 'var(--home)'], [k.evHakTl, 'var(--ev)'], [(k.T - k.hak) * k.dcTamFiyat, 'var(--mid)']], false)}
      <div class="kr-lg"><span><i style="background:var(--home)"></i>Ev</span><span><i style="background:var(--ev)"></i>Togg evde</span><span><i style="background:var(--mid)"></i>Togg DC</span></div>
    </div>
    <div class="kr-cam">
      <div class="kr-row" style="margin-top:0"><span class="kr-lbl">Togg'un 1 kWh maliyeti</span><span class="kr-not" style="margin:0">100 km ≈</span></div>
      <div class="bf-liste">${bfSatirlar.map((r) => `
        <div class="bf-sat${r.ucuz ? ' ucuz' : ''}${r.soluk ? ' soluk' : ''}" style="--c:${r.c}">
          <span class="bf-ic">${icon(r.ic)}</span>
          <div class="bf-orta"><div class="bf-ad">${r.ad}${r.ucuz ? '<em>en ucuz</em>' : ''}</div>
            <div class="bf-cubuk"><i style="width:${Math.max(4, (r.b / bfMax) * 100).toFixed(1)}%"></i></div></div>
          <div class="bf-deg"><b>${num(r.b, 2)} ₺</b><small>${num(r.km)} ₺</small></div>
        </div>`).join('')}</div>
      <p class="kr-not">Ev fiyatı prizden ölçülür, şarj kaybı dahil${asildi ? '' : '; "limit aşılırsa" evin zamlı faturasını da Togg\'a yükler'}. 100 km: araç ${num(M.maliyetTuk, 1)} kWh/100 km.</p>
    </div>
    ${esikBolum(k, evde)}
    ${limitBolum(k)}
  </div>`;
}

export function renderTogg(el, M, app) {
  if (!M.evs.length && !M.histTotal) {
    el.innerHTML = `<div class="card"><div class="empty">${icon('car')}<br>Araç şarj prizi tanımlı değil.<br>Cihazlar sekmesinden prizin türünü <b>Araç şarjı</b> yap.</div></div>`;
    return;
  }
  const yilList = yillar(M);
  if (!yilList.includes(yilSec)) yilSec = M.y;
  const gecmis = yilSec !== M.y;
  const Y = yilModeli(M, yilSec);                      // geçmiş yılda o yılın sonundaki durum
  const yearSess = M.sessions.filter((s) => new Date(s.start * 1000).getFullYear() === yilSec);
  // Şarj sayısı: yalnız tek tek kaydı olan şarjlar (eski uygulamanın günlük verisi kWh/₺ toplamına girer, sayıya girmez)
  const n = yearSess.length;
  const dcYil = (M.disSarj || []).filter((d) => new Date(d.start * 1000).getFullYear() === yilSec);
  const dcKwh = dcYil.reduce((t, d) => t + d.kwh, 0), dcTl = dcYil.reduce((t, d) => t + d.tl, 0);
  const topYilKwh = Y.evYtd + dcKwh, topYilTl = Y.evTl + dcTl, topN = n + dcYil.length;
  const avg = topN ? (yearSess.reduce((t, x) => t + (Number(x.kwh) || 0), 0) + dcKwh) / topN : 0;   // kayıtlı şarjların ortalaması
  const tlPer100 = Y.per100Duvar * Y.toggAyBirim(Y.mi);   // prizden çekilen enerjinin bu ayki Togg birim maliyetiyle bedeli
  const yak = M.per100Tahmini ? '≈ ' : '';
  const skttCost = M.evYtd * M.t.sktt_tl;
  const tum = [...yearSess.map((x) => ({ t: x.start, h: () => sessItem(M, x) })), ...dcYil.map((d) => ({ t: d.start, h: () => disItem(d) }))]
    .sort((a, b) => b.t - a.t);
  const list = showAll ? tum : tum.slice(0, 8);
  const topTl = yearSess.reduce((t, x) => t + (M.sarjTl(x) || 0), 0) + dcTl;
  const sarjBas = topN ? topTl / topN : null;
  const buAyDc = dcYil.filter((d) => new Date(d.start * 1000).getMonth() === M.mi);
  const aySay = new Set([...Y.evMonths.flatMap((k, i) => (k > 0 ? [i] : [])), ...dcYil.map((d) => new Date(d.start * 1000).getMonth())]).size;
  // Yıl özeti: önce tutar; enerji her rakamın altında küçük yazılır
  const kutu = (ic, ad, v, alt) => `<div><span>${icon(ic)}${ad}</span><b class="num">${v}<small>₺</small></b><em>${alt}</em></div>`;
  const yilKutu = [
    gecmis ? kutu('clock', 'Ayda ortalama', num(topYilTl / Math.max(1, aySay)), `${num(topYilKwh / Math.max(1, aySay))} kWh`)
      : kutu('clock', 'Bu ay', num(M.evTlByMonth[M.mi] + buAyDc.reduce((t, d) => t + d.tl, 0)), `${num(M.evMonths[M.mi] + buAyDc.reduce((t, d) => t + d.kwh, 0))} kWh`),
    sarjBas != null ? kutu('plug', 'Şarj başına', num(sarjBas), `${num(avg, 1)} kWh`) : '',
    kutu('car', '100 km yol', `${yak}${num(tlPer100)}`, `${num(Y.maliyetTuk, 1)} kWh · evde şarjla`),
    gecmis ? kutu('bolt', '1 kWh', num(topYilKwh ? topYilTl / topYilKwh : 0, 2), 'ortalama fiyat')
      : kutu('trend', 'Yıl sonunda', `≈ ${num(topYilTl + Math.max(0, M.evProj - M.evYtd) * M.toggAyBirim(M.mi))}`, `≈ ${num(Math.max(M.evProj, M.evYtd) + dcKwh)} kWh`),
  ].join('');
  // Halka: tutarın ev / DC payı. pathLength 100; iki dilim arasında küçük boşluk
  const evPay = topYilTl > 0 ? (Y.evTl / topYilTl) * 100 : 0, bosluk = evPay > 0 && evPay < 100 ? 2.4 : 0;
  const dilim = (bas, boy, sinif) => (boy > 0 ? `<circle class="${sinif}" cx="60" cy="60" r="51" pathLength="100" stroke-dasharray="${boy >= 100 ? 101 : Math.max(0.5, boy - bosluk).toFixed(2)} 100" stroke-dashoffset="${(-bas - bosluk / 2).toFixed(2)}"/>` : '');
  const yer = (sinif, ic, ad, adet, k, t, pay) => `<div class="${sinif}"><span class="yo-ic">${icon(ic)}</span><div><span>${ad}<em>%${num(pay)}</em></span>
    <b class="num">${num(t)}<small>₺</small></b><small>${adet ? `${adet} şarj · ` : ''}${num(k)} kWh${k > 0 ? `<br>${num(t / k, 2)} ₺/kWh` : ''}</small></div></div>`;
  const G = M.aracSimdi?.gercek;
  const BOLUM_HTML = {
    arac: () => `
    ${aracSimdiCard(M)}
    ${G ? aracDurum(G) : ''}
    ${takvimCard(M)}`,
    yol: () => `
    ${yollarCard(M)}
    ${ogrenmeCard(M)}`,
    sarj: () => `
    <div class="card yo">
      <div class="yo-ust">${yilList.length > 1
    ? `<div class="yil-sec"><select id="yil-sec" aria-label="Yıl seç">${yilList.map((v) => `<option value="${v}"${v === yilSec ? ' selected' : ''}>${v} şarjı</option>`).join('')}</select></div>`
    : `<span>${M.y} şarjı</span>`}<span>${topN ? `${topN} şarj · ` : ''}${num(topYilKwh)} kWh</span></div>
      <div class="yo-ana">
        <div class="yo-halka"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="iz" cx="60" cy="60" r="51"/>${dilim(0, evPay, 'ev')}${dilim(evPay, topYilTl > 0 ? 100 - evPay : 0, 'dc')}</svg>
          <div><b class="num">${num(topYilTl)}</b><span>₺ toplam</span></div></div>
        <div class="yo-yer">${yer('ev', 'home', 'Evde', n, Y.evYtd, Y.evTl, evPay)}${yer('dc', 'bolt', 'Dışarıda DC', dcYil.length, dcKwh, dcTl, topYilTl > 0 ? 100 - evPay : 0)}</div>
      </div>
      <div class="yo-kutu">${yilKutu}</div>
      ${Y.evShare > 0 ? `<p class="yo-not">Evde harcanan elektriğin <b>%${num(Y.evShare * 100)}</b> kadarı Togg'a gitti.</p>` : ''}
    </div>
    <div class="card">
      <div class="card-head"><h2>Şarj oturumları</h2><span class="muted ses-top">${tum.length} kayıt</span></div>
      ${(M.dcEksik || []).slice(0, 3).map((d) => `<button class="dc-eksik" data-dc="${d.ts}">${icon('bolt')}<span>${new Date(d.ts).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} dışarıda mı şarj ettin?${d.bas != null ? ` · %${num(d.bas)} → %${num(d.soc)}` : ''}</span><b>Yanıtla</b></button>`).join('')}
      ${tum.length ? `<div class="sess">${list.map((x) => x.h()).join('')}</div>` : '<div class="empty">Henüz oturum yok. Şarj başlayınca otomatik görünür.</div>'}
      ${tum.length > 8 ? `<button class="btn ghost" id="more" style="margin-top:10px">${showAll ? 'Daha az göster' : 'Tümünü göster'}</button>` : ''}
      <button class="btn ghost" id="dc-ekle" style="margin-top:10px">${icon('plus')}Dışarıda şarj ekle</button>
    </div>    <div class="card">
      <div class="card-head"><h2>Aylık şarj</h2><span class="muted" style="font-size:12px;font-weight:600">evde · ₺</span></div>
      <div class="chart short" id="cm"></div>
      <details class="tbl"><summary>Tablo olarak göster</summary>
        <table class="table"><thead><tr><th>Ay</th><th>₺</th><th>kWh</th></tr></thead><tbody>
        ${M.evMonths.map((k, i) => (i <= M.mi ? `<tr class="${M.durum.aylikSktt[i] ? 'sktt' : ''}"><td>${AYLAR[i]}</td><td>${num(M.evTlByMonth[i])}</td><td>${num(k, 1)}</td></tr>` : '')).join('')}
        </tbody></table></details>
    </div>`,
    maliyet: () => `
    ${kararCard(M)}
    ${karneCard(M)}
    <div class="card">
      <h2>Tarife karşılaştırması</h2>
      <p class="hint">Bu yılki Togg şarjının maliyeti, limit aşılıp son kaynak fiyatına geçilseydi:</p>
      <div class="mini-stats" style="grid-template-columns:1fr 1fr 1fr">
        <div><b>${num(M.evTl)}</b><span>şu anki ₺</span></div>
        <div><b style="color:var(--bad)">${num(skttCost)}</b><span>son kaynakta ₺</span></div>
        <div><b>${M.evTl ? '×' + num(skttCost / M.evTl, 1) : '–'}</b><span>kat</span></div>
      </div>
      <p class="chart-note">İstasyonla kıyas: aynı ${num(M.evYtd)} kWh halka açık istasyonda ${num(M.car.public_tl, 2)} ₺/kWh'den ≈ <b>${num(M.evYtd * M.car.public_tl)} ₺</b> ederdi (fiyat Ayarlar'da).</p>
    </div>
    ${ucCard(M)}`,
  };
  el.classList.add('togg-v');
  el.innerHTML = `
    ${sahne(M)}
    <div data-slot="hizli">${hizli(M)}</div>
    <div data-slot="klima">${klimaKart()}</div>
    <div data-slot="charge">${chargeCard(M)}</div>
    <div data-sekme></div>
    <div class="view" data-govde></div>`;
  aracGelis(el, !el.classList.contains('no-anim')); camRakam(el, M);
  const govde = el.querySelector('[data-govde]'), sekme = el.querySelector('[data-sekme]');
  const hz = el.querySelector('[data-slot="hizli"]');
  hz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-hizli]')?.dataset;
    if (b?.hizli === 'yol') openYolculuk(M);
    else if (b?.hizli === 'priz') app.go('cihazlar');
    else if (b && 'kur' in b) openYerler(() => { hz.innerHTML = hizli(M); });
  });
  el.querySelector('[data-slot="klima"]').addEventListener('click', () => app.go('togg-klima'));
  yolHavasi(...yerKoord('Antalya'), yarinGun(), ...yerKoord('İstanbul'));      // plan açılmadan hava hazır olsun (3 saatte bir sorar)
  sekme.addEventListener('click', (e) => {
    const b = e.target.closest('[data-bolum]');
    if (!b || b.dataset.bolum === bolum) return;
    bolum = b.dataset.bolum;
    disposeAll(); ciz();
  });

  // Yalnız açık bölümü çizer; sahne yerinde kalır
  function ciz() {
    const eski = sekme.querySelector('.sh-bolum');
    if (!eski) sekme.innerHTML = bolumler(bolum, { sarj: !!M.dcEksik?.length });
    else {
      eski.style.setProperty('--n', [...eski.children].findIndex((x) => x.dataset.bolum === bolum));
      [...eski.children].forEach((x) => x.setAttribute('aria-selected', x.dataset.bolum === bolum));
    }
    govde.innerHTML = BOLUM_HTML[bolum]();

    govde.querySelectorAll('.sess-item').forEach((b) => b.addEventListener('click', () => {
      const s = M.sessions.find((x) => x.sid === b.dataset.sid && x.dev === b.dataset.dev);
      if (s) openSession(M, s, app);
    }));
    govde.querySelectorAll('.sess-item.dis').forEach((b) => b.addEventListener('click', () => {
      const d = (M.disSarj || []).find((x) => x.id === b.dataset.dis);
      if (d) openDis(M, d, app);
    }));
    govde.querySelector('#yil-sec')?.addEventListener('change', (e) => { yilSec = Number(e.target.value); showAll = false; app.refresh(); });
    govde.querySelector('#more')?.addEventListener('click', () => { showAll = !showAll; app.refresh(); });
    govde.querySelector('#tk-duzen')?.addEventListener('click', () => openTakvim(M, app));
    govde.querySelector('#dc-ekle')?.addEventListener('click', () => openDcEkle(M, app));
    govde.querySelectorAll('.dc-eksik').forEach((b) => b.addEventListener('click', () => openDcEkle(M, app, M.dcEksik.find((d) => String(d.ts) === b.dataset.dc))));
    govde.querySelector('#yl-more')?.addEventListener('click', () => { yolHepsi = !yolHepsi; app.refresh(); });
    takvimEtkilesim(govde, M, app);
    govde.querySelector('#kn-hedef')?.addEventListener('click', () => openKumbara(M, app));

    const c = colors();
    const ax = axisStyle(c);
    const cats = AY_K.slice(0, M.mi + 1);
    mount(govde.querySelector('#cm'), {
      grid: { left: 38, right: 6, top: 14, bottom: 24 },
      tooltip: { trigger: 'axis', axisPointer: cubukVurgu(c),
        formatter: (p) => `<b>${AYLAR[p[0].dataIndex]}</b><br><b>${tl(p[0].value, 0)}</b> · ${num(M.evMonths[p[0].dataIndex], 1)} kWh${M.durum.aylikSktt[p[0].dataIndex] ? '<br><span style="color:' + c.bad + '">Son kaynak fiyatı</span>' : ''}` },
      xAxis: { type: 'category', data: cats, ...ax },
      yAxis: { type: 'value', ...ax, axisLine: { show: false }, splitNumber: 4 },
      series: [{ type: 'bar', data: M.evTlByMonth.slice(0, M.mi + 1).map((v) => +v.toFixed(0)), barMaxWidth: 24,
        itemStyle: { color: c.ev, borderRadius: [4, 4, 0, 0] } }],
    });
  }
  ciz();
}

export function updateTogg(el, M) {
  const slot = el.querySelector('[data-slot="charge"]');
  if (slot) slot.innerHTML = chargeCard(M);
  const hz = el.querySelector('[data-slot="hizli"]'), yeni = hizli(M);
  if (hz && hz.dataset.son !== yeni) { hz.dataset.son = yeni; hz.innerHTML = yeni; }     // saat ilerleyince İşe/Eve git değişir
  const kl = el.querySelector('[data-slot="klima"]'), kk = klimaKart();
  if (kl && kl.dataset.son !== kk) { kl.dataset.son = kk; kl.innerHTML = kk; }
  sahneGuncelle(el, M);
}
