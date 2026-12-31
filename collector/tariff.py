"""Tarife motoru: yıllık son kaynak (SKTT) limiti, aylık maliyet, yıl sonu tahmini.

Kurallar (EPDK, 2026):
- Mesken için yıllık limit 4.000 kWh; EPDK kararıyla 1 Ocak 2027'den itibaren 3.000 kWh.
- Takvim yılı içinde kümülatif tüketim limiti aşarsa, aşılan ayı izleyen
  ÜÇÜNCÜ ayın 1'inden itibaren son kaynak fiyatı uygulanır.
- Yeni yılın limiti önceki yılın tüketimine bakılarak uygulanır: önceki yıl
  tüketimi bu yılın limitini aşmışsa bütün yıl son kaynak fiyatıdır.
Uygulamadaki js/tariff.js aynı mantığın birebir kopyasıdır.
"""
from __future__ import annotations

import calendar
from dataclasses import dataclass, field
from datetime import date, timedelta

GECIS_GECIKME_AY = 3  # aşılan ayı izleyen 3. ayın 1'i


def yasal_limit(yil: int) -> float:
    """Ayarlarda girilmemişse yıla göre yasal yıllık limit."""
    return 3000.0 if yil >= 2027 else 4000.0


@dataclass
class Tarife:
    yil: int
    limit_kwh: float = 4000.0
    normal_tl: float = 3.24          # vergiler dahil TL/kWh
    sktt_tl: float = 6.49            # son kaynak, vergiler dahil TL/kWh
    kademe_kwh_ay: float = 0.0       # eski ayar: aylık sabit sınır (kademe_kwh_gun yoksa)
    kademe2_tl: float = 0.0          # kademe üstü fiyat
    kademe_kwh_gun: float = 0.0      # faturadaki gerçek kural: günlük 8 kWh × dönemdeki gün (0 = kullanılmaz)
    onceki_yil_kwh: float | None = None

    @classmethod
    def from_dict(cls, yil: int, d: dict | None) -> "Tarife":
        d = d or {}
        t = cls(yil=yil, limit_kwh=yasal_limit(yil))
        for k in ("limit_kwh", "normal_tl", "sktt_tl", "kademe_kwh_ay", "kademe2_tl", "kademe_kwh_gun"):
            if d.get(k) is not None:
                setattr(t, k, float(d[k]))
        if d.get("onceki_yil_kwh") is not None:
            t.onceki_yil_kwh = float(d["onceki_yil_kwh"])
        return t


@dataclass
class YilDurumu:
    aylik_kwh: list[float]                 # 12 eleman
    kumulatif: float
    asim_ayi: int | None                   # 1-12, limitin aşıldığı ay
    sktt_baslangic: tuple[int, int] | None # (yil, ay) son kaynak başlangıcı
    aylik_tl: list[float] = field(default_factory=list)
    toplam_tl: float = 0.0


def sktt_ayi_mi(t: Tarife, durum: YilDurumu, ay: int) -> bool:
    if t.onceki_yil_kwh is not None and t.onceki_yil_kwh > t.limit_kwh:
        return True
    if durum.sktt_baslangic is None:
        return False
    y, m = durum.sktt_baslangic
    return y == t.yil and ay >= m


def kademe_siniri(t: Tarife, ay: int | None = None) -> float:
    """Ucuz kademe sınırı (kWh). Faturada: 8 kWh/gün × dönemin gün sayısı (32 günlük dönem → 256).
    Dönem gün sayısı bilinmediğinde takvim ayının gün sayısı kullanılır."""
    if t.kademe_kwh_gun > 0:
        gun = calendar.monthrange(t.yil, ay)[1] if ay else 30
        return t.kademe_kwh_gun * gun
    return t.kademe_kwh_ay


def ay_maliyeti(t: Tarife, kwh: float, sktt: bool, ay: int | None = None) -> float:
    if sktt:
        return kwh * t.sktt_tl
    k = kademe_siniri(t, ay)
    if k > 0 and t.kademe2_tl > 0 and kwh > k:
        return k * t.normal_tl + (kwh - k) * t.kademe2_tl
    return kwh * t.normal_tl


def yil_durumu(t: Tarife, aylik_kwh: list[float]) -> YilDurumu:
    aylik = (list(aylik_kwh) + [0.0] * 12)[:12]
    kum, asim = 0.0, None
    for i, k in enumerate(aylik):
        kum += k
        if asim is None and kum > t.limit_kwh:
            asim = i + 1
    basla = None
    if asim is not None:
        m = asim + GECIS_GECIKME_AY
        basla = (t.yil, m) if m <= 12 else (t.yil + 1, m - 12)
    d = YilDurumu(aylik_kwh=aylik, kumulatif=kum, asim_ayi=asim, sktt_baslangic=basla)
    d.aylik_tl = [ay_maliyeti(t, aylik[i], sktt_ayi_mi(t, d, i + 1), i + 1) for i in range(12)]
    d.toplam_tl = sum(d.aylik_tl)
    return d


def birim_fiyat(t: Tarife, durum: YilDurumu, ay: int) -> float:
    """O aydaki son kWh'nin fiyatı (şarj oturumu maliyeti için)."""
    if sktt_ayi_mi(t, durum, ay):
        return t.sktt_tl
    k = kademe_siniri(t, ay)
    if k > 0 and t.kademe2_tl > 0 and durum.aylik_kwh[ay - 1] > k:
        return t.kademe2_tl
    return t.normal_tl


YIL_BASI_GUN = 120


def onceki_son_aylar(aylik_kwh: list[float], yil: int) -> tuple[float, int]:
    """Önceki yılın verisi olan son (en çok 4) ayı: toplam kWh ve gün sayısı."""
    dolu = [(k, calendar.monthrange(yil, i + 1)[1]) for i, k in enumerate(aylik_kwh) if i >= 8 and k > 0]
    return sum(k for k, _ in dolu), sum(g for _, g in dolu)


AYLAR = ["ocak", "şubat", "mart", "nisan", "mayıs", "haziran", "temmuz", "ağustos", "eylül", "ekim", "kasım", "aralık"]
# "... ayında" yerine tek kelimeyle: ocakta, ekimde
_AYDA = ["ocakta", "şubatta", "martta", "nisanda", "mayısta", "haziranda", "temmuzda", "ağustosta", "eylülde", "ekimde", "kasımda", "aralıkta"]


def asim_metni(t: Tarife, aylik_kwh: list[float], tahmin: float, bugun: date, evde_karli: bool | None) -> str:
    """Limit uyarısının açıklaması: ne zaman aşılır, pahalı fiyat ne zaman başlar, ne yapmalı."""
    gun_yil = 366 if calendar.isleap(bugun.year) else 365
    kalan = gun_yil - bugun.timetuple().tm_yday
    hiz = (tahmin - sum(aylik_kwh)) / kalan if kalan > 0 else 0.0
    plan = (list(aylik_kwh) + [0.0] * 12)[:12]
    for i in range(12):
        son = date(bugun.year, i + 1, calendar.monthrange(bugun.year, i + 1)[1])
        plan[i] += hiz * max(0, (son - max(bugun, date(bugun.year, i + 1, 1) - timedelta(days=1))).days)
    d = yil_durumu(t, plan)
    m = []
    if sktt_ayi_mi(t, d, 1):
        m.append("Geçen yılki tüketim yüzünden bütün yıl pahalı fiyat geçerli.")
    elif d.sktt_baslangic:
        y, a = d.sktt_baslangic
        m.append(f"Sınır {AYLAR[d.asim_ayi - 1]} gibi aşılır, pahalı fiyat {'gelecek yıl ' if y > t.yil else ''}{_AYDA[a - 1]} başlar.")
    if evde_karli is not None:
        m.append("Evde şarj yine daha ucuz, bir şey yapman gerekmiyor." if evde_karli else "DC'de şarj artık daha ucuz: Togg sekmesindeki karara bak.")
    return " ".join(m)


def yil_sonu_tahmini(ytd_kwh: float, son30_kwh: float, bugun: date,
                     baslangic: date | None = None, onceki_kwh: float = 0.0, onceki_gun: int = 0) -> float:
    """Yıl sonu tahmini: kalan günler son 30 günün ortalamasıyla dolar
    (dönem ortalamasıyla harmanlanır). Abonelik yıl içinde başladıysa
    (taşınma) ortalama o tarihten itibaren hesaplanır.
    Yılın ilk aylarında kendi ortalaması henüz bir şey söylemez (1 Ocak 00:00'da sıfırdır, tahmini düşürürdü):
    önceki yılın son ayları (onceki_kwh, onceki_gun) eklenerek uzun ortalama kullanılır."""
    gun_yil = 366 if calendar.isleap(bugun.year) else 365
    gecen = bugun.timetuple().tm_yday
    kalan = gun_yil - gecen
    if baslangic and baslangic.year == bugun.year:
        gecen = max(1, gecen - baslangic.timetuple().tm_yday + 1)
    if gecen <= 0:
        return ytd_kwh
    if gecen < YIL_BASI_GUN and onceki_gun > 0:
        return ytd_kwh + (ytd_kwh + onceki_kwh) / (gecen + onceki_gun) * kalan
    ort_yil = ytd_kwh / gecen
    ort_30 = son30_kwh / 30.0 if son30_kwh > 0 else ort_yil
    gunluk = 0.6 * ort_30 + 0.4 * ort_yil
    return ytd_kwh + gunluk * kalan


def gunluk_butce(limit_kwh: float, ytd_kwh: float, bugun: date) -> float:
    gun_yil = 366 if calendar.isleap(bugun.year) else 365
    kalan = gun_yil - bugun.timetuple().tm_yday + 1
    return max(0.0, (limit_kwh - ytd_kwh) / max(1, kalan))


def gelecek_yil_senaryosu(bu_yil_tahmin_kwh: float, limitler=(3000, 3500, 4000)) -> dict:
    """Gelecek yıl limiti L olursa: bu yılın tüketimi L'yi aşıyorsa 1 Ocak'tan
    itibaren bütün yıl son kaynak fiyatı."""
    return {int(L): bu_yil_tahmin_kwh > L for L in limitler}
