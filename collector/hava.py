"""Ana sayfadaki ev sahnesi için İstanbul'un o anki havası (Open-Meteo, anahtarsız).

10 dakikada bir ayrı iş parçacığında okunur; ölçüm turunu bekletmez. Sonuç durum kaydıyla (status/hava) yazılır.
"""
import logging
import threading
import time

import requests

log = logging.getLogger("hava")
URL = ("https://api.open-meteo.com/v1/forecast?latitude=41.01&longitude=28.97"
       "&current=temperature_2m,rain,showers,snowfall,snow_depth,weather_code,wind_speed_10m")
ARALIK_S = 600
# WMO kodları: çisenti, yağmur, sağanak, gök gürültülü 
YAGMUR = {51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99}
KAR = {71, 73, 75, 77, 85, 86}


def coz(js: dict, now: float, onceki: dict | None) -> dict:
    """Servis yanıtı → {ts, t, kod, mm, yagmur, kar, kar_cm, yerde, ruz, islak}. kar_cm: yağan, yerde: birikmiş kar (m). islak: son yağmurun görüldüğü an (yer bir süre ıslak kalır)."""
    c = js["current"]
    mm = float(c.get("rain") or 0) + float(c.get("showers") or 0)
    kod = int(c["weather_code"])
    yagmur = mm > 0 or kod in YAGMUR
    kar_cm = float(c.get("snowfall") or 0)
    kar = kar_cm > 0 or kod in KAR
    islak = int(now) if yagmur else (onceki or {}).get("islak")
    out = {"ts": int(now), "t": float(c["temperature_2m"]), "kod": kod, "mm": round(mm, 2),
           "yagmur": yagmur, "kar": kar, "kar_cm": round(kar_cm, 2), "yerde": round(float(c.get("snow_depth") or 0), 3),
           "ruz": float(c.get("wind_speed_10m") or 0)}
    if islak:
        out["islak"] = islak
    return out


class HavaSimdi:
    def __init__(self, onceki: dict | None = None):
        self.son = onceki or None
        self.t = 0.0
        self.calisan = None

    def tazele(self, now: float):
        """Zamanı geldiyse arka planda okur; hemen döner."""
        if now - self.t < ARALIK_S or (self.calisan and self.calisan.is_alive()):
            return
        self.t = now
        self.calisan = threading.Thread(target=self.oku, name="hava", daemon=True)
        self.calisan.start()

    def oku(self):
        try:
            r = requests.get(URL, timeout=15)
            r.raise_for_status()
            self.son = coz(r.json(), time.time(), self.son)
        except (requests.RequestException, KeyError, TypeError, ValueError) as e:
            self.t -= ARALIK_S - 120                       # 2 dakika sonra yeniden dene; eski veri kalır, yaşını uygulama bilir
            log.info("Hava okunamadı: %s", type(e).__name__)
