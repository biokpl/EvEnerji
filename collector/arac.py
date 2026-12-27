"""Trumore'dan gelen gerçek araç verisini Firebase'e işler (salt okuma; araca komut gönderilmez).

  arac                = son okuma {soc, odo, kwh, menzil, dis, ic, zaman, okundu, ok, hata, kayit, dc}
  settings/soc/{sid}  = şarjın başlangıç/bitiş yüzdesi (kullanıcının girdiğine dokunulmaz; oto_a/oto_b: Pi yazdı)
  sessions/.../odo    = şarj başındaki km (boşsa)
  settings/okuma/{ms} = sürüş noktaları (tüketimi öğrenmek için); dc: arada dışarıda şarj var (sor: emin olunamadı)
  settings/dis_sarj/{ms} = dışarıda şarj; kWh araçtan, fiyat settings/car/public_tl'den (Trugo, her gün güncellenir)
  arac_yol/{id}       = yolculuklar {km, dk, tuk, hiz, zaman; var, cik, dur_dk, sur_tuk} (yol_ayrinti)
Konum hiçbir yere yazılmaz.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time
from datetime import datetime

from trumore import Gecici, GirisGerek, Trumore, ayikla, lastik_gecerli

log = logging.getLogger("arac")

ARALIK_S = 600          # olağan okuma sıklığı
SARJ_S = 300            # şarj sürerken: karttaki yüzde araçla aynı kalsın
SIK_S = 180             # şarj yeni başladı/bitti: araç verisini tazeleyene kadar
YENIDEN_S = 60          # okuma internet yüzünden olmadıysa: 10 dk beklemeden yeniden dene (26.12.2026: kart %98'de kaldı, araç %99'du)
YENIDEN_KEZ = 5         # arka arkaya bu kadar denemeden sonra olağan sıklığa dönülür
BEKLE_S = 40 * 60       # bu süre içinde taze veri gelmezse eldeki son veriyle yetinilir
TAZE_S = 3600           # Pi bu süre içinde okuyabildiyse veri güncel sayılır
ESKI_S = 48 * 3600      # araç bundan uzun süredir veri göndermiyorsa güvenilmez
KAYIT_KM = 15           # bu kadar yolda bir sürüş noktası yazılır
YOL_SAKLA = 300          # en çok bu kadar yolculuk saklanır
DC_VERIM = 0.93         # istasyon sayacından bataryaya giren pay (istasyon fişte biraz fazla yazar)
DC_EN_AZ = 5            # yüzde puanı; bundan küçük artış yokuş aşağı geri kazanım olabilir
DC_EN_AZ_KW = 5         # ev prizi ≈ 3 kW: bundan yavaşsa dışarıda şarj olduğundan emin olunamaz
LASTIK_ORAN = 0.92      # ortancanın bu kadarının altı düşük sayılır (uygulamada sahne.js ile aynı)
LASTIK_AZ = 32          # psi (≈2,2 bar); bu aracın olağan değeri 36–37 (28.12.2026)
LASTIK_AD = ("Ön sol", "Ön sağ", "Arka sol", "Arka sağ")
YUZDE_KM = 0.25         # km başına ≈ yüzde (fiş çekilip yola çıkıldıktan sonra gelen veriyi geri almak için)


def saniye(z) -> int | None:
    try:
        return int(datetime.fromisoformat(str(z).replace("Z", "+00:00")).timestamp())
    except ValueError:
        return None


def temizle(o: dict) -> dict | None:
    """Ham okumayı denetler; yüzde ya da km yoksa/saçmaysa None."""
    z, soc, odo = saniye(o.get("zaman")), o.get("soc"), o.get("odo")
    if z is None or not isinstance(soc, (int, float)) or not isinstance(odo, (int, float)):
        return None
    if not 0 < soc <= 100 or odo <= 0:
        return None
    return {k: o.get(k) for k in ("soc", "odo", "kwh", "menzil", "dis", "ic", "lastik", "aku", "ort", "yol", "surum")} | {"zaman": z}


def lastik_sec(yeni, eski) -> list | None:
    """Araç uykuda lastik basıncı göndermez: son geçerli ölçüm korunur."""
    for L in (yeni, eski):
        if lastik_gecerli(L, 5):
            return L
    return None


def lastik_uyari(L: list | None, onceki: dict | None) -> tuple[dict, list[int]]:
    """Düşük lastikler: durum {"ön sol" vb. sırası: üst üste kaç ölçümde düşük}, yeni uyarılacak lastikler.

    Isınan/soğuyan lastiklerin hepsi birlikte oynar; o yüzden önce ortancayla kıyaslanır (uygulamadaki kartla aynı kural),
    ayrıca LASTIK_AZ altı her durumda düşüktür. Uyarı ikinci ölçümde bir kez gider; basınç belirgin düzelince yeniden kurulur.
    """
    onceki = {str(k): v for k, v in (enumerate(onceki) if isinstance(onceki, list) else (onceki or {}).items()) if v}
    if not L:
        return onceki, []
    orta = sum(sorted(L)[1:3]) / 2
    durum, yeni = {}, []
    for i, x in enumerate(L):
        say = onceki.get(str(i), 0)
        if x < orta * LASTIK_ORAN or x < LASTIK_AZ:
            durum[str(i)] = min(say + 1, 2)
            if say == 1:
                yeni.append(i)
        elif say == 2 and (x < orta * (LASTIK_ORAN + 0.02) or x < LASTIK_AZ + 1):
            durum[str(i)] = 2           # sınırda oynayan lastik yeniden uyarmasın
    return durum, yeni


def oturum_doldur(s: dict, v: dict, o: dict, car: dict, now: float) -> tuple[dict, dict, bool]:
    """(soc yaması, oturum yaması, bekliyor mu) döndürür. s: şarj oturumu, v: settings/soc kaydı, o: araç okuması."""
    soc_y, otu_y = {}, {}
    bas, bit, z = s.get("start") or 0, s.get("end"), o["zaman"]
    yuzde = float(car.get("efficiency") or 0.87) / float(car.get("battery_kwh") or 89.6) * 100   # kWh -> puan
    bekliyor = False
    if v.get("basla") is None or not s.get("odo"):
        yas = now - bas
        uygun = None
        if z >= bas and (not bit or z <= bit):                     # şarj sürerken gelen veri: ekleneni düş
            oran = min(1.0, (z - bas) / max(60.0, (bit or now) - bas))
            uygun = o["soc"] - (s.get("kwh") or 0) * oran * yuzde
        elif z < bas and yas > BEKLE_S and bas - z < 12 * 3600:    # araç uyandırılmadı: eve geliş değeri
            uygun = o["soc"]
        elif z < bas and yas <= BEKLE_S:
            bekliyor = True
        if uygun is not None:
            if v.get("basla") is None:
                soc_y.update(basla=max(0, round(uygun)), oto_a=True)
            if not s.get("odo"):
                otu_y["odo"] = round(o["odo"])
    if bit and v.get("bitis") is None:
        if z >= bit:
            yol = o["odo"] - (s.get("odo") or otu_y.get("odo") or o["odo"])
            if yol <= 15:
                son = min(100, round(o["soc"] + max(0.0, yol) * YUZDE_KM if yol > 1 else o["soc"]))
                basla = v.get("basla", soc_y.get("basla"))
                if basla is None or son > basla:
                    soc_y.update(bitis=son, oto_b=True)
                    otu_y["full"] = son >= float(car.get("hedef_yuzde") or 100) - 0.5
        elif now - bit <= BEKLE_S:
            bekliyor = True
    return soc_y, otu_y, bekliyor


def _eklenen(a: dict, b: dict, tuk: float) -> float:
    """a ile b okuması arasında bataryaya giren kWh (aradaki yolun harcadığı geri eklenir)."""
    if a.get("kwh") and b.get("kwh"):
        fark = b["kwh"] - a["kwh"]
    else:
        fark = (b["soc"] - a["soc"]) / 100 * 86.7
    return fark + max(0.0, b["odo"] - a["odo"]) * tuk / 100


def surus_noktasi(onceki: dict, o: dict, sarj_var: bool) -> tuple[list[dict], dict, dict | None]:
    """(yazılacak okumalar, yeni durum, biten dışarıda şarj). onceki: {kayit, son, dc}.
    sarj_var: son okumadan beri evde şarj var mı. Şarj, araç yola çıkınca (ya da evde fişe takılınca) kapanır."""
    nokta = {k: o.get(k) for k in ("odo", "soc", "kwh", "zaman")}
    kayit, son, dc = onceki.get("kayit"), onceki.get("son"), onceki.get("dc") or None
    tuk = o.get("ort") or 21

    def bitir(b: dict) -> dict | None:
        kwh = _eklenen(dc["bas"], b, tuk)
        if dc["soc"] - dc["bas"]["soc"] < DC_EN_AZ:
            return None
        return {"zaman": dc["zaman"], "kwh": round(kwh / DC_VERIM, 1), "kw": round(dc["kw"], 1), "odo": round(dc["odo"]),
                "soc_a": dc["bas"]["soc"], "soc_b": dc["soc"], "emin": dc["kw"] >= DC_EN_AZ_KW}

    if not kayit or not son or sarj_var:
        return [], {"kayit": nokta, "son": nokta, "dc": None}, bitir(son) if dc and son else None
    if o["zaman"] <= son["zaman"]:
        return [], {"kayit": kayit, "son": son, "dc": dc}, None
    yol, artis = o["odo"] - son["odo"], o["soc"] - son["soc"]
    kw = _eklenen(son, o, tuk) / max(1 / 60, (o["zaman"] - son["zaman"]) / 3600)
    yaz = []
    if not dc:
        if artis >= (1 if yol < 0.5 else 3):                       # evde değil ve yüzde arttı: dışarıda şarj
            if son["odo"] - kayit["odo"] >= 5:
                yaz.append(dict(son))                              # şarja kadarki sürüş kapansın
            return yaz, {"kayit": kayit, "son": nokta,
                         "dc": {"bas": son, "zaman": o["zaman"], "odo": o["odo"], "soc": o["soc"], "kw": kw}}, None
    elif yol < 1 and artis >= 0:                                   # hâlâ şarjda ya da park halinde
        return [], {"kayit": kayit, "son": nokta, "dc": {**dc, "soc": o["soc"], "kw": max(dc["kw"], kw)}}, None
    else:
        dc = {**dc, "soc": max(dc["soc"], o["soc"]), "kw": max(dc["kw"], kw if artis > 0 else 0)}
        biten = bitir(o if artis > 0 else son)
        if biten:
            return [{**nokta, "dc": True, "sor": not biten["emin"]}], {"kayit": nokta, "son": nokta, "dc": None}, biten
    if o["odo"] - kayit["odo"] >= KAYIT_KM:
        return [nokta], {"kayit": nokta, "son": nokta, "dc": None}, None
    return [], {"kayit": kayit, "son": nokta, "dc": None}, None


def dis_kayit(b: dict, car: dict, var: dict) -> dict | None:
    """Biten dışarıda şarj → settings/dis_sarj kaydı. Emin değilse ya da kullanıcı zaten girdiyse None."""
    if not b["emin"] or any(abs(int(k) / 1000 - b["zaman"]) < 6 * 3600 and not (v or {}).get("oto") for k, v in var.items()):
        return None
    return {"ts": b["zaman"] * 1000, "kwh": b["kwh"], "birim": float(car.get("public_tl") or 12), "odo": b["odo"],
            "yer": "Dışarıda", "soc_a": b["soc_a"], "soc_b": b["soc_b"], "oto": True}


def yolculuk(son_yol: dict | None, o: dict) -> dict | None:
    """Son yolculuğun kaydı {id, bas (başlangıç km'si), km, ...}. Yolculuk sürerken mesafe büyür ama başlangıç
    km'si aynı kalır; bu yüzden aynı kayıt güncellenir. Değişiklik yoksa None.
    Araç, yeni yolculuk sürerken ÖNCEKİ yolculuğun bilgisini göndermeyi sürdürür (km sayacı artar, yolculuk aynı
    kalır; 2026-12-14'te aynı 23,3 km beş kez yazıldı): bilgi değişmediyse yeni kayıt açılmaz."""
    y = o.get("yol")
    if not y or y["km"] < 0.5:
        return None
    if son_yol and abs(y["km"] - son_yol["km"]) < 0.05 and y.get("tuk") == son_yol.get("tuk") \
            and abs((y.get("dk") or 0) - (son_yol.get("dk") or 0)) <= 1:
        return None
    bas = round(o["odo"] - y["km"], 2)
    if son_yol and abs(bas - son_yol["bas"]) < 0.5:
        if y["km"] <= son_yol["km"]:
            return None
        return {**y, "bas": son_yol["bas"], "id": son_yol["id"], "zaman": o["zaman"]}
    # Önceki yolculuk bittiğinde araç zaten daha ilerideydi: bu kayıt yeni değil, eskinin geç gelen kopyası
    # (2026-12-15: sabahki 21,1 km öğlen yeni yolculuk başlarken süresi 36 → 40 dk olarak yeniden geldi)
    if son_yol and bas < son_yol["bas"] + son_yol["km"] - 0.5:
        return None
    return {**y, "bas": bas, "id": str(o["zaman"]), "zaman": o["zaman"]}


def yol_ayrinti(y: dict, bas: float, iz: list) -> dict:
    """Yolculuğun gerçek saatleri ve durarak harcanan pay, okumalardan (iz: [[zaman, odo, soc], ...]).
    Araç yolculuğu açıldığı an başlatır ve bilgisini geç gönderebilir: 2026-12-19'da park hâlinde 2 saat açık kaldı
    (%10 gitti), 41,5 km "161 dk, 40 kWh/100 km" oldu ve kayıt varıştan 6 saat sonra geldi.
      var: varış · cik: yola çıkış · dur_dk: durarak geçen süre · sur_tuk: yalnız yolda 100 km'de kWh (son ikisi uzun beklemede)"""
    son = bas + y["km"]
    i = next((k for k, o in enumerate(iz) if o[1] >= son - 0.3), None)
    if not i:                                                       # yok ya da öncesi bilinmiyor
        return {}
    a, b = iz[i - 1], iz[i]
    # İki okuma arasında vardı: kalan yolu önceki hızla, hız bilinmiyorsa 40 km/sa ile gitmiş say
    h = 40 / 3600
    if i > 1 and a[1] - iz[i - 2][1] > 1 and a[0] > iz[i - 2][0]:
        h = (a[1] - iz[i - 2][1]) / (a[0] - iz[i - 2][0])
    var = int(min(b[0], a[0] + max(0.0, son - a[1]) / h)) if b[0] - a[0] > 60 else b[0]
    out = {"var": var}
    ilk = var - (y.get("dk") or 0) * 60 - 300
    P = [o for o in iz[:i + 1] if o[0] >= ilk]
    if len(P) < 3 or P[0][1] > bas + 1 or P[0][0] > ilk + 1200:     # yolculuğun başı okunmamış
        return out
    dur = sur = dur_s = 0
    for p, q in zip(P, P[1:]):
        d = max(0, p[2] - q[2])
        if q[1] - p[1] < 0.5:
            dur += d
            dur_s += q[0] - p[0]
        else:
            sur += d
    if dur_s < 30 * 60 or dur < 2 or sur < 2 or not y.get("tuk"):   # kısa duruş: aracın kendi rakamı yeterli
        return out
    cik = [p[0] for p in P if p[1] < bas + 1][-1]
    return {**out, "cik": cik, "dur_dk": round(dur_s / 60), "sur_tuk": round(y["tuk"] * sur / (dur + sur), 1)}


class AracTakip:
    def __init__(self, fb, ntfy, istemci=None):
        self.fb, self.ntfy = fb, ntfy
        self.t = istemci or Trumore()
        self.son: dict | None = None
        self.okundu = 0.0
        self.hata_say = 0
        self.uyan = threading.Event()
        self.iz_dosya = os.path.join(os.path.dirname(os.path.abspath(__file__)), "arac_iz.json")
        try:
            with open(self.iz_dosya, encoding="utf-8") as f:
                self.iz = json.load(f)      # son okumalar [zaman, odo, soc]; yalnız Pi'de durur
        except (OSError, ValueError):
            self.iz = []
        self.giris_bekle = None         # oturum düştü: dosya değişene (yeniden giriş) kadar denenmez

    def taze(self) -> bool:
        """Yüzde/km kullanıcıya sorulmadan araçtan alınabiliyor mu?"""
        now = time.time()
        return bool(self.son) and now - self.okundu < TAZE_S and now - self.son["zaman"] < ESKI_S

    def uyandir(self) -> None:
        self.uyan.set()

    def devam(self, sid: str, fb) -> None:
        """Biten şarj kısa arayla sürdü: Pi'nin yazdığı bitiş yüzdesi geçersiz."""
        v = fb.safe(fb.get, f"settings/soc/{sid}") or {}
        if v.get("oto_b"):
            fb.safe(fb.patch, f"settings/soc/{sid}", {"bitis": None, "oto_b": None})

    def _dosya_zamani(self):
        try:
            return os.path.getmtime(self.t.dosya)
        except OSError:
            return None

    def tur(self) -> int:
        """Bir okuma; sonraki okumaya kadar beklenecek süreyi döndürür."""
        mt = self._dosya_zamani()
        if mt is None or (self.giris_bekle is not None and mt == self.giris_bekle):
            return ARALIK_S
        if self.giris_bekle is not None:
            self.t = Trumore(self.t.dosya)
            self.giris_bekle = None
        try:
            o = temizle(ayikla(self.t.ham()))
        except GirisGerek as e:
            log.warning("Togg oturumu düştü: %s", e)
            self.giris_bekle = self._dosya_zamani()
            self.fb.safe(self.fb.patch, "arac", {"ok": False, "hata": "giris"})
            self.ntfy.send("Togg girişi yenilenmeli", "Araç verisi alınamıyor; yenilenene kadar yüzde tahmin edilecek.",
                           tags="warning", priority=3, open_tab="togg")
            return ARALIK_S
        except Gecici as e:
            log.info("Araç verisi alınamadı: %s", e)
            return self._yeniden()
        if o is None:
            log.info("Araç verisi eksik geldi")
            return ARALIK_S
        now = time.time()
        self.son, self.okundu = o, now
        bekle = self.isle(o, now)
        self.hata_say = 0
        return bekle

    def _yeniden(self) -> int:
        self.hata_say += 1
        return YENIDEN_S if self.hata_say <= YENIDEN_KEZ else ARALIK_S

    def isle(self, o: dict, now: float) -> int:
        eski = self.fb.get("arac") or {}
        # Aynı ölçüm ikinci kez sayılmaz; araç uykudayken eski durum korunur
        l_durum, l_yeni = lastik_uyari(o.get("lastik") if o["zaman"] != eski.get("zaman") else None, eski.get("lastik_dusuk"))
        o["lastik"] = lastik_sec(o.get("lastik"), eski.get("lastik"))
        car = self.fb.get("settings/car") or {}
        bekliyor = False
        sarj_var = sarj_acik = False
        son_z = (eski.get("son") or {}).get("zaman") or 0
        for did, m in (self.fb.get("devices") or {}).items():
            if m.get("type") != "ev_sarj":
                continue
            for sid, s in (self.fb.get(f"sessions/{did}", orderBy="$key", limitToLast=2) or {}).items():
                if not s.get("start"):
                    continue
                if not s.get("end") or s["end"] >= son_z:
                    sarj_var = True
                sarj_acik |= not s.get("end") and now - s["start"] < 3 * 86400
                if now - (s.get("end") or now) > 6 * 3600:
                    continue
                v = self.fb.get(f"settings/soc/{sid}") or {}
                soc_y, otu_y, b = oturum_doldur(s, v, o, car, now)
                bekliyor |= b
                if soc_y:
                    self.fb.patch(f"settings/soc/{sid}", soc_y)
                if otu_y:
                    self.fb.patch(f"sessions/{did}/{sid}", otu_y)
                if soc_y or otu_y:
                    log.info("Şarj kaydı araçtan dolduruldu: %s %s %s", sid, soc_y, otu_y)
        yaz, durum, dis = surus_noktasi(eski, o, sarj_var)
        if dis:
            kayit = dis_kayit(dis, car, self.fb.get("settings/dis_sarj") or {})
            if kayit:
                self.fb.put(f"settings/dis_sarj/{kayit['ts']}", kayit)
            log.info("Dışarıda şarj: %s", dis)
        for n in yaz:
            ms = n["zaman"] * 1000
            self.fb.put(f"settings/okuma/{ms}", {"odo": round(n["odo"]), "soc": n["soc"], "ts": ms, "oto": True,
                                                 **({"dc": True} if n.get("dc") else {}),
                                                 **({"sor": True, "dc_bas": dis["soc_a"], "dc_kwh": dis["kwh"]} if n.get("sor") else {})})
        if o["zaman"] != eski.get("zaman"):                         # araç kaç dakikada bir veri gönderiyor (sıklık ayarı için)
            log.info("Araç verisi yeni: %s · %s km · %%%s", datetime.fromtimestamp(o["zaman"]).strftime("%d.%m %H:%M:%S"),
                     o["odo"], o["soc"])
            self.iz = [p for p in self.iz if p[0] > o["zaman"] - 36 * 3600 and p[0] < o["zaman"]] + [[o["zaman"], o["odo"], o["soc"]]]
            try:
                with open(self.iz_dosya, "w", encoding="utf-8") as f:
                    json.dump(self.iz, f)
            except OSError as e:
                log.warning("Araç okumaları saklanamadı: %s", e)
        son_yol = eski.get("son_yol")
        yeni = yolculuk(son_yol, o)
        if yeni:
            self.fb.put(f"arac_yol/{yeni['id']}", {**{k: yeni[k] for k in ("km", "dk", "tuk", "hiz", "zaman")},
                                                   **yol_ayrinti(yeni, yeni["bas"], self.iz)})
            if not son_yol or yeni["id"] != son_yol["id"]:
                hepsi = sorted(self.fb.get("arac_yol", shallow="true") or {})
                if len(hepsi) > YOL_SAKLA:
                    self.fb.patch("arac_yol", {k: None for k in hepsi[:-YOL_SAKLA]})
            son_yol = yeni
        self.fb.put("arac", {**o, "okundu": int(now), "ok": True, **durum, "son_yol": son_yol, "lastik_dusuk": l_durum})
        if l_yeni:
            self.lastik_bildir(o["lastik"], l_yeni)
        return SIK_S if bekliyor else SARJ_S if sarj_acik else ARALIK_S

    def lastik_bildir(self, L: list, dusuk: list[int]) -> None:
        yaz = lambda x: f"{x:.0f} psi ({x / 14.5038:.1f} bar)".replace(".", ",")
        ad = ", ".join(f"{LASTIK_AD[i]} {yaz(L[i])}" for i in dusuk)
        diger = [x for i, x in enumerate(L) if i not in dusuk]
        son = f" Diğerleri {yaz(sum(diger) / len(diger))}." if diger else ""
        log.warning("Lastik düşük: %s", ad)
        self.ntfy.send("Lastik basıncı düşük", f"{ad}.{son} Yola çıkmadan kontrol et.", tags="warning", priority=4,
                       open_tab="togg", etiket="lastik")

    def dongu(self) -> None:
        while True:
            try:
                bekle = self.tur()
            except Exception as e:
                log.warning("Araç verisi işlenemedi: %s", self.fb.redact(e))
                bekle = self._yeniden()
            if self.uyan.wait(bekle):
                self.uyan.clear()
                time.sleep(60)          # araç buluta yazsın
