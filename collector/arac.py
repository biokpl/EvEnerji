"""Trumore'dan gelen gerçek araç verisini Firebase'e işler (salt okuma; araca komut gönderilmez).

  arac                = son okuma {soc, odo, kwh, menzil, dis, ic, zaman, okundu, ok, hata, kayit, dc}
  settings/soc/{sid}  = şarjın başlangıç/bitiş yüzdesi (kullanıcının girdiğine dokunulmaz; oto_a/oto_b: Pi yazdı)
  sessions/.../odo    = şarj başındaki km (boşsa)
  settings/okuma/{ms} = sürüş noktaları (tüketimi öğrenmek için); dc: arada dışarıda şarj var
Konum hiçbir yere yazılmaz.
"""
from __future__ import annotations

import logging
import os
import threading
import time
from datetime import datetime

from trumore import Gecici, GirisGerek, Trumore, ayikla

log = logging.getLogger("arac")

ARALIK_S = 600          # olağan okuma sıklığı
SIK_S = 180             # şarj yeni başladı/bitti: araç verisini tazeleyene kadar
BEKLE_S = 40 * 60       # bu süre içinde taze veri gelmezse eldeki son veriyle yetinilir
TAZE_S = 3600           # Pi bu süre içinde okuyabildiyse veri güncel sayılır
ESKI_S = 48 * 3600      # araç bundan uzun süredir veri göndermiyorsa güvenilmez
KAYIT_KM = 15           # bu kadar yolda bir sürüş noktası yazılır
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
    return {k: o.get(k) for k in ("soc", "odo", "kwh", "menzil", "dis", "ic")} | {"zaman": z}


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


def surus_noktasi(onceki: dict, o: dict, sarj_var: bool) -> tuple[list[dict], dict]:
    """(yazılacak okumalar, yeni durum). onceki: {kayit, son, dc}. sarj_var: son okumadan beri evde şarj var mı."""
    nokta = {"odo": o["odo"], "soc": o["soc"], "zaman": o["zaman"]}
    kayit, son, dc = onceki.get("kayit"), onceki.get("son"), bool(onceki.get("dc"))
    if not kayit or not son or sarj_var:
        return [], {"kayit": nokta, "son": nokta, "dc": False}
    if o["zaman"] <= son["zaman"]:
        return [], {"kayit": kayit, "son": son, "dc": dc}
    yaz = []
    if o["soc"] > son["soc"] + 2:                                  # evde değil ve yüzde arttı: dışarıda şarj
        if not dc and son["odo"] - kayit["odo"] >= 5:
            yaz.append(dict(son))                                  # şarja kadarki sürüş kapansın
        return yaz, {"kayit": kayit, "son": nokta, "dc": True}
    if dc:
        return [{**nokta, "dc": True}], {"kayit": nokta, "son": nokta, "dc": False}
    if o["odo"] - kayit["odo"] >= KAYIT_KM:
        return [nokta], {"kayit": nokta, "son": nokta, "dc": False}
    return [], {"kayit": kayit, "son": nokta, "dc": False}


class AracTakip:
    def __init__(self, fb, ntfy, istemci=None):
        self.fb, self.ntfy = fb, ntfy
        self.t = istemci or Trumore()
        self.son: dict | None = None
        self.okundu = 0.0
        self.uyan = threading.Event()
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
            self.ntfy.send("Togg girişi yenilenmeli", "Araç verisi alınamıyor; yüzde ve km yeniden elle sorulacak.",
                           tags="warning", priority=3, open_tab="togg")
            return ARALIK_S
        except Gecici as e:
            log.info("Araç verisi alınamadı: %s", e)
            return ARALIK_S
        if o is None:
            log.info("Araç verisi eksik geldi")
            return ARALIK_S
        now = time.time()
        self.son, self.okundu = o, now
        return self.isle(o, now)

    def isle(self, o: dict, now: float) -> int:
        eski = self.fb.get("arac") or {}
        car = self.fb.get("settings/car") or {}
        bekliyor = False
        sarj_var = False
        son_z = (eski.get("son") or {}).get("zaman") or 0
        for did, m in (self.fb.get("devices") or {}).items():
            if m.get("type") != "ev_sarj":
                continue
            for sid, s in (self.fb.get(f"sessions/{did}", orderBy="$key", limitToLast=2) or {}).items():
                if not s.get("start"):
                    continue
                if not s.get("end") or s["end"] >= son_z:
                    sarj_var = True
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
        yaz, durum = surus_noktasi(eski, o, sarj_var)
        for n in yaz:
            ms = n["zaman"] * 1000
            self.fb.put(f"settings/okuma/{ms}", {"odo": round(n["odo"]), "soc": n["soc"], "ts": ms, "oto": True,
                                                 **({"dc": True} if n.get("dc") else {})})
        self.fb.put("arac", {**o, "okundu": int(now), "ok": True, **durum})
        return SIK_S if bekliyor else ARALIK_S

    def dongu(self) -> None:
        while True:
            try:
                bekle = self.tur()
            except Exception as e:
                log.warning("Araç verisi işlenemedi: %s", self.fb.redact(e))
                bekle = ARALIK_S
            if self.uyan.wait(bekle):
                self.uyan.clear()
                time.sleep(60)          # araç buluta yazsın
