// Fatura fotoğrafından okuma: yazı tanıma telefonda çalışır (Tesseract.js, Türkçe); görüntü hiçbir yere gönderilmez.
// Okunan değerler: okuma tarihleri, tüketim, iki kademenin kWh + vergisiz birim fiyatı, fatura tutarı.
// Vergi çarpanı fatura tutarından çıkarılır → tarifeye vergiler dahil fiyat yazılır.

const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let yukleniyor = null;
const tessYukle = () => yukleniyor ||= new Promise((ok, hata) => {
  if (window.Tesseract) return ok(window.Tesseract);
  const s = document.createElement('script');
  s.src = TESS; s.async = true;
  s.onload = () => ok(window.Tesseract);
  s.onerror = () => { yukleniyor = null; hata(new Error('Yazı tanıma indirilemedi (bağlantı?)')); };
  document.head.appendChild(s);
});

// Görüntüyü büyüt + griye çevir: küçük yazılı ekran görüntülerinde tanımayı belirgin iyileştirir
async function hazirla(dosya) {
  const bmp = await createImageBitmap(dosya);
  const k = Math.min(3, Math.max(1, 2400 / bmp.width));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d');
  g.filter = 'grayscale(1) contrast(1.25)';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

export async function faturaOku(dosya, ilerleme = () => {}) {
  const T = await tessYukle();
  ilerleme('Yazı tanıma hazırlanıyor…', 0);
  const w = await T.createWorker('tur', 1, {
    logger: (m) => { if (m.status === 'recognizing text') ilerleme('Fatura okunuyor…', m.progress); },
  });
  try {
    const { data } = await w.recognize(await hazirla(dosya));
    return { ...faturaAyristir(data.text), metin: data.text };
  } finally { await w.terminate(); }
}

// Sayı: "4,320720" / "4.320720" / "1,520.99" / "1883.57" → Number
const sayi = (s) => {
  let t = String(s).replace(/[^\d.,]/g, '');
  if (/[.,]\d{3}[.,]\d{1,2}$/.test(t)) t = t.replace(/[.,](?=\d{3}[.,])/, '');   // binlik ayırıcı
  t = t.replace(',', '.');
  const x = Number(t);
  return Number.isFinite(x) ? x : null;
};
const sayilar = (satir) => (satir.match(/\d[\d.,]*\d|\d/g) || []).map(sayi).filter((x) => x != null);
const bul = (satirlar, re) => satirlar.find((s) => re.test(s.toLocaleLowerCase('tr-TR')));
const bulSon = (satirlar, re) => [...satirlar].reverse().find((s) => re.test(s.toLocaleLowerCase('tr-TR')));
const tarih = (s) => { const m = s.match(/(\d{2})[-./](\d{2})[-./](\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

export function faturaAyristir(metin) {
  const satirlar = metin.split(/\n/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const r = {};
  // Okuma günü: iki tarih (ilk, son) + gün sayısı
  const ok = bul(satirlar, /okuma\s*g/);
  if (ok) {
    const t = ok.match(/\d{2}[-./]\d{2}[-./]\d{4}/g) || [];
    if (t.length >= 2) { r.ilk = tarih(t[0]); r.son = tarih(t[1]); }
  }
  // Kademeler: "Enerji Bedeli-Düşük Kade 232.000 2.918962 677.20"
  const kademe = (re) => {
    let s = bul(satirlar, re); if (!s) return null;
    s = s.replace(/(\d) (\d{5,6})(?=\s|$)/g, '$1.$2');                 // "4 320720" → "4.320720" (nokta boşluk okunmuş)
    const tok = s.match(/\d[\d.,]*\d|\d/g) || [];
    if (tok.length < 2) return null;
    const kwh = sayi(tok[0]), bedel = sayi(tok[tok.length - 1]);
    let fiyat = sayi(tok.slice(1).find((t) => /[.,]\d{4,}$/.test(t)) ?? '');
    if (!(fiyat > 0.5 && fiyat < 20) && kwh > 0 && bedel > 0) fiyat = +(bedel / kwh).toFixed(6);   // yedek: bedel ÷ kWh
    return kwh > 0 && fiyat > 0.5 && fiyat < 20 ? { kwh, fiyat } : null;
  };
  r.dusuk = kademe(/d[üu][şs][üu]k\s*kad/);
  r.yuksek = kademe(/y[üu]ksek\s*kad/);
  // Tüketim: "Tek Zamanlı 4501.572 4966.781 465.209" → son sayı; yoksa kademelerin toplamı
  const tz = bul(satirlar, /tek\s*zaman/);
  const tzx = tz ? sayilar(tz) : [];
  r.kwh = tzx.length >= 3 ? tzx[tzx.length - 1] : (r.dusuk?.kwh || 0) + (r.yuksek?.kwh || 0) || null;
  // Fatura tutarı: alttaki "Fatura Tutarı 1883.57" (üstteki yuvarlanmış ödeme kutusu değil)
  const ft = bulSon(satirlar, /fatura\s*tutar/);
  const ftx = ft ? sayilar(ft).filter((v) => v > 10) : [];
  r.tutar = ftx.length ? ftx[ftx.length - 1] : null;
  return r;
}

// Okunan değerlerden kaydedilecekler: ay, son okuma, vergili fiyatlar, günlük kademe ve tutar kontrolü
export function faturaHesap(r) {
  if (!r.son || !r.ilk || !(r.kwh > 0) || !r.dusuk) return null;
  const ilk = new Date(`${r.ilk}T12:00:00`), son = new Date(`${r.son}T12:00:00`);
  const gun = Math.round((son - ilk) / 864e5);
  const orta = new Date((ilk.getTime() + son.getTime()) / 2);      // dönemin ortası → tüketimin yapıldığı ay
  const vergisiz = r.dusuk.kwh * r.dusuk.fiyat + (r.yuksek ? r.yuksek.kwh * r.yuksek.fiyat : 0);
  const carpan = r.tutar > 0 && vergisiz > 0 ? r.tutar / vergisiz : 1.118;   // BTV + %10 KDV ≈ 1,118
  const carpanOk = carpan > 1.05 && carpan < 1.3;
  const k = carpanOk ? carpan : 1.118;
  const normal = +(r.dusuk.fiyat * k).toFixed(4);
  const kademe2 = r.yuksek ? +(r.yuksek.fiyat * k).toFixed(4) : null;
  const kademeGun = gun > 0 && r.yuksek ? r.dusuk.kwh / gun : null;
  const hesap = r.dusuk.kwh * normal + (r.yuksek ? r.yuksek.kwh * kademe2 : 0);
  return {
    yil: orta.getFullYear(), ay: String(orta.getMonth() + 1).padStart(2, '0'), ayIdx: orta.getMonth(), gun,
    kwh: r.kwh, son: r.son, normal, kademe2,
    kademeGun: kademeGun && Math.abs(kademeGun - Math.round(kademeGun)) < 0.05 ? Math.round(kademeGun) : null,
    tutar: r.tutar, hesap, carpanOk,
    tutarli: r.tutar > 0 && Math.abs(hesap - r.tutar) <= Math.max(3, r.tutar * 0.005)
      && Math.abs(r.kwh - (r.dusuk.kwh + (r.yuksek?.kwh || 0))) < 1,
  };
}
