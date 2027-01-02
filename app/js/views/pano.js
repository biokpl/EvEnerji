// Pano: akşam sahnesi (ev + T10X + canlı elektrik), bugünün özeti, yıllık limit, son 30 gün, Togg'un kazancı, uyarılar
import { colors, mount, stackedBars } from '../charts.js';
import { kademeSiniri } from '../tariff.js';
import { evGuncelle, evTak, gunIsigi } from './canli.js';
import { AYLAR, ayDa, ayDan, dur, esc, icon, kwh, num, pct, tl, wattFine, motionOK } from '../ui.js';

// Güç değerini sayı + birim olarak ayırır (birim ayrı, küçük yazılır)
const wParts = (w, fine = false) => (w == null ? ['–', ''] : w >= 1000 ? [num(w / 1000, fine ? 4 : 2), 'kW'] : [num(w), 'W']);
const wHtml = (w, fine) => { const [n, u] = wParts(w, fine); return `${n}<small>${u}</small>`; };
// Kabloda akan ışın: şarj kartının çerçevesindekinin eşi yumuşağı, peş peşe (sn'de bir). İç içe kısalan soluk çizgiler üst üste binince iki uç da yumuşak söner; uç açık mavi, arkaya doğru turkuazdan maviye döner (--r).
const ISIN = [...Array.from({ length: 11 }, (_, i) => [32 - i * 2.6, i * 0.4, 'k', i * 10]), [6.5, 1.2, 'u'], [4.6, 1.9, 'u'], [2.8, 2.6, 'u']];
const isin = (id) => (motionOK() ? `<g class="isin" style="--id:${-(Date.now() % 1000)}ms">${ISIN.map(([l, g, c, r = 0]) =>
  `<use href="#${id}" class="${c}" style="--l:${l}px;--g:${g}px;--r:${r}%"/>`).join('')}</g>` : '');

function akis(M) {
  const priz = M.enabled.filter((d) => d.type === 'priz' && d.live?.ok !== false && d.live?.on !== false)
    .reduce((a, d) => a + (Number(d.live?.w) || 0), 0);
  const sarj = M.evW > 50, soc = M.activeSession?.socNow ?? M.aracSimdi?.soc;
  return { v: M.home?.live?.v, home: M.homeW, priz, sarj,
    togg: sarj ? wParts(M.evW).join(' ') : M.evKopuk ? 'Priz çevrimdışı' : M.aracSimdi ? `${num(M.aracSimdi.gercek?.menzil || M.aracSimdi.menzil)} km` : 'Boşta',
    soc: soc != null ? `%${num(soc)}` : 'T10X' };
}

// Sahne koordinatları: 1180 × 1430'luk görüntü (gece img/ev-sahne.webp, gündüz img/ev-gunduz.webp)
// Durağan görüntü yalnız canlı sahne (canli.js) hazırlanana dek ya da WebGL2 yoksa görünür
function sahne(M) {
  const f = akis(M), ad = gunIsigi() > 0.4 ? 'ev-gunduz' : 'ev-sahne';
  return `
  <section class="ps ${f.sarj ? 'sarj' : ''}" data-ps>
    <img src="img/${ad}.webp" alt="Ev ve kapının arkasında kırmızı Togg T10X" width="1180" height="1430">
    <img class="ps-kablo" src="img/${ad}-kablo.webp" alt="" style="left:14.831%;top:28.671%;width:17.712%">
    <svg viewBox="0 0 1180 1430" aria-hidden="true">
      <defs><path id="psK" pathLength="100" d="M202 436 C202 454 202 510 202 544 C202 578 203 611 204 642 C205 673 207 701 208 728 C209 755 210 780 212 804 C214 828 216 850 218 871 C220 892 222 910 225 927 C228 944 230 960 233 973 C236 986 240 998 243 1008 C246 1018 250 1026 254 1032 C258 1038 262 1042 267 1044 C272 1046 276 1045 281 1042 C286 1039 292 1035 297 1027 C302 1019 311 1001 314 996"/><mask id="psA" maskUnits="userSpaceOnUse" x="150" y="400" width="260" height="710"><image href="img/kapi-maske.webp" x="150" y="400" width="260" height="710"/></mask></defs>
      <g mask="url(#psA)">${isin('psK')}</g>
    </svg>
    <div class="ps-ust">
      <span class="ps-ad">Ev şu an</span>
      <div class="ps-kw num" data-live="homeW">${wHtml(M.home ? f.home : null)}</div>
      <span class="ps-alt num">prizlerde <b data-live="priz">${wParts(f.priz).join(' ')}</b></span>
      <span class="ps-alt num">şebeke <b data-live="volt">${f.v ? `${num(f.v)} V` : '–'}</b></span>
    </div>
    <button class="ps-et togg" data-go="togg"><span data-live="toggAd">${f.sarj ? 'Şarj oluyor' : 'Togg T10X'}</span><b class="num" data-live="toggSoc">${f.soc}</b><em class="num" data-live="togg">${f.togg}</em></button>
  </section>`;
}

// Ay sonu tahmininin ne kadarına ulaşıldı (fatura sütunundaki çubuk)
const ayOran = (M) => (M.monthTl > 0 ? Math.min(100, Math.max(0, (M.monthTlNow / M.monthTl) * 100)) : 0).toFixed(1);

// Sahnenin altındaki üç rakam: bugün · bu ay · Togg kaç iş günü gider
function ozet(M) {
  const A = M.aracSimdi;
  return `
  <div class="oz">
    <button data-go="ev"><span>Bugün</span><b class="num"><i data-live="todayHome">${num(M.home ? M.todayHome : M.rate, 1)}</i><small>kWh</small></b><em class="num" data-live="todayTl">${tl((M.home ? M.todayHome : M.rate) * M.priceNow, 0)}</em></button>
    <button data-go="ev"><span>${AYLAR[M.mi]} faturası</span><b class="num">${num(M.monthTl)}<small>₺</small></b><em>ay sonu tahmini</em><i class="oz-bar" aria-hidden="true"><i data-live-bar="ay" style="width:${ayOran(M)}%"></i></i><em>şimdiye kadar <i data-live="ayTl">${num(M.monthTlNow)}</i> ₺</em></button>
    <button data-go="togg"><span>Bu şarjla</span><b class="num">${A ? (A.altinda ? A.isGunu : '10+') : '–'}<small>iş günü</small></b><em>${A?.altinda ? `${A.altinNot} %${A.alt}` : A ? 'şarj gerekmiyor' : 'araç verisi yok'}</em></button>
  </div>`;
}

function limit(M) {
  const L = M.t.limit_kwh, w = (x) => Math.max(0, Math.min(100, (x / Math.max(L, M.proj)) * 100));
  const ev = w(Math.max(0, M.ytd - M.evYtd)), togg = w(M.ytd) - ev, kalan = Math.max(0, w(M.proj) - w(M.ytd));
  const durum = M.exceedDate === 'gecti' ? 'Yıllık limit aşıldı.'
    : M.exceedDate ? `Limit ${M.exceedDate.getDate()} ${AYLAR[M.exceedDate.getMonth()]} civarı aşılabilir.`
    : `Yıl sonunda yaklaşık ${num(M.proj)} kWh olur, ${num(Math.max(0, L - M.proj))} kWh pay kalır.`;
  const sb = M.projDurum.skttBas;
  return `
  <section class="card lim ${M.level}" data-go="ev">
    <div class="card-head"><h2>${M.y} limiti</h2><span class="dr ${M.level}"><i></i>${M.levelText}</span></div>
    <div class="lim-b num"><b>${num(M.ytd)}</b><span>/ ${num(L)} kWh</span><em>${pct((M.ytd / L) * 100)}</em></div>
    <div class="lim-c" role="img" aria-label="Limitin yüzde ${num((M.ytd / L) * 100)} kadarı kullanıldı">
      <i class="e" style="width:${ev}%"></i><i class="t" style="width:${togg}%"></i><i class="p" style="width:${kalan}%"></i></div>
    <div class="legend"><span><i style="background:var(--home)"></i>Ev ${num(Math.max(0, M.ytd - M.evYtd))}</span><span><i style="background:var(--ev)"></i>Togg ${num(M.evYtd)}</span><span><i class="p"></i>Yıl sonuna kadar</span></div>
    <p class="cumle">${durum}${sb && M.ytd <= L ? ` Aşılırsa son kaynak fiyatı ${AYLAR[sb[1] - 1]} ${sb[0]}'de başlar.` : ''}${M.t.onceki_yil_kwh > L ? ' Geçen yıl limiti aştığın için bu yıl son kaynak tarifesindesin.' : ''}</p>
    ${M.ytdEst ? `<p class="dipnot">≈ ${kwh(M.estTotal, 0)} tahmini dönem dahil; o dönemin faturası gelince düzelir.</p>` : ''}
  </section>`;
}

// Togg'un kazancı: km başı maliyet ve aynı yolu LPG'li araçla gitmeye göre fark
function kazanc(M) {
  const birim = M.toggAyBirim(M.mi);                       // Togg'un bu ayki 1 kWh maliyeti (Togg sekmesiyle aynı)
  if (!M.evYtd || !(birim > 0) || !(M.per100Duvar > 0)) return '';
  const c = M.car;
  const lpgTl = Number(c.lpg_tl) || 50.7, lpgL = Number(c.lpg_l100) || 10, dc = Number(c.public_tl) || 12;
  const ev = (M.per100Duvar * birim) / 100, dcKm = (M.per100Duvar * dc) / 100, lpg = (lpgL * lpgTl) / 100;
  const kmYil = (M.evYtd / M.per100Duvar) * 100;               // bu yıl evde şarjla gidilen ≈ km
  const kmTempo = ((M.karar?.T || M.evProj) / M.per100Duvar) * 100;   // yıllık tempoyla ≈ km
  const enBuyuk = Math.max(ev, dcKm, lpg);
  const satirKm = (ad, v, sinif) => `<div class="kz-s ${sinif}"><span>${ad}</span><div><i style="width:${Math.max(2, (v / enBuyuk) * 100).toFixed(1)}%"></i></div><b class="num">${num(v, 2)}</b></div>`;
  return `
  <section class="card kz">
    <div class="card-head"><h2>Togg'un kazancı</h2><span class="muted kucuk">LPG'li araca göre, ${M.y}</span></div>
    <div class="kz-b num"><b>${num(kmYil * lpg - M.evTl)}</b><span>₺ cebinde kaldı</span></div>
    <div class="kz-t">
      <div class="kz-bas"><span>Kilometre başına</span><span>₺/km</span></div>
      ${satirKm('Evde şarj', ev, 'ev')}${satirKm('Dışarıda DC', dcKm, 'dc')}${satirKm("LPG'li araç", lpg, 'lpg')}
    </div>
    <details class="ac"><summary>Nasıl hesaplandı?${icon('chevron')}</summary>
      <p>Bu yıl evde şarjla yaklaşık ${num(kmYil)} km gittin: elektriğe ${num(M.evTl)} ₺ ödedin, LPG ${num(kmYil * lpg)} ₺ tutardı. Bu tempoyla yılda yaklaşık ${num(kmTempo)} km ve ${num(kmTempo * (lpg - ev))} ₺ fark eder.</p>
      <p>Bu ay 1 kWh ${num(birim, 2)} ₺ · araç ${num(M.maliyetTuk, 1)} kWh/100 km${M.ogrenme.model && M.t30 != null ? ` (son 30 gün, ${num(M.t30, 0)} °C)` : ''} · şarj kaybı dahil · DC ${num(dc, dc % 1 ? 2 : 0)} ₺/kWh · LPG ${num(lpgTl, 2)} ₺/L${c.lpg_guncel?.tarih ? ` (${c.lpg_guncel.tarih.slice(8, 10)}.${c.lpg_guncel.tarih.slice(5, 7)})` : ''}, ${num(lpgL, lpgL % 1 ? 2 : 0)} L/100 km</p>
    </details>
  </section>`;
}

// Kartın kenarında dönen ışın: iç içe kısalan soluk çizgiler (kuyruk söner); uca doğru aynı rengin parlak tonuna yumuşak geçer
const KENAR = [...Array.from({ length: 16 }, (_, i) => [34 - i * 2, 0, '']), ...Array.from({ length: 10 }, (_, i) => [12 - i * 1.15, i * .08, 'u'])];
const kenar = () => (motionOK() ? `<svg class="sk-isin" aria-hidden="true" style="--id:-${(Date.now() % 3000) / 1000}s">${KENAR.map(([l, g, c]) =>
  `<rect pathLength="100" class="${c}" style="--l:${l}px;--g:${g}px"/>`).join('')}</svg>` : '');

const FLOW_MS = 2200;   // akan ışığın bir turu (CSS'teki süreyle aynı)

// Yüzde: cam pil, içinde dalgalanan sıvı. Kart sık yeniden çizildiği için her hareketin evresi saate bağlıdır
const dalga = (y, g) => `M-80 ${y}${`q20 ${-g} 40 0t40 0`.repeat(4)}V130H-80z`;
function camPil(s, full) {
  const evre = (sn, kay = 0) => `animation-delay:-${((Date.now() / 1000 + kay) % sn).toFixed(2)}s`;
  const n = num(s.socNow), y = 106 - 0.92 * Math.max(0, Math.min(100, s.socNow));
  const kab = full ? '' : [[42, 1.8, 0], [58, 1.2, 1.3], [71, 2.1, 2.2], [82, 1.4, 3.1]].map(([x, r, k]) =>
    `<circle cx="${x}" cy="104" r="${r}" style="${evre(4, k)}"/>`).join('');
  return `<div class="cpil" role="img" aria-label="Pil ${s.socGercek ? '' : 'yaklaşık '}yüzde ${n}" style="--yol:${(y - 98).toFixed(1)}px">
    <svg viewBox="0 0 120 120" aria-hidden="true" style="${evre(2.8)}"><defs><clipPath id="cpK"><rect x="29" y="14" width="62" height="92" rx="15"/></clipPath>
      <linearGradient id="cpS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="u"/><stop offset="1" class="a"/></linearGradient>
      <linearGradient id="cpP"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
      <rect class="uc" x="47" y="4" width="26" height="7" rx="3.5"/><rect class="gv" x="25" y="10" width="70" height="100" rx="19"/>
      <g clip-path="url(#cpK)"><g transform="translate(0 ${y.toFixed(1)})"><path class="d2" style="${evre(4.7)}" d="${dalga(-1, 7)}"/><path class="d1" style="${evre(3.2)}" fill="url(#cpS)" d="${dalga(1, 6)}"/></g>
      <g class="kb">${kab}</g><rect x="33" y="18" width="9" height="84" rx="4.5" fill="url(#cpP)" opacity=".5"/></g></svg>
    <b class="num${n.length > 2 || !s.socGercek ? ' uc3' : ''}${s.socNow < 64 ? ' az' : ''}"><small>${s.socGercek ? '' : '≈'}%</small>${n}</b></div>`;
}

export function chargeCard(M) {
  const s = M.activeSession;
  if (!s) return '';
  const min = (Date.now() / 1000 - s.start) / 60;
  const km = s.km >= 1 ? ` · <span class="nw">${s.kmTahmini ? '≈ ' : ''}+${num(s.km)} km</span>` : '';
  const known = s.socNow != null;
  // Yüzde biliniyorsa: tahmini şarj durumu ve hedefe kalan süre; hiç araç verisi yoksa yalnız bilgi
  const socLine = known
    ? `<div class="soc-line">${s.menzil ? `<span class="nw menz">${s.menzilGercek ? '' : '≈ '}${num(s.menzil)} km</span>` : ''}<span class="nw">${s.socNow >= s.target - 0.5 ? `Hedef %${num(s.target)} · Araç Doldu` : s.etaMin != null ? `Hedef %${num(s.target)} · ≈ ${dur(s.etaMin)} Kaldı` : `Hedef %${num(s.target)}`}</span></div>`
    : '<div class="soc-line"><span>Araç verisi bekleniyor</span></div>';
  // Akan ışık: kart 3 sn'de bir yeniden çizildiği için animasyonun evresi saate bağlanır, kesilmeden akar
  const full = known && s.socNow >= s.target - 0.5;
  const flow = full ? '' : ` class="flow" style="--fd:-${(Date.now() % FLOW_MS) / 1000}s;`;
  const bar = known
    ? `<div class="progress soc"><i class="base" style="width:${Math.min(100, s.socStart)}%"></i><i${flow || ' style="'}width:${Math.max(0, Math.min(100, s.socNow) - Math.min(100, s.socStart))}%"></i>
        <span class="tgt" style="left:${Math.min(100, s.target)}%"></span></div>`
    : `<div class="progress"><i${flow || ' style="'}width:${Math.min(100, s.added)}%"></i></div>`;
  return `
  <div class="card sarj-k no-anim${known ? ' pilli' : ''}">${kenar()}
    <div class="charge">
      <div class="car-wrap"><img class="car-img" src="img/t10x.webp" alt="Togg T10X" width="120" height="63"></div>
      <div>
        <div class="t"><span class="pulse" style="display:inline-block;margin-right:6px"></span>Şarj Ediliyor · ${esc(s.dev.name)}</div>
        <div class="v">${kwh(s.kwh, 2)} · <span class="tl-ev">${tl(M.sarjTl(s))}</span></div>
        <div class="s"><span class="nw">${s.kopuk ? '<span class="kv-kopuk sm">Bağlantı yok</span>' : wattFine(M.evW)}</span> · <span class="nw">${dur(min)}</span><br><span class="nw">Bu şarjda +${pct(s.added)}</span>${km}</div>
      </div>
      ${known ? camPil(s, full) : ''}
    </div>
    ${socLine}
    ${bar}
  </div>`;
}

// Uyarılar: tek satır başlık, dokununca açıklaması açılır
const satir = (ton, ic, baslik, metin) => `<details class="uy ${ton}"><summary><span class="uy-ic">${icon(ic)}</span><b>${baslik}</b>${icon('chevron')}</summary><p>${metin}</p></details>`;
function insights(M) {
  const L = M.t.limit_kwh;
  const out = [];
  if (M.level === 'bad' && M.ytd <= L) {
    out.push(satir('danger', 'alert', 'Yıl sonu tahmini limiti aşıyor',
      `Tahmin ${kwh(M.proj, 0)}, limit ${kwh(L, 0)}. Kalan ${num(Math.max(0, L - M.ytd))} kWh'yi yıl sonuna yaymak için günde en çok <b>${kwh(M.butce, 1)}</b> harcamalısın (şu anki hız ${kwh(M.rate, 1)}/gün).`));
  } else if (M.level === 'mid') {
    out.push(satir('warn', 'alert', 'Limite yakınsın', `Tahmin ${kwh(M.proj, 0)} (limitin ${pct((M.proj / L) * 100)}'i). Günlük bütçe ${kwh(M.butce, 1)}.`));
  }
  if (M.evYtd > 0 && M.proj > L && M.noEvProj <= L) {
    out.push(satir('info', 'car', 'Aşımın sebebi Togg şarjı',
      `Togg olmasa yıl sonu ≈ ${kwh(M.noEvProj, 0)} olurdu. Şarjın bir kısmını işyeri/halka açık istasyonlara kaydırmak limiti korur.`));
  }
  if (M.kademeAylari.length && M.evYtd > 0) {
    const i = M.kademeAylari.at(-1);
    const h = M.homeMonths[i], e = M.evMonths[i], k = kademeSiniri(M.t, i + 1);
    out.push(satir('warn', 'car', 'Togg evi pahalı kademeye taşıyor',
      `${ayDa(i)} Togg olmadan ev ≈ ${kwh(h - e, 0)} ile ucuz kademede (${num(k)} kWh'ye kadar ${num(M.t.normal_tl, 2)} ₺) kalırdı. Togg'la ${kwh(h, 0)} oldu; ${kwh(h - k, 0)} ${num(M.t.kademe2_tl, 2)} ₺'den faturalandı. Bu yüzden Togg'un kWh'si sana ortalama <b>${num(M.evAvgTl, 2)} ₺</b>'ye geliyor.`));
  }
  // Gelecek yıl: tam yıl tüketim bu hızla limiti aşıyor mu?
  const sel = M.scenarios[0];
  if (sel?.fromJan) {
    out.push(satir('danger', 'trend', `${M.y + 1} son kaynak tarifesiyle başlar`,
      `${M.y + 1} limiti ${num(sel.L)} kWh; bu yılki ≈ ${kwh(M.proj, 0)} tüketim yüzünden 1 Ocak'tan itibaren son kaynak fiyatı uygulanır.`));
  } else if (sel?.exceedNext) {
    out.push(satir('warn', 'trend', `${M.y + 1}'de limit aşılır`,
      `${M.y} güvende, ama bu hızla (günde ≈ ${kwh(M.rate, 1)}) ${M.y + 1}'de yıllık ≈ <b>${kwh(M.nextYear, 0)}</b> tüketirsin. ${num(sel.L)} kWh limiti <b>${ayDa(sel.exceedNext - 1)}</b> aşılır${sel.fromMonth ? `, son kaynak fiyatı <b>${ayDan(sel.fromMonth - 1)}</b> başlar` : ''} ve ${M.y + 2} yılının tamamı son kaynak tarifesinden faturalanır.`));
  }
  return out;
}

export function scenarios(M) {
  const max = Math.max(M.nextYear, M.proj, ...M.scenarios.map((s) => s.L)) * 1.05;
  const status = (s) => {
    if (s.fromJan) return { c: 'var(--bad)', t: 'Ocak\'tan son kaynak', sub: `+${num(s.extra)} ₺` };
    if (s.fromMonth) return { c: 'var(--bad)', t: `${ayDan(s.fromMonth - 1)} son kaynak`, sub: `yılda +${num(s.extra)} ₺` };
    if (s.exceedNext) return { c: 'var(--mid)', t: `${ayDa(s.exceedNext - 1)} aşılır`, sub: `${M.y + 2} son kaynak` };
    return { c: 'var(--good)', t: 'Normal', sub: 'tarife' };
  };
  const rows = M.scenarios.map((s) => {
    const st = status(s);
    return `
    <div class="scen-row">
      <div class="L">${num(s.L)}<small>kWh limit</small></div>
      <div class="bar"><i style="width:${(Math.min(M.nextYear, max) / max) * 100}%;background:${st.c}"></i>
        <i style="left:${(s.L / max) * 100}%;width:2px;background:var(--text);border-radius:0"></i></div>
      <div class="r" style="color:${st.c}">${st.t}<small>${st.sub}</small></div>
    </div>`;
  }).join('');
  return `
  <div class="card">
    <h2>${M.y + 1} limiti</h2>
    <p class="hint">Bu hızla ${M.y + 1}'de yaklaşık <b>${kwh(M.nextYear, 0)}</b> tüketirsin. Dikey çizgi limiti gösterir.</p>
    <div class="scen">${rows}</div>
    <p class="chart-note">Limit aşılırsa aşılan ayı izleyen 3. aydan itibaren son kaynak fiyatı (tahmini ${num(M.tNext.sktt_tl, 2)} ₺/kWh) uygulanır ve ertesi yıl tamamen son kaynaktan faturalanır. Mevsim etkisi hesaba katılmadı.</p>
  </div>`;
}

export function renderPano(el, M, app) {
  const uyari = insights(M);
  const g30 = M.home ? M.lastN(M.home.id, 30).map(([, v]) => v).filter((v) => v > 0) : [], t30 = g30.reduce((a, b) => a + b, 0);
  el.classList.add('pano');
  el.innerHTML = `
    ${sahne(M)}
    ${ozet(M)}
    <div data-slot="charge">${chargeCard(M)}</div>
    ${limit(M)}
    ${M.home ? `<section class="card">
      <div class="card-head"><h2>Son 30 gün</h2><div class="legend"><span><i style="background:var(--home)"></i>Ev</span><span><i style="background:var(--ev)"></i>Togg</span></div></div>
      <div class="lim-b num kck"><b>${num(t30)}</b><span>kWh</span><em>günde ${num(g30.length ? t30 / g30.length : 0, 1)}</em></div>
      <div class="chart kisa" id="c30"></div>
    </section>` : ''}
    ${kazanc(M)}
    ${uyari.length ? `<section class="card"><h2>Bilmen gerekenler</h2><div class="uylar">${uyari.join('')}</div></section>` : ''}`;

  evTak(el.querySelector('[data-ps]'), akis(M).sarj, M.raw?.status?.hava);
  el.querySelectorAll('[data-go]').forEach((k) => k.addEventListener('click', () => app.go(k.dataset.go)));

  if (M.home) {
    const c = colors();
    const homeD = M.lastN(M.home.id, 30);
    const evD = homeD.map(([k]) => M.evDay(k));
    const other = homeD.map(([, v], i) => Math.max(0, v - evD[i]));
    const cats = homeD.map(([k]) => `${+k.slice(8)}.${+k.slice(5, 7)}`);
    const opt = stackedBars(c, cats, evD.map((v) => +v.toFixed(2)), other.map((v) => +v.toFixed(2)), {
      tip: (p) => {
        const top = p.reduce((a, x) => a + x.value, 0);
        return `<b>${p[0].axisValue}</b><br>${p.map((x) => `${x.marker}${x.seriesName}: ${num(x.value, 1)} kWh · ${tl(x.value * M.priceNow)}`).join('<br>')}`
          + `<br>Toplam: <b>${num(top, 1)} kWh · ${tl(top * M.priceNow)}</b>`;
      },
    });
    opt.grid = { left: 26, right: 0, top: 10, bottom: 22 };
    mount(el.querySelector('#c30'), opt);
  }
}

// Canlı güncelleme: grafiklere dokunmadan yalnız sayılar
export function updatePano(el, M) {
  const set = (k, v) => { const n = el.querySelector(`[data-live="${k}"]`); if (n && n.innerHTML !== v) n.innerHTML = v; };
  const f = akis(M);
  set('homeW', wHtml(M.home ? f.home : null));
  set('priz', wParts(f.priz).join(' '));
  set('volt', f.v ? `${num(f.v)} V` : '–');
  set('toggAd', f.sarj ? 'Şarj oluyor' : 'Togg T10X');
  set('toggSoc', f.soc);
  set('togg', f.togg);
  if (M.home) { set('todayHome', num(M.todayHome, 1)); set('todayTl', tl(M.todayHome * M.priceNow, 0)); }
  set('ayTl', num(M.monthTlNow));
  const bar = el.querySelector('[data-live-bar="ay"]'); if (bar) bar.style.width = `${ayOran(M)}%`;
  el.querySelector('[data-ps]')?.classList.toggle('sarj', f.sarj); evGuncelle(f.sarj, M.raw?.status?.hava);
  const slot = el.querySelector('[data-slot="charge"]');
  if (slot) slot.innerHTML = chargeCard(M);
}
