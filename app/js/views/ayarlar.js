// Ayarlar: tarife, geçmiş faturalar, uyarılar, araç, kontrol anahtarı, görünüm, dışa aktarım
import { openYerler } from '../gidis.js';
import { AYLAR, AY_K, SURUM, closeSheet, downloadFile, esc, icon, num, openSheet, toast } from '../ui.js';
import { yasalLimit } from '../tariff.js';
import { cikisYap, girisYap, oturum } from '../auth.js';
import { bildirimAc, bildirimDurumu } from '../push.js';

let yearSel = null;
// Tuş takımında yalnız nokta var: nokta her zaman ondalık ("3.238" = 3,238). Eski virgüllü değer de okunur.
const n = (v) => {
  const s = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!s) return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : null;
};
const f = (v) => (v == null ? '' : String(v));

// Pi durumu: son sinyalin yaşına göre yeşil / sarı / kırmızı
const piDurum = (st) => {
  if (!st?.ts) return '<div class="pi-dur kotu"><i></i>Sinyal yok</div>';
  const sn = Math.max(0, Date.now() / 1000 - st.ts);
  const once = sn < 90 ? 'az önce' : sn < 3600 ? `${Math.round(sn / 60)} dk önce` : `${Math.round(sn / 3600)} saat önce`;
  const [cls, yazi] = sn < 90 ? ['iyi', 'Çalışıyor'] : sn < 600 ? ['orta', 'Gecikiyor'] : ['kotu', 'Kapalı ya da bağlantı yok'];
  return `<div class="pi-dur ${cls}"><i></i>${yazi} · son sinyal ${once}</div>`;
};

// Her kartı kapalı bir satıra çevirir (ikon, başlık, özet); dokununca açılır. Açık bölümler yeniden çizimde korunur
const acikBolum = new Set();
function bolumle(el, bilgi) {
  el.querySelectorAll(':scope > .card').forEach((k) => {
    const h = k.querySelector('h2');
    if (!h) return;
    const ad = h.textContent.trim(), key = ad.includes('faturaları') ? 'faturalari' : ad, [ic, oz] = bilgi[key] || ['settings', ''];
    const govde = document.createElement('div');
    govde.className = 'ay-g';
    govde.append(...k.childNodes);
    const b = document.createElement('button');
    b.className = 'ay-b';
    b.innerHTML = `${icon(ic)}<div><b>${ad.replace(' (kWh)', '')}</b><span>${esc(oz)}</span></div>${icon('chevron')}`;
    const yaz = () => { k.classList.toggle('acik', acikBolum.has(key)); b.setAttribute('aria-expanded', acikBolum.has(key)); };
    b.onclick = () => { if (!acikBolum.delete(key)) acikBolum.add(key); yaz(); };
    k.classList.add('ay');
    k.append(b, govde);
    yaz();
  });
}

const temaNot = () => {
  const { dogus, batis } = window.evTema.gunes(Date.now());
  const s = (x) => new Date(x).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  return `Gündüz ${s(dogus)}–${s(batis)}`;
};

export function renderAyarlar(el, M, app) {
  const yr = yearSel ?? M.y;
  const T = M.S.tariff?.[yr] || {};
  const bills = M.S.bills?.[yr] || {};
  const car = M.car;
  const esik = (M.S.alerts?.esikler || [70, 85, 95]).join(', ');
  const st = app.store;
  el.innerHTML = `
    <div class="card fatura-kart">
      <button class="btn primary" id="fFoto">${icon('camera')}Faturayı fotoğraftan ekle</button>
      <input type="file" id="fDosya" accept="image/*" hidden>
      <p class="chart-note" style="margin:8px 2px 0">Fatura ekran görüntüsünü seç: tüketim, son okuma tarihi, birim fiyatlar ve günlük kademe kendiliğinden yazılır. Görüntü telefonda okunur, hiçbir yere gönderilmez.</p>
    </div>

    <div class="card">
      <div class="card-head"><h2>Tarife</h2>
        <div class="seg" id="ys">${[M.y, M.y + 1].map((y) => `<button data-y="${y}" class="${y === yr ? 'on' : ''}">${y}</button>`).join('')}</div></div>
      <p class="hint">Faturandaki <b>vergiler dahil</b> birim fiyatları gir. Varsayılanlar yaklaşık değerdir.</p>
      <div class="field"><div><label for="lim">Yıllık limit (kWh)</label><small>2026: 4.000 · 1 Ocak 2027'den itibaren 3.000 (EPDK).</small></div><input class="input num" id="lim" inputmode="numeric" value="${T.limit_kwh ?? yasalLimit(yr)}" placeholder="${M.t.limit_kwh}"></div>
      <div class="field"><div><label for="nt">Normal fiyat (₺/kWh)</label></div><input class="input num" id="nt" inputmode="decimal" value="${f(T.normal_tl)}" placeholder="${f(3.24)}"></div>
      <div class="field"><div><label for="st">Son kaynak fiyatı (₺/kWh)</label><small>Limit aşılınca uygulanan fiyat.</small></div><input class="input num" id="st" inputmode="decimal" value="${f(T.sktt_tl)}" placeholder="${f(6.49)}"></div>
      <div class="field"><div><label for="ky">Günlük kademe (kWh/gün)</label><small>Faturada ucuz kademe = bu × dönemin gün sayısı (8 × 32 gün = 256 kWh). Yoksa boş bırak.</small></div><input class="input num" id="ky" inputmode="numeric" value="${T.kademe_kwh_gun || (T.kademe_kwh_ay ? Math.round(T.kademe_kwh_ay / 30) : '')}" placeholder="yok"></div>
      <div class="field"><div><label for="k2">Kademe üstü fiyat</label></div><input class="input num" id="k2" inputmode="decimal" value="${f(T.kademe2_tl || '')}" placeholder="–"></div>
      <div class="field"><div><label>Üç zamanlı (₺/kWh)</label><small>Karşılaştırma için: gece · gündüz · puant</small></div>
        <div style="display:flex;gap:6px"><input class="input num" id="ug" inputmode="decimal" value="${f(T.uc_gece || '')}" placeholder="${f(3.261)}" style="width:62px" aria-label="Gece">
        <input class="input num" id="ud" inputmode="decimal" value="${f(T.uc_gunduz || '')}" placeholder="${f(4.92)}" style="width:62px" aria-label="Gündüz">
        <input class="input num" id="up" inputmode="decimal" value="${f(T.uc_puant || '')}" placeholder="${f(6.996)}" style="width:62px" aria-label="Puant"></div></div>
      ${yr === M.y ? `<div class="field"><div><label for="py">${M.y - 1} toplam tüketimi (kWh)</label><small>Bu yılın limitini aştıysa bütün yıl son kaynak fiyatı uygulanır. ${M.prevTotal > 0 ? `Boş bırakırsan uygulama kendi verisinden hesaplar: <b>${num(M.prevTotal)} kWh</b>.` : 'e-Devlet / fatura.'}</small></div><input class="input num" id="py" inputmode="numeric" value="${f(T.onceki_yil_kwh)}" placeholder="${M.prevTotal > 0 ? 'otomatik' : 'kWh'}"></div>` : ''}
      ${yr === M.y ? `<div class="field"><div><label for="bs">Abonelik başlangıcı</label><small>Bu yıl taşındıysan ilk okuma tarihi (yıllık hız bundan hesaplanır).</small></div><input class="input" type="date" id="bs" value="${esc(T.baslangic || '')}"></div>
      <div class="field"><div><label for="so">Son fatura okuması</label><small>Ev şalteri bağlanana kadar ölçüm bu tarihte biter, sonrası tahmin edilir.</small></div><input class="input" type="date" id="so" value="${esc(T.son_okuma || '')}"></div>` : ''}
      <button class="btn primary" id="saveT" style="margin-top:12px">${icon('check')}Tarifeyi kaydet</button>
    </div>

    <div class="card">
      <h2>${yr} faturaları (kWh)</h2>
      <p class="hint">Şalter takılmadan önceki aylar için faturadaki tüketimi gir. Her ay için fatura ile ölçümden büyük olan kullanılır. Faturayı tüketimin yapıldığı aya yaz: ör. Ekim başında gelen (2 Eyl – 2 Eki) fatura → <b>Eyl</b>. <b>Son fatura okuması</b> tarihi kendiliğinden bir ay ilerler.</p>
      <div class="bills">${AY_K.map((a, i) => { const k = String(i + 1).padStart(2, '0'); return `<label>${a}<input class="input num" data-m="${k}" inputmode="decimal" value="${bills[k] ?? ''}" placeholder="–"></label>`; }).join('')}</div>
      <button class="btn ghost" id="saveB" style="margin-top:12px">${icon('check')}Faturaları kaydet</button>
    </div>

    <div class="card">
      <h2>Araç</h2>
      <div class="field"><div><label for="bk">Batarya (kWh)</label><small>T10X Uzun Menzil LFP 89,6 kWh</small></div><input class="input num" id="bk" inputmode="decimal" value="${f(car.battery_kwh)}"></div>
      <div class="field"><div><label for="ef">Şarj verimi (%)</label><small>${car.learnedEff
        ? `Ölçülen: <b>%${num(car.learnedEff * 100)}</b> (${car.learnedN} şarjdan, bu kullanılıyor). Bitiş yüzdesi girdikçe güncellenir.`
        : 'Duvardan çekilenin bataryaya giden payı (Mode-2 AC ≈ %88–92). Şarjlara başlangıç ve bitiş yüzdesi girersen gerçek değer öğrenilir.'}</small></div><input class="input num" id="ef" inputmode="numeric" value="${Math.round(car.efficiency * 100)}"></div>
      <div class="field"><div><label for="hy">Şarj hedefi (%)</label><small>Araçta ayarlı şarj sınırı; kalan süre buna göre hesaplanır.</small></div><input class="input num" id="hy" inputmode="numeric" value="${Math.round(Number(car.hedef_yuzde) || 100)}"></div>
      <div class="field"><div><label for="tk">Araç tüketimi (kWh/100 km)</label><small>Trumore ortalaması. Şarjlara yüzde ve km girdikçe uygulama son sürüşlerden kendisi hesaplar; bu değer yalnız veri yokken kullanılır.</small></div><input class="input num" id="tk" inputmode="decimal" value="${f(car.tuketim_kwh_100 ?? 19)}"></div>
      <div class="field"><div><label for="pt">DC şarj · indirimli (₺/kWh)</label><small>Trugo'dan her gün kendiliğinden güncellenir; dışarıdaki şarjlar bu fiyatla yazılır.</small></div><input class="input num" id="pt" inputmode="decimal" value="${f(car.public_tl)}"></div>
      <div class="field"><div><label for="pt2">DC şarj · indirimsiz (₺/kWh)</label></div><input class="input num" id="pt2" inputmode="decimal" value="${f(car.public_tl_tam ?? 14.9)}"></div>
      <div class="field"><div><label for="lp">LPG fiyatı (₺/L)</label><small>Her sabah Petrol Ofisi'nden (İstanbul Avrupa) otomatik güncellenir.</small></div><input class="input num" id="lp" inputmode="decimal" value="${f(car.lpg_tl ?? 50.7)}"></div>
      <div class="field"><div><label for="lpt">LPG'li araç tüketimi (L/100 km)</label><small>Kendi LPG'li aracınız: 41 L ile 410 km (şehir ve uzun yol ortalaması).</small></div><input class="input num" id="lpt" inputmode="decimal" value="${f(car.lpg_l100 ?? 10)}"></div>
      ${M.history ? `<div class="field"><div><label>Aktarılan geçmiş</label><small>${esc(M.history.source || '')} · ${esc(M.history.from || '')} – ${esc(M.history.until || '')}. Togg toplamlarına eklenir.</small></div><b class="num">${num(M.histTotal, 1)} kWh</b></div>` : ''}
      <button class="btn ghost" id="saveC" style="margin-top:12px">${icon('check')}Kaydet</button>
    </div>

    <div class="card">
      <h2>Bildirimler</h2>
      <p class="hint">Pi; limit eşiklerinde, şarj başlayıp bitince, cihazlar işini bitirince ve uzun süre yüksek akımda bildirimi doğrudan bu uygulamaya gönderir.</p>
      <div class="bd-kutu" id="bd-kutu">
        <div class="field"><div><label>Bu telefon</label><small id="bd-durum">Kontrol ediliyor…</small></div>
          <button class="btn primary sm" id="bd-ac" style="width:auto;display:none">${icon('bell')}İzin ver</button>
          <button class="btn ghost sm" id="bd-test" style="width:auto;display:none">Test gönder</button></div>
        ${Object.keys(M.S.push || {}).length ? `<p class="chart-note" style="margin:0 0 6px">Kayıtlı cihaz: ${Object.values(M.S.push).map((x) => esc(x.ad || 'Cihaz')).join(', ')}</p>` : ''}
      </div>
      ${M.plugs.length ? `<div class="notif-list">${M.plugs.map((d) => `
        <div class="field"><div><label>${esc(d.name)}</label><small>${d.type === 'ev_sarj'
          ? 'Şarj bitince; araç dolduysa "Araç Doldu".'
          : `İşini bitirip beklemeye geçince.${d.bitti_dk_oto ? ' Bekleme erken bildirimden sonra otomatik ayarlandı.' : ''}`}</small></div>
          <div style="display:flex;align-items:center;gap:8px">${d.type === 'priz' ? `<select class="input" data-wt="${esc(d.id)}" aria-label="${esc(d.name)} bekleme süresi" style="width:76px">${[1, 2, 3, 5, 10, 15].map((v) => `<option value="${v}" ${Number(d.bitti_dk || 3) === v ? 'selected' : ''}>${v} dk</option>`).join('')}</select>` : ''}
          <button class="switch ${d.bitti_bildirim !== false ? 'on' : ''}" data-nt="${esc(d.id)}" aria-label="${esc(d.name)} bildirimi"></button></div></div>`).join('')}
        <p class="chart-note" style="margin:2px 0 8px">Süre: cihaz bu kadar beklemede kalınca "bitti" sayılır. Erken bildirim olursa (cihaz işe devam ederse) süre kendiliğinden uzatılır.</p></div>` : ''}
      <div class="field"><div><label for="es">Limit eşikleri (%)</label></div><input class="input" id="es" value="${esc(esik)}" style="width:130px;text-align:right"></div>
      <button class="btn ghost" id="saveA" style="margin-top:12px">${icon('check')}Kaydet</button>
    </div>

    <div class="card">
      <h2>Uzaktan kontrol</h2>
      <p class="hint">Priz açma/kapama ve sarıcı komutları bu anahtarla imzalanır. Pi'deki <b>config.json → control_secret</b> ile aynı olmalı. Yalnız bu telefonda saklanır.</p>
      <div class="field"><div><label for="key">Kontrol anahtarı</label><small>${st.key ? 'Kayıtlı' : 'Girilmemiş'}</small></div><input class="input" id="key" type="password" autocomplete="off" placeholder="${st.key ? '••••••••' : 'anahtar'}" style="width:150px"></div>
      <button class="btn ghost" id="saveK" style="margin-top:12px">${icon('key')}Anahtarı kaydet</button>
    </div>

    <div class="card">
      <h2>Hesap</h2>
      ${oturum.user
        ? `<div class="field"><div><label>Google hesabı</label><small>${esc(oturum.user.email || '')}</small></div><button class="btn ghost sm" id="gCikis" style="width:auto">Çıkış yap</button></div>
           <p class="chart-note" style="margin:2px 0 0">Kimlik: <span style="user-select:text;-webkit-user-select:text">${esc(oturum.user.uid)}</span></p>`
        : `<p class="hint">Veritabanını yalnız senin hesabına kilitlemek için bir kez Google ile giriş yap.</p>
           <button class="btn primary" id="gGiris2">${icon('key')}Google ile giriş yap</button>`}
    </div>

    <div class="card pi-card">
      <div class="pi-head">
        <div class="pi-ic">${icon('pc')}</div>
        <div><h2>Raspberry Pi</h2>${piDurum(M.raw.status)}</div>
      </div>
      <p class="hint">Pi 3'te açma/kapama düğmesi yok. Fişini çekmeden önce <b>Güvenli kapat</b>: kayıtlar diske yazılır, SD kart korunur. Işığı sönünce fişi çekebilirsin; fişi geri takınca kendiliğinden açılır.</p>
      <div class="btn-row">
        <button class="btn pi-btn re" data-pi="yeniden">${icon('refresh')}<span>Yeniden başlat</span></button>
        <button class="btn pi-btn off" data-pi="kapat">${icon('power')}<span>Güvenli kapat</span></button>
      </div>
    </div>

    <div class="card">
      <h2>Uygulama</h2>
      <div class="field"><div><label>Tema</label>${window.evTema.mod() === 'auto' ? `<small>${temaNot()}</small>` : ''}</div><div class="seg" id="th">${[['auto', 'Otomatik'], ['light', 'Açık'], ['dark', 'Koyu']].map(([k, t]) => `<button data-t="${k}" class="${window.evTema.mod() === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      <div class="field"><div><label>Ev ve iş adresi</label><small>Togg sekmesindeki “İşe git / Eve git” için; yalnız bu telefonda saklanır.</small></div><button class="btn ghost" id="yerler" style="width:auto">Düzenle</button></div>
      <div class="field"><div><label>Demo veri</label><small>Gerçek veri yerine örnek veriyle göster.</small></div><button class="switch ${st.forcedDemo ? 'on' : ''}" id="demo"></button></div>
      <div class="field"><div><label>Sürüm</label><small>Güncelleme gelince burada yeni numara görünür.</small></div><b class="num">${SURUM}</b></div>
      <div class="field"><div><label>Araç görseli</label><small>Camlar ve ayna: “Togg T10X IAA 2025 DSC 2141”, Alexander-93, <a href="https://commons.wikimedia.org/wiki/File:Togg_T10X_IAA_2025_DSC_2141.jpg" target="_blank" rel="noopener">Wikimedia Commons</a>. Kaput: “Togg T10X IAA 2025 DSC 2259”, Alexander-93, <a href="https://commons.wikimedia.org/wiki/File:Togg_T10X_IAA_2025_DSC_2259.jpg" target="_blank" rel="noopener">Wikimedia Commons</a>. İkisi de CC BY-SA 4.0; kesildi, biçimi ve renkleri düzenlendi; araç görseli aynı lisansla paylaşılır.</small></div></div>
      <div class="field"><div><label>Üstten görünüş ve giriş animasyonu (3B model)</label><small><a href="https://sketchfab.com/3d-models/togg-t10x-airport-follow-me-vehicle-3d-model-0b74d094ddc843648f14b5bfe1062c01" target="_blank" rel="noopener" style="color:inherit">mikaillbayramm18 · Sketchfab</a> · <a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noopener" style="color:inherit">CC BY-NC 4.0</a> · renklendirildi</small></div><span></span></div>
      <div class="field"><div><label>Pano'daki araç fotoğrafı</label><small><a href="https://commons.wikimedia.org/wiki/File:Togg_Models.jpg" target="_blank" rel="noopener" style="color:inherit">Metuboy · Wikimedia Commons</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener" style="color:inherit">CC BY-SA 4.0</a> · renklendirildi, ev fotoğrafına yerleştirildi</small></div><span></span></div>
      <div class="field"><div><label>Şarj fişi fotoğrafı</label><small><a href="https://commons.wikimedia.org/wiki/File:Ladekabel_mit_Typ2-Stecker_von_MENNEKES.jpg" target="_blank" rel="noopener" style="color:inherit">MennekesUntKomm · Wikimedia Commons</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener" style="color:inherit">CC BY-SA 4.0</a> · kesildi, araca yerleştirildi</small></div><span></span></div>
      <div class="field"><div><label>Veri kaynağı</label><small>${st.mode === 'live' ? 'Canlı · ' : st.mode === 'demo' ? 'Örnek veri · ' : ''}${M.raw.status?.ts ? 'Pi son yazım ' + new Date(M.raw.status.ts * 1000).toLocaleString('tr-TR') : ''}</small></div><span></span></div>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn ghost" id="csvD">${icon('download')}Günlük CSV</button>
        <button class="btn ghost" id="csvS">${icon('download')}Şarj CSV</button>
      </div>
    </div>
    <p class="chart-note" style="text-align:center">Ev Enerji · Togg T10X ve ev tüketimi</p>`;

  bolumle(el, {
    Tarife: ['coin', `${yr} · limit ${num(T.limit_kwh ?? yasalLimit(yr))} kWh, normal ${num(T.normal_tl ?? M.t.normal_tl, 2)} ₺`],
    faturalari: ['calc', `${Object.values(bills).filter((v) => Number(v) > 0).length} ay girildi`],
    'Araç': ['car', `${num(car.battery_kwh, 1)} kWh batarya, DC ${num(Number(car.public_tl) || 12, 2)} ₺, LPG ${num(Number(car.lpg_tl) || 50.7, 2)} ₺`],
    Bildirimler: ['bell', `Limit uyarısı %${esik.replaceAll(', ', ', %')}`],
    'Uzaktan kontrol': ['key', st.key ? 'Kontrol anahtarı kayıtlı' : 'Kontrol anahtarı girilmemiş'],
    Hesap: ['lock', oturum.user ? 'Google ile giriş yapıldı' : 'Giriş yapılmadı'],
    'Raspberry Pi': ['pc', M.raw.status?.ts && Date.now() / 1000 - M.raw.status.ts < 600 ? 'Çalışıyor' : 'Sinyal yok'],
    Uygulama: ['settings', `Sürüm ${SURUM.slice(1)}, tema, veri dışa aktarma`],
  });
  const $ = (s) => el.querySelector(s);
  const save = async (path, val, msg = 'Kaydedildi') => { try { await st.put(path, val); toast(msg); } catch { toast('Kaydedilemedi (bağlantı?)'); } };

  $('#yerler').onclick = () => openYerler();
  $('#fFoto').onclick = () => $('#fDosya').click();
  $('#fDosya').onchange = (e) => { const d = e.target.files?.[0]; e.target.value = ''; if (d) faturaEkle(d, M, st, app); };
  $('#ys').onclick = (e) => { const b = e.target.closest('[data-y]'); if (b) { yearSel = +b.dataset.y; app.refresh(); } };
  $('#saveT').onclick = () => {
    const v = { limit_kwh: n($('#lim').value), normal_tl: n($('#nt').value), sktt_tl: n($('#st').value), kademe_kwh_gun: n($('#ky').value), kademe_kwh_ay: null, kademe2_tl: n($('#k2').value),
      uc_gece: n($('#ug').value), uc_gunduz: n($('#ud').value), uc_puant: n($('#up').value) };
    if ($('#py')) v.onceki_yil_kwh = n($('#py').value);
    if ($('#bs')?.value) v.baslangic = $('#bs').value;
    if ($('#so')?.value) v.son_okuma = $('#so').value;
    Object.keys(v).forEach((k) => v[k] == null && delete v[k]);
    save(`settings/tariff/${yr}`, v, 'Tarife kaydedildi');
  };
  $('#saveB').onclick = () => {
    const b = {};
    el.querySelectorAll('[data-m]').forEach((i) => { const x = n(i.value); if (x != null) b[i.dataset.m] = x; });
    save(`settings/bills/${yr}`, Object.keys(b).length ? b : null, 'Faturalar kaydedildi');
    // Son okuma tarihini kendiliğinden ilerlet: m. ayın faturası (m+1). ayın okuma gününde biter.
    // Okuma günü önceki son okumadan alınır (her ay aynı gün okunur); daha ileriye hiç geri almaz.
    const son = Math.max(0, ...Object.keys(b).map(Number));
    if (son) {
      const cur = T.son_okuma || '';
      const gun = cur ? Number(cur.slice(8, 10)) : 2;
      const d = new Date(yr, son, gun);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (iso > cur) {
        st.put(`settings/tariff/${yr}/son_okuma`, iso)
          .then(() => toast(`Son okuma ${d.toLocaleDateString('tr-TR')} olarak güncellendi`))
          .catch(() => {});
      }
    }
  };
  $('#saveC').onclick = () => save('settings/car', {
    ...(M.S.car || {}),   // batarya kimyası gibi formda olmayan alanlar korunur
    battery_kwh: n($('#bk').value) || 89.6, efficiency: Math.min(1, (n($('#ef').value) || 90) / 100), public_tl: n($('#pt').value) || 12, public_tl_tam: n($('#pt2').value) || 14.9,
    lpg_tl: n($('#lp').value) || 50.7, lpg_l100: n($('#lpt').value) || 10,
    hedef_yuzde: Math.min(100, Math.max(10, n($('#hy').value) || 100)),
    tuketim_kwh_100: Math.min(60, Math.max(8, n($('#tk').value) || 19)),
  });
  $('#saveA').onclick = () => {
    const arr = $('#es').value.split(/[,\s]+/).map(Number).filter((x) => x > 0 && x < 100).sort((a, b) => a - b);
    save('settings/alerts', { esikler: arr.length ? arr : [70, 85, 95] });
  };
  // Cihaz bildirimleri: dokununca hemen kaydedilir (Pi en geç 1 dk içinde görür)
  el.querySelectorAll('[data-nt]').forEach((b) => b.addEventListener('click', async () => {
    const on = !b.classList.contains('on');
    b.classList.toggle('on', on);
    try { await st.patch('devices', { [`${b.dataset.nt}/bitti_bildirim`]: on }); toast(on ? 'Bildirim açık' : 'Bildirim kapalı'); }
    catch { b.classList.toggle('on', !on); toast('Kaydedilemedi'); }
  }));
  el.querySelectorAll('[data-wt]').forEach((sel) => sel.addEventListener('change', async () => {
    try { await st.patch('devices', { [`${sel.dataset.wt}/bitti_dk`]: Number(sel.value), [`${sel.dataset.wt}/bitti_dk_oto`]: null }); toast(`Bekleme ${sel.value} dk`); }
    catch { toast('Kaydedilemedi'); }
  }));
  // Pi komutları: yanlışlıkla basılmasın diye iki dokunuş (ilki onay ister)
  el.querySelectorAll('[data-pi]').forEach((b) => {
    const ilk = b.innerHTML;
    let onay = 0;
    b.addEventListener('click', async () => {
      if (Date.now() - onay > 4000) {
        onay = Date.now();
        b.classList.add('onay');
        b.innerHTML = `${icon(b.dataset.pi === 'kapat' ? 'power' : 'refresh')}<span>Tekrar dokun</span>`;
        setTimeout(() => { if (b.isConnected && Date.now() - onay >= 4000) { b.innerHTML = ilk; b.classList.remove('onay'); } }, 4100);
        return;
      }
      onay = 0; b.disabled = true; b.innerHTML = ilk; b.classList.remove('onay');
      try {
        const r = await st.command('pi', b.dataset.pi);
        toast(r.msg || (r.ok ? 'Gönderildi' : 'Başarısız'), 4500);
        if (r.needKey) $('#key')?.focus();
      } catch { toast('Komut gönderilemedi'); }
      b.disabled = false;
    });
  });
  // Uygulama içi bildirim: bu telefonun durumu, izin ve test
  const bdGoster = async () => {
    const d = await bildirimDurumu(), yaz = $('#bd-durum'), ac = $('#bd-ac'), test = $('#bd-test');
    if (!yaz) return;
    yaz.textContent = { acik: 'Bildirimler açık', kapali: 'Bildirimler kapalı', reddedildi: 'Engellendi: telefon ayarlarından izin ver', yok: 'Bu tarayıcı desteklemiyor' }[d];
    ac.style.display = d === 'kapali' ? '' : 'none'; test.style.display = d === 'acik' ? '' : 'none';
  };
  bdGoster();
  $('#bd-ac') && ($('#bd-ac').onclick = async () => {
    try { await bildirimAc(st); toast('Bildirimler açıldı'); } catch (e) { toast(e.message, 4000); }
    bdGoster();
  });
  $('#bd-test') && ($('#bd-test').onclick = async () => {
    $('#bd-test').disabled = true;
    try { const r = await st.command('bildirim', 'test'); toast(r.msg || (r.ok ? 'Gönderildi' : 'Başarısız'), 4500); if (r.needKey) $('#key')?.focus(); }
    catch { toast('Komut gönderilemedi'); }
    $('#bd-test').disabled = false;
  });
  $('#gGiris2') && ($('#gGiris2').onclick = async () => { try { await girisYap(); } catch (e) { toast(`Giriş yapılamadı: ${e.code || e.message}`, 4000); } });
  $('#gCikis') && ($('#gCikis').onclick = async () => { await cikisYap(); });
  $('#saveK').onclick = () => { const k = $('#key').value.trim(); if (!k) return toast('Anahtar boş'); st.setKey(k); toast('Anahtar bu telefona kaydedildi'); app.refresh(); };
  $('#th').onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) app.setTheme(b.dataset.t); };
  $('#demo').onclick = () => st.setForcedDemo(!st.forcedDemo);
  $('#csvD').onclick = () => {
    const rows = [['tarih', 'ev_kwh', 'togg_kwh']];
    const keys = new Set(Object.keys(M.home ? M.days(M.home.id) : {}));
    M.evs.forEach((d) => Object.keys(M.days(d.id)).forEach((k) => keys.add(k)));
    Object.keys(M.history?.days || {}).forEach((k) => keys.add(k));
    [...keys].sort().forEach((k) => rows.push([k, num(M.home ? M.days(M.home.id)[k] || 0 : 0, 3), num(M.evDay(k), 3)]));
    downloadFile(`ev-enerji-gunluk-${M.today}.csv`, rows.map((r) => r.join(';')).join('\n'));
  };
  $('#csvS').onclick = () => {
    const rows = [['baslangic', 'bitis', 'kwh', 'tl', 'tepe_w', 'km']];
    M.sessions.forEach((s) => rows.push([new Date(s.start * 1000).toLocaleString('tr-TR'), s.end ? new Date(s.end * 1000).toLocaleString('tr-TR') : '', num(s.kwh, 3), num(s.tl ?? s.kwh * M.priceNow, 2), s.peak_w ?? '', s.odo ?? '']));
    downloadFile(`togg-sarj-${M.today}.csv`, rows.map((r) => r.join(';')).join('\n'));
  };
}

// Fatura fotoğrafı: telefonda oku → değerleri ve kontrol tutarını göster → tek dokunuşla kaydet
async function faturaEkle(dosya, M, st, app) {
  openSheet(`<h3>Fatura okunuyor</h3>
    <div class="sh-sub" id="fDur">Yazı tanıma hazırlanıyor…</div>
    <div class="f-bar"><i id="fBar"></i></div>`, () => {});
  const dur = (y, p) => {
    const a = document.getElementById('fDur'), b = document.getElementById('fBar');
    if (a) a.textContent = y;
    if (b && p != null) b.style.width = `${Math.round(p * 100)}%`;
  };
  let r, h;
  try {
    const { faturaOku, faturaHesap } = await import('../fatura.js');
    r = await faturaOku(dosya, dur);
    h = faturaHesap(r);
  } catch (e) {
    closeSheet(true);
    return toast(e?.message || 'Fatura okunamadı', 4000);
  }
  if (!h) {
    closeSheet(true);
    return openSheet(`<h3>Fatura okunamadı</h3>
      <div class="sh-sub">Okuma tarihleri, tüketim ya da birim fiyat bulunamadı. Fatura detayının (Fatura Detayı · Okuma Günü · Fatura Tutarı) göründüğü, kırpılmamış bir ekran görüntüsü dene.</div>
      <div class="btn-row" style="margin-top:14px"><button class="btn ghost" id="fK">Kapat</button></div>`,
      (sh) => { sh.querySelector('#fK').onclick = () => closeSheet(); });
  }
  const T = M.S.tariff?.[h.yil] || {};
  const tarih = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  const satir = (ad, yeni, eski) => `<div class="f-sat"><span>${ad}</span><b>${yeni}</b>${eski != null && eski !== '' ? `<small>şu an ${eski}</small>` : ''}</div>`;
  const fy = (v) => num(v, 3);
  closeSheet(true);
  openSheet(`
    <h3>${AYLAR[h.ayIdx]} ${h.yil} faturası</h3>
    <div class="sh-sub">${tarih(r.ilk)} – ${tarih(h.son)} · ${h.gun} gün</div>
    <div class="f-liste">
      ${satir(`${AYLAR[h.ayIdx]} tüketimi`, `${num(h.kwh, 3)} kWh`, M.S.bills?.[h.yil]?.[h.ay] != null ? `${num(M.S.bills[h.yil][h.ay], 3)} kWh` : null)}
      ${satir('Son okuma', tarih(h.son), T.son_okuma ? tarih(T.son_okuma) : null)}
      ${satir('Normal fiyat', `${fy(h.normal)} ₺`, T.normal_tl ? `${fy(T.normal_tl)} ₺` : null)}
      ${h.kademe2 ? satir('Kademe üstü', `${fy(h.kademe2)} ₺`, T.kademe2_tl ? `${fy(T.kademe2_tl)} ₺` : null) : ''}
      ${h.kademeGun ? satir('Günlük kademe', `${h.kademeGun} kWh/gün`, T.kademe_kwh_gun ? `${T.kademe_kwh_gun} kWh/gün` : null) : ''}
    </div>
    <div class="f-kontrol ${h.tutarli ? 'iyi' : 'kotu'}">${icon(h.tutarli ? 'check' : 'alert')}<span>${h.tutarli
      ? `Kontrol: bu değerlerle hesap <b>${num(h.hesap, 2)} ₺</b>, faturada <b>${num(h.tutar, 2)} ₺</b>. Tutuyor.`
      : `Kontrol tutmadı${h.tutar ? ` (hesap ${num(h.hesap, 2)} ₺, fatura ${num(h.tutar, 2)} ₺)` : ''}. Değerleri karşılaştır; yanlışsa kaydetme.`}</span></div>
    <p class="chart-note" style="margin:8px 2px 0">Fiyatlar vergiler dahil (faturadaki BTV ve KDV oranıyla).</p>
    <div class="btn-row" style="margin-top:12px">
      <button class="btn ghost" id="fIptal">Vazgeç</button>
      <button class="btn primary" id="fKaydet">${icon('check')}Kaydet</button>
    </div>`, (sh) => {
    sh.querySelector('#fIptal').onclick = () => closeSheet();
    sh.querySelector('#fKaydet').onclick = async (e) => {
      e.currentTarget.disabled = true;
      const t = { normal_tl: h.normal };
      if (h.kademe2) t.kademe2_tl = h.kademe2;
      if (h.kademeGun) { t.kademe_kwh_gun = h.kademeGun; t.kademe_kwh_ay = null; }
      if (!T.son_okuma || h.son > T.son_okuma) t.son_okuma = h.son;
      try {
        await st.patch(`settings/tariff/${h.yil}`, t);
        await st.patch(`settings/bills/${h.yil}`, { [h.ay]: +h.kwh.toFixed(3) });
        closeSheet(); toast(`${AYLAR[h.ayIdx]} faturası kaydedildi`); setTimeout(() => app.refresh(), 350);
      } catch { e.currentTarget.disabled = false; toast('Kaydedilemedi (bağlantı?)'); }
    };
  });
}
