"""Togg klimasını uzaktan çalıştırma: uygulamadan gelen istekler ve "çıkışta hazır olsun".

  klima           = {acik, hedef, mod (1 ısıt, 2 soğut), durum (bosta|aciliyor|kapaniyor), bas, not, ic, dis, zaman, oto}
  klima/oto       = son otomatik çalışmanın sonucu {cikis, sonuc, ts}
  settings/klima  = kullanıcının ayarları {is, ih, ss, sh, dk, pl, sa, gun: [1..7]}; gün seçilmemişse otomatik çalışma yok

Her istek araca yalnız BİR KEZ gönderilir; olup olmadığı aracın kendi bildirdiği durumdan anlaşılır.
"""
from __future__ import annotations

import logging
import re
import threading
import time
from datetime import datetime, timedelta

log = logging.getLogger("klima")

SURE_S = 15 * 60         # araç uzaktan açılan klimayı bu kadar çalıştırır
SON_S = 5 * 60           # istek bu sürede gerçekleşmezse olmadı sayılır (02.01.2027: açılma ~1,5 dk)
BEKLER_S, ACIK_S, BOS_S = 10, 30, 300     # durum okuma sıklığı: istek sürerken, klima açıkken, kapalıyken
EN_AZ_S = 3 * 60         # çıkışa bundan az kaldıysa başlatmaya değmez
SINIR = {"is": (0, 18, 12), "ih": (16, 28, 21), "ss": (22, 38, 28), "sh": (16, 28, 22), "dk": (5, 15, 10), "pl": (10, 60, 20)}
ISTEK = re.compile(r"ac:(1[6-9]|2[0-8]):([12])")


def ayar(s) -> dict:
    """Uygulamadan gelen ayarları denetler; eksik ya da sınır dışı değer yerine varsayılan."""
    s = s if isinstance(s, dict) else {}
    o = {}
    for k, (a, b, v) in SINIR.items():
        x = s.get(k)
        o[k] = x if isinstance(x, (int, float)) and not isinstance(x, bool) and a <= x <= b else v
    sa = s.get("sa")
    o["sa"] = sa if isinstance(sa, str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", sa) else "07:55"
    g = s.get("gun") or []
    o["gun"] = sorted({int(x) for x in (g.values() if isinstance(g, dict) else g) if x in range(1, 8)})
    return o


def kosul(dis: float, a: dict) -> int:
    return 1 if dis < a["is"] else 2 if dis > a["ss"] else 0


def siradaki(a: dict, now: datetime) -> datetime | None:
    """Başlama vakti gelmiş çıkış (başlama ≤ şimdi < çıkış − EN_AZ_S); yoksa None."""
    s, d = map(int, a["sa"].split(":"))
    for g in (0, 1):                                            # gece yarısından hemen sonraki çıkış dünden başlar
        c = (now + timedelta(days=g)).replace(hour=s, minute=d, second=0, microsecond=0)
        if c.isoweekday() in a["gun"] and c - timedelta(minutes=a["dk"]) <= now < c - timedelta(seconds=EN_AZ_S):
            return c
    return None


class Klima:
    def __init__(self, fb, ntfy, arac, istemci, hava):
        self.fb, self.ntfy, self.arac, self.c, self.hava = fb, ntfy, arac, istemci, hava
        self.kilit = threading.RLock()
        self.uyan = threading.Event()
        self.d = {"acik": False, "durum": "bosta"}
        self.yazilan: dict | None = None
        self.sonraki: tuple | None = None       # gönderim sürerken gelen son istek
        self.gonderiyor = False
        self.istek_ts = self.okuma_ts = 0.0
        self.oto_istek: str | None = None       # süren isteği otomatik çalışma başlattıysa çıkış anahtarı
        self.oto_son: str | None = None
        self.a, self.a_ts = None, 0.0

    # ---- uygulamadan
    def komut(self, action: str) -> dict:
        if action == "oku":
            self.okuma_ts = 0
            self.uyan.set()
            return {"ok": True, "msg": "Okunuyor"}
        m = ISTEK.fullmatch(action)
        if not m and action != "kapat":
            return {"msg": "Geçersiz klima komutu"}
        if self.arac.giris_bekle is not None:
            return {"msg": "Togg girişi yenilenmeli"}
        if m:
            pl, soc = ayar(self.fb.safe(self.fb.get, "settings/klima"))["pl"], self._soc()
            if soc is not None and soc < pl:
                return {"msg": f"Batarya %{soc:.0f}; en az %{pl} olmalı (klima ayarları)"}
        self.iste(bool(m), float(m[1]) if m else None, int(m[2]) if m else None)
        return {"ok": True, "msg": "Araca iletildi; birkaç dakika sürebilir"}

    def _soc(self):
        return (self.arac.son or {}).get("soc")

    # ---- istek
    def iste(self, ac: bool, hedef=None, mod=None, oto=None, now=None) -> None:
        with self.kilit:
            hedef = hedef or self.d.get("hedef") or 21.0
            self.d.update(durum="aciliyor" if ac else "kapaniyor", **{"not": None},
                          **({"istek_hedef": hedef, "istek_mod": mod} if ac else {"istek_hedef": None, "istek_mod": None}))
            self.istek_ts, self.oto_istek = now or time.time(), oto
            if self.gonderiyor:
                self.sonraki = (ac, hedef)
            else:
                self.gonderiyor = True
                threading.Thread(target=self._gonder, args=(ac, hedef), daemon=True, name="klima_gonder").start()
        self.uyan.set()

    def _gonder(self, ac: bool, hedef: float) -> None:
        while True:
            try:
                son = self.c.gonder(ac, hedef)
                hata = "Araç isteği reddetti" if son.upper() == "FAILED" else None
            except Exception as e:
                son, hata = type(e).__name__, "Togg sunucusuna ulaşılamadı"
            log.info("Klima %s -> %s", f"aç {hedef:g}°" if ac else "kapat", son)
            with self.kilit:
                if self.sonraki:                                   # bu arada fikir değişti: yalnız sonuncusu gider
                    (ac, hedef), self.sonraki = self.sonraki, None
                    self.istek_ts = time.time()
                    continue
                self.gonderiyor = False
                if hata and self.d["durum"] != "bosta":
                    self._olmadi(hata)
            self.okuma_ts = 0
            self.uyan.set()
            return

    def _olmadi(self, neden: str) -> None:
        ac, oto = self.d["durum"] == "aciliyor", self.oto_istek
        self.d.update(durum="bosta", istek_hedef=None, istek_mod=None)
        self.d["not"] = neden if ac or not self.d.get("bas") else \
            f"{neden}; en geç {datetime.fromtimestamp(self.d['bas'] + SURE_S + 60):%H:%M}'de kendiliğinden kapanır"
        self.oto_istek = None
        if oto:
            self._oto_yaz(oto, "acilmadi")
            self.ntfy.send("Klima açılmadı", f"{neden}. Çıkış {oto[11:16]}; istersen uygulamadan yeniden dene.",
                           tags="warning", priority=4, open_tab="togg-klima", etiket="klima")

    # ---- araçtan okuma
    def oku(self, now: float) -> bool | None:
        """Aracın bildirdiği durumu işler; okunamadıysa None."""
        try:
            acik, hedef = self.c.durum()
        except Exception as e:
            log.info("Klima durumu okunamadı: %s", type(e).__name__)
            acik = None
        olc = None
        if acik:
            try:
                olc = self.c.olcum()
            except Exception as e:
                log.info("Kabin sıcaklığı okunamadı: %s", type(e).__name__)
        with self.kilit:
            d = self.d
            if acik is not None:
                if acik and not d["acik"]:
                    d["bas"] = int(now)
                d["hedef"] = hedef if hedef is not None else d.get("hedef")
                if d["durum"] == "aciliyor" and acik and self.istek_ts <= now and (
                        hedef is None or abs(hedef - (d.get("istek_hedef") or hedef)) < 0.3):
                    d.update(durum="bosta", mod=d.get("istek_mod"), istek_hedef=None, istek_mod=None)
                    d["not"] = None
                    if self.oto_istek:
                        self._oto_yaz(self.oto_istek, "acildi")
                        self.oto_istek = None
                elif d["durum"] == "kapaniyor" and not acik and self.istek_ts <= now:
                    d.update(durum="bosta")
                    d["not"] = None
                d["acik"] = acik
                if olc:
                    d.update({k: olc[k] for k in ("ic", "dis", "zaman") if olc.get(k) is not None})
                if not acik:
                    d.update(bas=None, mod=None)
                elif not d.get("mod"):                                # Trumore'dan açılmış: yönü dışarısı söyler
                    dis = d.get("dis")
                    d["mod"] = 2 if dis is not None and hedef is not None and dis > hedef else 1
            if d["durum"] != "bosta" and now - self.istek_ts > SON_S and not self.gonderiyor:
                self._olmadi("Araç yanıt vermedi")
        return acik

    def yaz(self) -> None:
        with self.kilit:
            d = {k: v for k, v in self.d.items() if v is not None}
        if d != self.yazilan:
            self.fb.put("klima", d)
            self.yazilan = d

    # ---- çıkışta hazır olsun
    def _oto_yaz(self, cikis: str, sonuc: str) -> None:
        self.oto_son = cikis
        self.d["oto"] = {"cikis": cikis, "sonuc": sonuc, "ts": int(time.time())}

    def yolda(self, now: float) -> bool:
        iz = [p for p in self.arac.iz if p[0] > now - 25 * 60]
        return bool(iz) and iz[-1][1] - iz[0][1] > 0.5

    def oto_bak(self, now: float) -> None:
        if now - self.a_ts >= 60:
            self.a, self.a_ts = ayar(self.fb.get("settings/klima")), now
        c = siradaki(self.a, datetime.fromtimestamp(now))
        if not c or c.isoformat() == self.oto_son or self.d["durum"] != "bosta":
            return
        a = self.a = ayar(self.fb.get("settings/klima"))              # son dakikada değişmiş olabilir
        if siradaki(a, datetime.fromtimestamp(now)) != c:
            return
        k, soc = c.isoformat(), self._soc()
        acik = self.oku(now)
        if acik is None and now < c.timestamp() - EN_AZ_S - 60:
            return                                                    # Togg'a ulaşılamadı: birazdan yeniden bak
        if acik:
            sonuc = "zaten_acik"
        elif self.yolda(now):
            sonuc = "yolda"
        elif soc is not None and soc < a["pl"]:
            sonuc = "batarya"
        else:
            m = kosul(self.hava(), a)
            sonuc = "basladi" if m else "gerekmedi"
        self._oto_yaz(k, sonuc)
        self.yaz()                                                    # önce yaz: servis yeniden başlasa da ikinci kez gitmesin
        log.info("Çıkışta hazır olsun %s: %s", k, sonuc)
        if sonuc == "basladi":
            self.iste(True, float(a["ih"] if m == 1 else a["sh"]), m, oto=k, now=now)
        elif sonuc == "batarya":
            self.ntfy.send("Klima açılmadı", f"Batarya %{soc:.0f}; ayarladığın en az %{a['pl']}.", tags="battery",
                           priority=3, open_tab="togg-klima", etiket="klima")

    # ---- döngü
    def tur(self, now: float) -> None:
        if self.arac.giris_bekle is None:
            self.oto_bak(now)
            sik = BEKLER_S if self.d["durum"] != "bosta" else ACIK_S if self.d["acik"] else BOS_S
            if now - self.okuma_ts >= sik:
                self.okuma_ts = now
                self.oku(now)
        self.yaz()

    def dongu(self) -> None:
        while True:                                                   # son otomatik çalışmayı bilmeden başlama
            try:
                eski = self.fb.get("klima") or {}
                break
            except Exception as e:
                log.warning("Klima kaydı okunamadı: %s", self.fb.redact(e))
                time.sleep(20)
        self.oto_son = (eski.get("oto") or {}).get("cikis")
        self.d.update({k: eski[k] for k in ("acik", "hedef", "mod", "bas", "ic", "dis", "zaman", "oto") if k in eski})
        while True:
            try:
                self.tur(time.time())
            except Exception as e:
                log.warning("Klima işlenemedi: %s", self.fb.redact(e))
            self.uyan.wait(BEKLER_S)
            self.uyan.clear()
