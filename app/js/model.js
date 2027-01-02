// Ham veriden ekranların kullandığı özetleri çıkarır.
import { UC_ZAMAN, ayMaliyeti, birimFiyat, kademeSiniri, dilim, gunlukButce, kalanGun, tarife, ucZamanKiyas, yilDurumu } from './tariff.js';
import { iso } from './ui.js';
import { ayKm, ogren, simdiDurum } from './ogrenme.js';

const z12 = () => Array(12).fill(0);
const sum = (a) => a.reduce((x, y) => x + y, 0);

// Basılan aç/kapa düğmesinin beklenen durumu: Pi yeni durumu bildirene kadar
// (en çok 20 sn) ekranda bu gösterilir, böylece düğme anında tepki verir.
export const pendingSwitch = new Map();
function withPending(id, live) {
  const p = pendingSwitch.get(id);
  if (!p) return live;
  if (Date.now() > p.until || (live && live.on === p.on && (live.ts || 0) * 1000 >= p.since - 1000)) {
    pendingSwitch.delete(id);
    return live;
  }
  return { ...(live || {}), on: p.on };
}

export function monthsOf(raw, id, y) {
  const m = raw.months?.[id] || {};
  return Array.from({ length: 12 }, (_, i) => Number(m[`${y}-${String(i + 1).padStart(2, '0')}`] || 0));
}

// opts.now: geçmiş bir yılın özeti için o yılın son anı (Togg yıl seçimi); verilmezse şimdi
const ARAC_ESKI = 48 * 3600;   // araç bundan uzun süredir veri göndermiyorsa güncel sayılmaz (sn)

export function build(raw, opts = {}) {
  const now = opts.now ? new Date(opts.now) : new Date();
  const y = now.getFullYear();
  const mi = now.getMonth();
  const today = iso(now);
  const S = raw.settings || {};

  const devices = Object.entries(raw.devices || {})
    .map(([id, m]) => ({ id, ...m, live: withPending(id, raw.live?.[id]) }))
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || String(a.name).localeCompare(b.name, 'tr'));
  const enabled = devices.filter((d) => d.enabled);
  const home = enabled.find((d) => d.type === 'ana_sayac');
  const evs = enabled.filter((d) => d.type === 'ev_sarj');
  const plugs = enabled.filter((d) => d.type === 'priz' || d.type === 'ev_sarj');
  const winderDev = enabled.find((d) => d.type === 'kablo_sarici');

  // Yıllık aylık tüketim: ana sayaç + elle girilen faturalar (büyük olan)
  const bills = S.bills?.[y] || {};
  // Son fatura okumasından ÖNCEKİ sayaç günleri o faturanın içinde (ör. şalter 2 Kas'ta başladı, fatura
  // 3 Kas'a kadar): iki kez sayılmasın diye ay toplamından düşülür.
  const sonOkuma = S.tariff?.[y]?.son_okuma || '';
  const meterMonths = (home ? monthsOf(raw, home.id, y) : z12()).map((v, i) => {
    if (!home || !sonOkuma) return v;
    const ym = `${y}-${String(i + 1).padStart(2, '0')}`;
    const ici = Object.entries(raw.days?.[home.id] || {}).filter(([k]) => k.startsWith(ym) && k < sonOkuma)
      .reduce((a, [, x]) => a + Number(x || 0), 0);
    return Math.max(0, v - ici);
  });
  const homeMonths = meterMonths.map((v, i) => Math.max(v, Number(bills[String(i + 1).padStart(2, '0')] || 0)));
  const evMonths = z12();
  evs.forEach((d) => monthsOf(raw, d.id, y).forEach((v, i) => { evMonths[i] += v; }));
  // Prizin Pi'ye bağlanmadan önceki geçmişi (GG Smart'tan aktarılan günlük kWh).
  // Pi ölçümü bu tarihten sonra başladığı için üst üste binmez: toplanır.
  const hist = S.ev_history?.days || {};
  const histMonth = (ym) => sum(Object.entries(hist).filter(([k]) => k.startsWith(ym)).map(([, v]) => Number(v) || 0));
  for (let i = 0; i < 12; i++) evMonths[i] += histMonth(`${y}-${String(i + 1).padStart(2, '0')}`);
  const histTotal = sum(Object.values(hist).map((v) => Number(v) || 0));
  // Eski uygulamadan yalnız günlük toplamlar geldi; şarj sayısı günlerden çıkarılır: şarj gece yarısını
  // aşınca ertesi güne sarkar, bu yüzden art arda günler tek şarjdır. Bir şarj bataryanın alabileceğinden
  // (~kapasite / verim) fazla çekemez; o kadarı aşılırsa birden çok şarj sayılır.
  const histSarjlar = (yil, tavan) => {
    const g = Object.keys(hist).filter((k) => k.startsWith(String(yil)) && Number(hist[k]) > 0.5).sort();
    let adet = 0, kos = 0, onceki = null;
    const bitir = () => { if (kos > 0) adet += Math.max(1, Math.ceil(kos / tavan - 0.02)); kos = 0; };
    for (const k of g) {
      if (onceki && (new Date(k) - new Date(onceki)) / 864e5 > 1.5) bitir();
      kos += Number(hist[k]); onceki = k;
    }
    bitir();
    return adet;
  };

  // Önceki yılın toplamı (yeni yılın tarifesini belirler): elle girilmediyse kendi verisinden
  // (her ay için ana sayaç ölçümü ile faturadan büyük olan).
  const prevBills = S.bills?.[y - 1] || {};
  const prevMeter = home ? monthsOf(raw, home.id, y - 1) : z12();
  const prevMonths = prevMeter.map((v, i) => Math.max(v, Number(prevBills[String(i + 1).padStart(2, '0')] || 0)));
  const prevTotal = sum(prevMonths);
  const TY0 = S.tariff?.[y] || {};
  const oncekiOto = TY0.onceki_yil_kwh == null && prevTotal > 0;
  const TY = oncekiOto ? { ...TY0, onceki_yil_kwh: Math.round(prevTotal) } : TY0;
  const t = tarife(y, TY);
  // gelecek yılın limiti bu yıldan devralınmaz: ayarda yoksa yasal limit (2027+: 3.000)
  const tNext = tarife(y + 1, { ...TY, limit_kwh: null, onceki_yil_kwh: null, ...S.tariff?.[y + 1] });

  // Son 30 gün (ana sayaç)
  const days = (id) => raw.days?.[id] || {};
  const lastN = (id, n) => {
    const out = [];
    for (let i = n - 1; i >= 0; i--) { const k = iso(new Date(now.getTime() - i * 864e5)); out.push([k, Number(days(id)[k] || 0)]); }
    return out;
  };
  const homeDays30 = home ? lastN(home.id, 30) : [];
  const covered = homeDays30.filter(([, v]) => v > 0).length;
  const son30 = covered >= 20 ? sum(homeDays30.map(([, v]) => v)) * (30 / covered) : 0;
  // Hız için son 30 TAM gün (dünden geriye): bugünün yarım günü ortalamayı aşağı çekmesin
  const tam30 = home ? lastN(home.id, 31).slice(0, 30) : [];
  const tamOrt = (() => { const c = tam30.filter(([, v]) => v > 0).length; return c >= 20 ? sum(tam30.map(([, v]) => v)) / c : 0; })();

  // Ölçüm kapsamı: abonelik başlangıcından (taşınma) son ölçülen güne kadar.
  // Sayaç yoksa son fatura okuma tarihine kadar; aradaki günler tahminle doldurulur.
  const DAY = 864e5;
  const d0 = (s) => { const d = new Date(s); d.setHours(0, 0, 0, 0); return d; };
  const today0 = d0(today);
  const start = TY.baslangic && d0(TY.baslangic) > new Date(y, 0, 1) ? d0(TY.baslangic) : new Date(y, 0, 1);
  const meterDays = home ? Object.keys(days(home.id)).filter((k) => k.startsWith(String(y)) && days(home.id)[k] > 0).sort() : [];
  // Boşluk: son fatura okumasından ana sayacın ölçmeye başladığı güne kadar (sayaç yoksa bugüne dek).
  // Bu günler tahminle doldurulur; faturası girilmiş aylar atlanır (iki kez sayılmasın).
  const tomorrow0 = new Date(today0.getTime() + DAY);
  const billEnd = TY.son_okuma && d0(TY.son_okuma) > start ? d0(TY.son_okuma) : start;
  const holeStart = billEnd;
  const holeEnd = meterDays.length ? d0(meterDays[0]) : tomorrow0;
  const covEnd = billEnd;   // geriye uyum: faturayla kapsanan son gün
  const measuredDays = Math.max(1, Math.round((billEnd - start) / DAY) + meterDays.length);
  const measured = sum(homeMonths);
  // Günlük hız: sayaçtan son 30 gün, yoksa son faturanın günlük ortalaması; dönem ortalamasıyla harmanlanır
  const avgAll = measured / measuredDays;
  const lastBillMi = [...homeMonths.keys()].filter((i) => Number(bills[String(i + 1).padStart(2, '0')] || 0) > 0).pop();
  const recent = tamOrt > 0 ? tamOrt : lastBillMi != null ? homeMonths[lastBillMi] / new Date(y, lastBillMi + 1, 0).getDate() : avgAll;
  // Yılın ilk 120 gününde kendi ortalaması henüz bir şey söylemez: önceki yılın son 4 ayı eklenir (collector/tariff.py ile aynı)
  const oncAy = prevMonths.map((v, i) => (i >= 8 && v > 0 ? [v, new Date(y - 1, i + 1, 0).getDate()] : null)).filter(Boolean);
  const yilGun = Math.round((today0 - new Date(y, 0, 1)) / DAY) + 1;
  const rate = yilGun < 120 && oncAy.length ? (measured + sum(oncAy.map((a) => a[0]))) / (measuredDays + sum(oncAy.map((a) => a[1])))
    : measured > 0 ? 0.6 * recent + 0.4 * avgAll : 0;
  // Ay ay tahmin: boşluk (geçmiş) ve yarından yıl sonuna (gelecek)
  const daysIn = (i, a, b) => {   // i. ayın [a, b) aralığına düşen gün sayısı
    const from = Math.max(new Date(y, i, 1).getTime(), a.getTime());
    const to = Math.min(new Date(y, i + 1, 1).getTime(), b.getTime());
    return Math.max(0, Math.round((to - from) / DAY));
  };
  const estMonths = homeMonths.map((_, i) => (bills[String(i + 1).padStart(2, '0')] ? 0 : rate * daysIn(i, holeStart, holeEnd)));
  const estTotal = sum(estMonths);
  const ytdEst = estTotal > 0.5;
  const ytd = measured + estTotal;
  const remain = kalanGun(now) - 1;
  // Bugünün henüz yaşanmamış kısmı: ölçülen yarım güne ortalamanın kalan saat payı eklenir (tahmin sabah düşüp akşam yükselmesin)
  const bugunKalan = rate * Math.max(0, (tomorrow0 - now) / DAY);
  const proj = ytd + rate * remain + bugunKalan;
  const butce = gunlukButce(t.limit_kwh, ytd, now);

  const yearEnd = new Date(y + 1, 0, 1);
  const projMonths = homeMonths.map((v, i) => v + estMonths[i] + rate * daysIn(i, tomorrow0, yearEnd) + (i === mi ? bugunKalan : 0));
  const durum = yilDurumu(t, homeMonths);
  // Bugüne kadar: ölçüm + fatura + tahmini boşluk (tablolarda ₺ için)
  const nowDurum = yilDurumu(t, homeMonths.map((v, i) => v + estMonths[i]));
  const projDurum = yilDurumu(t, projMonths);

  // Togg'un gerçek maliyeti = faturası Togg'la - Togg olmadan (kademe/SKTT farkı dahil)
  const evYtd = sum(evMonths);
  // ---- Togg'un ay içindeki gerçek birim maliyeti (₺/kWh): ay faturası − Togg'suz ay faturası, Togg kWh'ine bölünür.
  // Geçmiş aylar ölçülen; bu ay için Togg'un ay sonu tahmini (son 60 günün şarj hızı) kullanılır, ay başında
  // ucuz kademe henüz dolmadı diye Togg'u ucuz göstermesin.
  const toggGun60 = (() => {
    const g = Array.from({ length: 60 }, (_, i) => iso(new Date(now.getTime() - (i + 1) * DAY)));
    return sum(g.map((k) => evs.reduce((a, d) => a + Number(days(d.id)[k] || 0), 0) + Number(hist[k] || 0))) / 60;
  })();
  const toggAyBirim = (i) => {
    const gunSay = new Date(y, i + 1, 0).getDate();
    const tg = i < mi ? evMonths[i] : Math.max(evMonths[i], toggGun60 * gunSay);
    if (!(tg > 0.5)) return birimFiyat(t, projDurum, i + 1);
    const top = Math.max(projMonths[i], tg), sk = projDurum.aylikSktt[i];
    return (ayMaliyeti(t, top, sk, i + 1) - ayMaliyeti(t, top - tg, sk, i + 1)) / tg;
  };

  const evTlByMonth = evMonths.map((k, i) => (k ? k * toggAyBirim(i) : 0));
  const evTl = sum(evTlByMonth);
  const evAvgTl = evYtd > 0 ? evTl / evYtd : 0;
  const evShare = proj > 0 ? Math.min(1, sum(evMonths.map((k, i) => Math.min(k, projMonths[i]))) / sum(projMonths.slice(0, mi + 1))) : 0;
  // Togg yıl sonu: bugüne kadarki ev şarjı + kalan günler × son 60 günün günlük şarjı (pay oranı bu ayın
  // gelecek günlerini Togg'a vermiyordu → aralıkta 'yıl sonu' bugünkü toplama eşit çıkıyordu)
  const evProj = Math.min(proj, evYtd + toggGun60 * Math.max(0, remain));
  const noEvProj = proj - evProj;
  // Togg'un evi yüksek kademeye taşıdığı aylar
  const kademeAylari = homeMonths.map((h, i) => { const k = kademeSiniri(t, i + 1); return k > 0 && h > k && h - evMonths[i] <= k ? i : -1; }).filter((i) => i >= 0);

  // Tahmini aşım tarihi
  let exceedDate = null;
  if (ytd > t.limit_kwh) exceedDate = 'gecti';
  else if (proj > t.limit_kwh && rate > 0) exceedDate = new Date(now.getTime() + Math.ceil((t.limit_kwh - ytd) / rate) * DAY);

  let level = 'good', levelText = 'Güvende';
  if (ytd > t.limit_kwh) { level = 'bad'; levelText = 'Limit aşıldı'; }
  else if (proj > t.limit_kwh) { level = 'bad'; levelText = 'Aşım riski'; }
  else if (proj > t.limit_kwh * 0.9) { level = 'mid'; levelText = 'Sınıra yakın'; }

  // Gelecek yıl: bugünkü hızla tam yıl. Limit L ise (a) bu yılın tüketimi L'yi aşarsa 1 Ocak'tan,
  // (b) aşmazsa gelecek yıl içinde aşıldığı ayı izleyen 3. aydan itibaren son kaynak fiyatı.
  const nextMonths = Array.from({ length: 12 }, (_, i) => rate * new Date(y + 1, i + 1, 0).getDate());
  const nextYear = sum(nextMonths);
  const scenarios = [tNext.limit_kwh].map((L) => {
    const tl_ = { ...tNext, limit_kwh: L, onceki_yil_kwh: proj };
    const d = yilDurumu(tl_, nextMonths);
    const normal = yilDurumu({ ...tNext, limit_kwh: 1e12, onceki_yil_kwh: null }, nextMonths).toplamTl;
    const fromJan = proj > L;
    const fromMonth = !fromJan && d.skttBas && d.skttBas[0] === y + 1 ? d.skttBas[1] : null;
    const exceedNext = !fromJan && d.asimAyi ? d.asimAyi : null;
    return { L, sktt: fromJan || !!fromMonth, fromJan, fromMonth, exceedNext, followYear: !!exceedNext,
      cost: d.toplamTl, extra: d.toplamTl - normal, selected: L === tNext.limit_kwh };
  });

  // Oturumlar
  const sessions = [];
  for (const d of evs) {
    // settings/sarj_sil/{sid}: uygulamadan silinen şarj (Pi kaydı durur, listeden ve hesaplardan çıkar)
    for (const [sid, s] of Object.entries(raw.sessions?.[d.id] || {})) if (!S.sarj_sil?.[sid]) sessions.push({ dev: d.id, sid, ...s });
  }
  sessions.sort((a, b) => b.start - a.start);

  // Gerçek araç verisi: Pi, Trumore bulutundan okur → raw.arac {soc, odo, zaman (aracın gönderdiği an), okundu}
  const arac = raw.arac && Number.isFinite(raw.arac.soc) && raw.arac.odo ? raw.arac : null;
  const aracTaze = !!arac && arac.ok !== false && Date.now() / 1000 - arac.okundu < 3600 && arac.okundu - arac.zaman < ARAC_ESKI;

  // Şarj yüzdesi (SoC): araç verisi yoksa prizden ölçülen kWh ile tahmin.
  // Kullanıcı başlangıç (ve isterse bitiş) yüzdesini girer: settings/soc/{oturum} = {basla, bitis}
  const car = { battery_kwh: 89.6, efficiency: 0.9, public_tl: 12, hedef_yuzde: 100, ...(S.car || {}) };
  const cap = Number(car.battery_kwh) || 89.6;
  const socIn = S.soc || {};
  for (const s of sessions) {
    const v = socIn[s.sid] || {};
    s.socStart = Number.isFinite(v.basla) ? v.basla : null;
    s.socEnd = Number.isFinite(v.bitis) ? v.bitis : null;
  }
  // Gerçek şarj verimi: başlangıç ve bitişi girilmiş oturumlardan (duvar kWh → batarya kWh)
  // Enerjiye göre ağırlıklı: Σ bataryaya giren / Σ prizden çekilen (kısa şarjda %1'lik yuvarlama hatası büyük, ağırlığı az)
  const effOturum = sessions.filter((s) => s.socStart != null && s.socEnd != null && s.kwh > 1 && s.socEnd > s.socStart)
    .filter((s) => { const e = ((s.socEnd - s.socStart) / 100) * cap / s.kwh; return e > 0.7 && e <= 1; });
  const effBat = sum(effOturum.map((s) => ((s.socEnd - s.socStart) / 100) * cap)), effDuvar = sum(effOturum.map((s) => s.kwh));
  car.learnedEff = effDuvar > 5 ? effBat / effDuvar : null;
  car.learnedN = effOturum.length;
  car.eff = car.learnedEff ?? car.efficiency;
  // Araç tüketimi (kWh/100 km, BATARYADAN — araç ekranı / Trumore gibi): iki şarj arası sürüşler; önceki şarjın
  // bitiş %'si − sonrakinin başlangıç %'si ve aradaki km. Hava/mevsimle değiştiği için yalnız SON sürüşler
  // (en yeniden geriye ~120 km dolana kadar) kullanılır; tek kısa yolun %1'lik yuvarlama hatası toplamda erir.
  const sirali = [...sessions].sort((a, b) => a.start - b.start);
  // Ara okumalar: şarj beklemeden girilen araç yüzdesi + km (Trumore). Şarjsız bir nokta: hem önceki sürüşü
  // kapatır hem yenisini başlatır; yalnız öğrenmeye ve tahmine katılır (şarj listesine girmez)
  const okumalar = Object.entries(S.okuma || {}).map(([k, o]) => ({ sid: `okuma-${k}`, okuma: true, kesik: !!(o.dc || o.kamp), start: (o.ts || Number(k)) / 1000,
    end: (o.ts || Number(k)) / 1000, kwh: 0, odo: Number(o.odo) || null, socStart: Number(o.soc), socEnd: Number(o.soc) }))
    .filter((o) => Number.isFinite(o.socStart) && o.odo);
  const ogrSira = [...sirali, ...okumalar].sort((a, b) => a.start - b.start);
  // Dışarıda (DC) şarjlar: settings/dis_sarj/{ts} = {kwh, birim, iade_birim?, odo, yer}; ev limitine girmez
  const disSarj = Object.entries(S.dis_sarj || {}).map(([k, o]) => {
    const kwh = Number(o.kwh) || 0, birim = Number(o.birim) || 0, iade = Number(o.iade_birim) || null;
    return { id: k, start: (o.ts || Number(k)) / 1000, kwh, birim, iadeBirim: iade, odenen: kwh * birim, tl: kwh * (iade || birim),
      odo: Number(o.odo) || null, yer: o.yer || 'DC',
      oto: !!o.oto, socA: o.soc_a ?? null, socB: o.soc_b ?? null };
  }).filter((d) => d.kwh > 0).sort((a, b) => b.start - a.start);
  const surusler = [];
  for (let i = 1; i < sirali.length; i++) {
    const o = sirali[i - 1], n = sirali[i];
    const oSon = o.socEnd ?? (o.full ? Number(car.hedef_yuzde) || 100 : null);
    if (!o.odo || !n.odo || oSon == null || n.socStart == null) continue;
    const km = n.odo - o.odo, dus = oSon - n.socStart;
    if (km > 0 && km < 3000 && dus >= 0) surusler.push({ km, kwh: (dus / 100) * cap });
  }
  let sonKm = 0, sonKwh = 0;
  for (const d of surusler.reverse()) { if (sonKm >= 120) break; sonKm += d.km; sonKwh += d.kwh; }
  const per100Bat = sonKm >= 60 && sonKwh > 0 ? (sonKwh / sonKm) * 100 : null;   // ölçülen (son sürüşler)
  const per100Km = sonKm;
  // Öğrenen tüketim: sıcaklığa göre (ogrenme.js). Bugünün sıcaklığı için öğrenilen değer varsa o kullanılır.
  const hava = raw.hava || {};
  const yedekTuk = per100Bat ?? (arac?.ort > 5 ? arac.ort : Number(car.tuketim_kwh_100) || 19);   // ölçüm yoksa aracın kendi ortalaması
  const ogrOpt = { cap, eff: car.eff, hedef: Number(car.hedef_yuzde) || 100, hava, yedek: yedekTuk };
  const hb = hava[today];
  const bugunT = hb ? ((hb.sabah ?? hb.ort) + (hb.aksam ?? hb.ort)) / 2 : null;   // iş yolu saatlerinin ortalaması
  const ogrenme = ogren({ ...ogrOpt, sessions: ogrSira, bugunT });
  const aracTuketim = ogrenme.bugun ?? yedekTuk;                                  // yoksa son sürüşler / Ayarlar
  const per100 = per100Bat ? per100Bat / car.eff : null;                          // geriye uyum: prizden
  // Prizden çekilen kWh/100 km = araç tüketimi ÷ şarj verimi (maliyet hesabı için: şarj kaybı dahil)
  // Maliyet için tüketim: son 30 günün ortalama yol sıcaklığıyla (günlük havaya göre zıplamasın)
  const t30 = (() => {
    const v = [];
    for (let i = 1; i <= 30; i++) {
      const h = hava[iso(new Date(now.getTime() - i * DAY))];
      const T = h ? ((h.sabah ?? h.ort) + (h.aksam ?? h.ort)) / 2 : NaN;
      if (Number.isFinite(T)) v.push(T);
    }
    return v.length >= 5 ? v.reduce((a, b) => a + b, 0) / v.length : null;
  })();
  const maliyetTuk = ogrenme.model && t30 != null ? ogrenme.model.tahmin(t30) : aracTuketim;
  const per100Duvar = maliyetTuk / car.eff;
  const per100Tahmini = !per100Bat && !ogrenme.model;
  const menzilTuk = ogrenme.olcum?.c ?? aracTuketim;                              // menzil: son sürüşlerde ölçülen (ısıtma, bekleme dahil)
  const kmOf = (duvarKwh) => ((duvarKwh * car.eff) / menzilTuk) * 100;          // bataryaya giren enerjiyle menzil
  const menzilOf = (soc) => ((soc / 100) * cap / menzilTuk) * 100;

  // ---- Şarj kararı: gelecek yıl Togg evde mi (limit aşılır, her şey son kaynak), DC'de mi (limit içinde kalınır)?
  // Togg: son 60 günün şarjı; ev toplamı: son iki tam ayın (fatura/sayaç) günlük ortalaması (yarım aylar ortalamayı bozmasın)
  const karar = (() => {
    const g60 = Array.from({ length: 60 }, (_, i) => iso(new Date(now.getTime() - (i + 1) * DAY)));
    const toggGun = sum(g60.map((k) => evs.reduce((a, d) => a + Number(days(d.id)[k] || 0), 0) + Number(hist[k] || 0))) / 60;
    const tamAylar = [mi - 1, mi - 2].filter((i) => i >= 0 && homeMonths[i] > 0);
    const toplamGun = tamAylar.length ? sum(tamAylar.map((i) => homeMonths[i])) / sum(tamAylar.map((i) => new Date(y, i + 1, 0).getDate())) : rate;
    if (!(toplamGun > 0) || !(toggGun > 0.5)) return null;
    const evGun = Math.max(0, toplamGun - toggGun);
    const Y = y + 1, L = tNext.limit_kwh;
    const gunler = Array.from({ length: 12 }, (_, i) => new Date(Y, i + 1, 0).getDate());
    const yil = sum(gunler);
    const T = toggGun * yil, H = evGun * yil, top = T + H;
    const fiyat = { ...tNext, normal_tl: t.normal_tl, kademe2_tl: t.kademe2_tl, kademe_kwh_gun: t.kademe_kwh_gun, kademe_kwh_ay: t.kademe_kwh_ay, yil: Y };
    const sktt = t.sktt_tl;                                     // en güncel son kaynak fiyatı (Pi her ay günceller)
    const dc = Number(car.public_tl) || 12, dcTam = Number(car.public_tl_tam) || 14.9;
    const evNormal = sum(gunler.map((g, i) => ayMaliyeti(fiyat, evGun * g, false, i + 1)));
    const hak = Math.max(0, Math.min(T, L * 0.95 - H));        // limit içinde kalırken Togg'un evde şarj hakkı (%5 pay)
    const evHak = sum(gunler.map((g, i) => ayMaliyeti(fiyat, (evGun + hak / yil) * g, false, i + 1)));
    const evde = top * sktt;                                    // her yıl son kaynak (bir önceki yıl limiti aştığı için)
    const evdeLimitsiz = sum(gunler.map((g, i) => ayMaliyeti(fiyat, (evGun + toggGun) * g, false, i + 1)));   // kıyas: limit hiç aşılmasaydı
    const dcIle = (p) => evHak + (T - hak) * p;
    const dcInd = dcIle(dc), dcTamTl = dcIle(dcTam);
    // İlk yıl: limit yıl içinde aşılır, aşılan ayı izleyen 3. aydan son kaynak
    const ayKwh = gunler.map((g) => (evGun + toggGun) * g);
    const ilk = yilDurumu({ ...fiyat, sktt_tl: sktt, onceki_yil_kwh: proj }, ayKwh);
    return {
      yil: Y, L, T, H, top, sktt, dc, dcTamFiyat: dcTam, hak,
      evde, evdeLimitsiz, dcInd, dcTam: dcTamTl, evNormal, evHakTl: evHak - evNormal,
      evdeKarli: evde <= dcInd, fark: Math.abs(dcInd - evde),
      toggBirim: (evde - evNormal) / T,                         // limit cezası dahil Togg'un evdeki 1 kWh'si
      esikSktt: dcInd / top,                                    // son kaynak bunu geçerse DC daha ucuz
      asimAyi: ilk.asimAyi, skttBas: ilk.skttBas && ilk.skttBas[0] === Y ? ilk.skttBas[1] : null,
      ilkYilTl: ilk.toplamTl, hepsiSktt: proj > L,
    };
  })();
  const socAdd = (kwhWall) => (kwhWall * car.eff) / cap * 100;
  const hedef = Number(car.hedef_yuzde) || 100;
  for (const s of sessions) {
    // Veri girilmediyse ve araç doldu ise: bitiş = hedef, başlangıç = hedef − bu şarjda eklenen.
    // Önceki şarj nerede yapılmış olursa olsun doğru (yalnız bu oturumun kWh'sine bakar).
    // Verim öğrenmede kullanılmaz (kendi tahminiyle kendini doğrulamasın).
    if (s.full && s.socStart == null && s.socEnd == null && (s.kwh || 0) > 0.5) {
      s.socEnd = hedef;
      s.socStart = Math.max(0, Math.round(hedef - socAdd(s.kwh)));
      s.socAuto = true;
    }
    if (s.socStart != null) s.socEst = Math.min(100, s.socStart + socAdd(s.kwh || 0));
    // Pi gücün kademeli düştüğünü gördüyse araç hedefine ulaşmıştır: bitiş = hedef
    if (s.full && s.socStart != null && s.socEnd == null) s.socEst = Math.max(s.socStart, Number(car.hedef_yuzde) || 100);
    s.km = kmOf(s.kwh || 0);   // bu şarjla eklenen menzil
    s.kmTahmini = !per100;
  }

  // Üç zamanlı tarife karşılaştırması (son 30 gün saatlik ölçüm)
  const ucFiyat = { ...UC_ZAMAN, ...Object.fromEntries(Object.entries({ gunduz: TY.uc_gunduz, puant: TY.uc_puant, gece: TY.uc_gece }).filter(([, v]) => v > 0)) };
  const ucKaynak = home ? [home] : enabled.filter((d) => d.type === 'priz' || d.type === 'ev_sarj');
  const olculen = { gunduz: 0, puant: 0, gece: 0 }, toggSaat = { gunduz: 0, puant: 0, gece: 0 };
  const ucGunler = new Set();
  for (const d of ucKaynak) {
    for (const [dk, arr] of Object.entries(raw.hours?.[d.id] || {})) {
      if (!Array.isArray(arr) || dk > today) continue;
      ucGunler.add(dk);
      arr.forEach((v, h) => { const x = Number(v) || 0; olculen[dilim(h)] += x; if (d.type === 'ev_sarj') toggSaat[dilim(h)] += x; });
    }
  }
  const ucN = ucGunler.size;
  let ucz = null;
  if (ucN) {
    const gunler = [...ucGunler];
    const toplam = home ? olculen.gunduz + olculen.puant + olculen.gece : Math.max(rate * ucN, 0);
    const togg = sum(gunler.map((k) => evs.reduce((a, d) => a + Number(days(d.id)[k] || 0), 0) + Number(hist[k] || 0)));
    const toggOlc = toggSaat.gunduz + toggSaat.puant + toggSaat.gece;
    ucz = { ...ucZamanKiyas(t, ucFiyat, olculen, toplam, ucN, togg), n: ucN, fiyat: ucFiyat, varsayim: !home,
      toggGece: toggOlc > 0.5 ? toggSaat.gece / toggOlc : null, toggAy: togg * 30 / ucN };
  }

  // Priz Wi-Fi'dan kısa süre koparsa Pi oturumu sürdürür; kart da kaybolmasın (kopuk: güç bilinmiyor)
  const evKopuk = evs.some((d) => d.live && d.live.ok === false);
  const activeSession = evs.map((d) => d.live?.session && ((d.live?.w || 0) > 50 || d.live?.ok === false)
    ? { dev: d, ...d.live.session, kopuk: d.live?.ok === false } : null).find(Boolean) || null;
  if (activeSession) {
    const a = activeSession, v = socIn[a.id] || {};
    const w = a.dev.live?.w || 0;
    a.socStart = Number.isFinite(v.basla) ? v.basla : null;
    a.added = socAdd(a.kwh || 0);
    a.km = kmOf(a.kwh || 0);
    a.kmTahmini = !per100;
    // Araç bu şarj sırasında yeni veri gönderdiyse gerçek yüzde
    const aracNow = arac && arac.zaman > a.start && Date.now() / 1000 - arac.zaman < 1200 ? arac.soc : null;
    // Pi başlangıcı henüz yazmadıysa aracın son verisi: şarjdan önceyse park yüzdesi = başlangıç,
    // şarj sırasındaysa o andan bu yana eklenen düşülür. Kullanıcıya sorulmaz.
    if (a.socStart == null && arac && a.start - arac.okundu < 12 * 3600) {
      const ilk = arac.zaman <= a.start ? arac.soc
        : arac.soc - a.added * Math.min(1, (arac.zaman - a.start) / Math.max(60, Date.now() / 1000 - a.start));
      a.socStart = Math.max(0, ilk);
    }
    if (a.socStart != null) {
      // Yüzde araçtan gelir. Hesap yalnız araç verisi kesilirse: aracın bu şarjdaki son yüzdesine o andan beri eklenen konur
      a.socGercek = aracNow != null;
      if (a.socGercek) a.socNow = aracNow;
      else if (arac && arac.zaman > a.start) a.socNow = Math.min(100, arac.soc + socAdd((w / 1000) * (Date.now() / 1000 - arac.zaman) / 3600));
      else a.socNow = Math.min(100, a.socStart + a.added);
      a.added = Math.max(0, a.socNow - a.socStart);
      const kayit = sessions.find((s) => s.sid === a.id);
      if (kayit) { kayit.socEst = a.socNow; kayit.socGercek = a.socGercek; }
      // Kartta menzil ve eklenen km de araç ekranıyla aynı
      const kmPuan = a.socGercek && arac.menzil > 30 && arac.soc > 5 ? arac.menzil / arac.soc : null;
      a.menzil = kmPuan ? arac.menzil : menzilOf(a.socNow);
      a.menzilGercek = !!kmPuan;
      if (kmPuan) { a.km = a.added * kmPuan; a.kmTahmini = false; }
      a.target = Math.max(a.socNow, Number(car.hedef_yuzde) || 100);
      const remainWall = ((a.target - a.socNow) / 100) * cap / car.eff;   // duvardan çekilecek kWh
      a.etaMin = w > 300 ? (remainWall / (w / 1000)) * 60 : null;
      a.remainKwh = remainWall;
    }
  }
  // Araç şimdi: şarj sürüyorsa sabah çıkış tahmini, değilse son şarjdan bu yana düşülen yüzde
  // Araçtan gelen son veri (Trumore) en güncel nokta olarak eklenir: tahmin yalnız ondan sonrası için yapılır
  const aracT = arac ? (arac.okundu - arac.zaman < ARAC_ESKI ? arac.okundu : arac.zaman) : 0;
  const sonNokta = Math.max(0, ...ogrSira.map((s) => s.end || 0));
  const aracKullan = arac && aracT > sonNokta;
  const simdiSira = aracKullan ? [...ogrSira, { sid: 'arac', okuma: true, start: aracT, end: aracT, kwh: 0, odo: arac.odo, socStart: arac.soc, socEnd: arac.soc }] : ogrSira;
  const aracSimdi = simdiDurum(simdiSira, ogrenme, { ...ogrOpt, yedek: aracTuketim }, Date.now() / 1000, 20,
    activeSession && activeSession.socNow != null
      ? { soc: activeSession.socNow, w: activeSession.kopuk ? 0 : (activeSession.dev.live?.w || 0), hedef: Number(car.hedef_yuzde) || 100,
          odo: sirali.find((x) => x.sid === activeSession.id)?.odo || null }
      : null);
  if (aracSimdi && activeSession?.socNow != null && !activeSession.menzilGercek) activeSession.menzil = aracSimdi.menzil;
  if (aracSimdi) aracSimdi.ayKm = ayKm(ogrSira, aracSimdi.odo, ogrenme.kmM);
  // Yolculuklar (Pi, araçtan): yeniden eskiye; tl: o yolun evde şarjla bedeli uygulamada hesaplanır
  // var/cik/sur_tuk: Pi'nin okumalardan ayırdığı gerçek varış, yola çıkış ve yalnız yolda tüketim (araç uzun süre park hâlinde açık kaldıysa)
  const yolDuz = (v) => { const z = v.var ?? v.zaman, dk = v.cik ? (z - v.cik) / 60 : v.dk;
    return { ...v, zaman: z, dk, hiz: v.cik && dk > 0 ? v.km / (dk / 60) : v.hiz, tuk: v.sur_tuk ?? v.tuk, tukTop: v.tuk }; };
  const yollar = Object.values(raw.arac_yol || {}).filter((v) => v?.km > 0).map(yolDuz).sort((a, b) => b.zaman - a.zaman);
  // Dışarıda şarjı Pi kendisi kaydeder (arac.py). Yalnız ev prizi kadar yavaşsa emin olamaz (sor) ve burada sorulur
  const dcEksik = Object.values(S.okuma || {}).filter((o) => o.sor && !S.dis_yok?.[o.ts]
    && !disSarj.some((d) => Math.abs(d.start - o.ts / 1000) < 12 * 3600))
    .map((o) => ({ ts: o.ts, odo: o.odo, soc: o.soc, bas: o.dc_bas, kwh: o.dc_kwh ?? null }))
    .sort((a, b) => b.ts - a.ts);
  // Şarj az önce bittiyse Pi yeni okuyana kadar aracın şarj sırasındaki son verisi geçerlidir
  const sonSarj = sessions[0], aracYeni = !!arac && !!sonSarj && arac.zaman > sonSarj.start && Date.now() / 1000 - arac.zaman < 1200;
  if (aracSimdi && aracTaze && (aracKullan || aracSimdi.sarjda || aracYeni)) {
    aracSimdi.gercek = arac;
    if (!aracSimdi.sarjda) aracSimdi.soc = arac.soc;
    aracSimdi.odo = Math.round(arac.odo);
  }

  return {
    raw, now, y, mi, today, S, t, tNext, durum, projDurum, devices, enabled, home, evs, plugs, winderDev,
    homeMonths, projMonths, evMonths, evTlByMonth, ytd, ytdEst, rate, son30, proj, butce, evYtd, evShare, evProj, evTl, evAvgTl, noEvProj,
    exceedDate, level, levelText, scenarios, nextYear, kademeAylari, sessions, per100, per100Km, per100Bat, aracTuketim, cap, maliyetTuk, t30, aracTaze, yollar, dcEksik, disSarj, ogrenme, aracSimdi, hava, carEff: car.eff, per100Duvar, per100Tahmini, menzilOf, histSarj: histSarjlar(y, cap / car.eff), karar, activeSession, covEnd, start, holeStart, holeEnd, estTotal, estMonths, nowDurum,
    priceNow: birimFiyat(t, projDurum, mi + 1), toggAyBirim,
    sarjTl: (sx) => (sx.kwh || 0) * toggAyBirim(new Date(sx.start * 1000).getMonth()),
    monthTl: projDurum.aylikTl[mi], monthKwh: projMonths[mi], monthTlNow: nowDurum.aylikTl[mi], monthKwhNow: nowDurum.aylik[mi],   // ay başından bugüne ölçülen
    homeW: home?.live?.w ?? null,
    evW: evs.reduce((a, d) => a + (d.live?.w || 0), 0), evKopuk,
    todayHome: home ? Math.max(Number(days(home.id)[today] || 0), Number(home.live?.today || 0)) : 0,
    todayEv: evs.reduce((a, d) => a + Math.max(Number(days(d.id)[today] || 0), Number(d.live?.today || 0)), 0),
    ucz, lastN, days, histMonth, histTotal, history: S.ev_history || null,
    evDay: (k) => evs.reduce((a, d) => a + Number(days(d.id)[k] || 0), 0) + Number(hist[k] || 0),
    car, oncekiOto, prevTotal,
    winder: raw.winder?.state || null,
    discovered: Object.entries(raw.discovered || {}).filter(([id]) => !raw.devices?.[id]),
  };
}
