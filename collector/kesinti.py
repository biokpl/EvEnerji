"""Araç şarj olurken akımın kesildiği anları bulur (saf mantık, test edilebilir).

Araç, akım bir an bile kesilse şarjı yeniden başlatmak için saniyeler harcar; bu yüzden çok kısa şebeke kesintileri de
prizde "güç sıfıra düştü, sonra geri geldi" diye görünür. Türler:
  akim      : priz çalışıyor ama araç çekmiyor (araç/şarj cihazı durdurdu, fiş çekildi ya da çok kısa elektrik kesintisi)
  priz      : priz kapalı
  okunamadi : prize ulaşılamadı (elektrik ya da Wi-Fi kesintisi)
  elektrik  : Pi de yeniden açıldı (evde elektrik gitti ya da Pi yeniden başlatıldı)
Şarj geri gelmezse kesinti sayılmaz: o, şarjın bitişidir.
"""
from __future__ import annotations

import os
import time

from meter import SESSION_END_W, SESSION_MIN_KWH, SESSION_RESUME_S, SESSION_START_W

EN_AZ_S = 5            # bundan kısası tek bozuk okumadır; araç bu kadar çabuk yeniden başlayamaz
OKUMA_YOK_S = 60       # priz bu kadar okunamazsa kesinti sayılır (tek tük okuma hatası olağan)
OKUMA_UYAR_S = 120     # bu kadar okunamazsa beklemeden haber verilir


def acilis() -> tuple[str | None, float, bool]:
    """(açılış kimliği, açılış zamanı, saat doğru mu). Pi'nin saati açılışta internetten ayarlanana kadar yanlıştır."""
    try:
        with open("/proc/sys/kernel/random/boot_id", encoding="ascii") as f:
            kimlik = f.read().strip()
        with open("/proc/uptime", encoding="ascii") as f:
            sure = float(f.read().split()[0])
    except (OSError, ValueError):
        return None, 0.0, True
    return kimlik, time.time() - sure, sure > 300 or os.path.exists("/run/systemd/timesync/synchronized")


class KesintiTakip:
    def __init__(self, state: dict):
        self.st = state
        for k in ("acik", "son_ts", "boot", "hi", "okuma", "uyardi", "ozet"):
            self.st.setdefault(k, None)

    def update(self, ts: float, ok: bool, on, w, v, sess: dict | None,
               boot: str | None = None, boot_ts: float = 0.0, saat_ok: bool = True) -> list[tuple[str, dict]]:
        """sess: süren oturum ya da az önce biten (yeniden başlayabilir). Olaylar:
        ("kesinti", {sid, bas, bit, sn, tur, v}) akım geri geldi · ("okunamiyor", {bas}) priz şarj sürerken kayboldu."""
        st = self.st
        if not saat_ok:
            return []
        onceki, yeni_acilis = st["son_ts"], bool(boot and st["boot"] and boot != st["boot"])
        st["son_ts"], st["boot"] = ts, boot or st["boot"]
        if sess is None:
            st["acik"] = st["hi"] = st["okuma"] = st["uyardi"] = None
            return []
        if st["acik"] and st["acik"]["sid"] != sess["id"]:
            st["acik"] = None
        surer = not sess.get("end")
        if not surer and (sess.get("full") or ts - sess["end"] > SESSION_RESUME_S + 30):
            st["acik"] = None                       # araç doldu ya da şarj bitti: kesinti değil
            return []
        sayilir = surer and (sess.get("kwh") or 0) >= SESSION_MIN_KWH
        if yeni_acilis and sayilir and onceki:
            st["acik"] = {"sid": sess["id"], "bas": (st["acik"] or {}).get("bas", onceki), "tur": "elektrik", "v": None}
            st["okuma"] = st["hi"] = None
        if not ok or w is None:
            st["hi"] = None
            st["okuma"] = st["okuma"] or ts
            if sayilir and not st["uyardi"] and not st["acik"] and ts - st["okuma"] >= OKUMA_UYAR_S:
                st["uyardi"] = True
                return [("okunamiyor", {"bas": int(st["okuma"])})]
            return []
        if st["okuma"]:
            if sayilir and not st["acik"] and ts - st["okuma"] >= OKUMA_YOK_S:
                st["acik"] = {"sid": sess["id"], "bas": st["okuma"], "tur": "okunamadi", "v": None}
            st["okuma"] = st["uyardi"] = None
        a = st["acik"]
        if w < SESSION_END_W:
            st["hi"] = None
            if a is None and sayilir:
                a = st["acik"] = {"sid": sess["id"], "bas": ts, "tur": "akim", "v": None}
            if a:
                if on is False and a["tur"] == "akim":
                    a["tur"] = "priz"
                if v:
                    a["v"] = min(v, a["v"] or v)
        elif w >= SESSION_START_W:
            if st["hi"] is None:
                st["hi"] = ts
            elif a:
                bit = st["hi"]
                if a["tur"] == "elektrik" and a["bas"] < boot_ts < bit:
                    bit = boot_ts                   # elektrik geldiğinde Pi de priz de açılır; Pi okumaya daha geç başlar
                st["acik"] = None
                sn = round(bit - a["bas"])
                if sn >= EN_AZ_S:
                    o = st["ozet"] if (st["ozet"] or {}).get("sid") == a["sid"] else {"sid": a["sid"], "n": 0, "sn": 0}
                    st["ozet"] = {**o, "n": o["n"] + 1, "sn": o["sn"] + sn}
                    return [("kesinti", {"sid": a["sid"], "bas": int(a["bas"]), "bit": int(bit), "sn": sn, "tur": a["tur"],
                                         "v": a["v"] and round(a["v"], 1)})]
        return []

    def ozet(self, sid: str) -> dict:
        o = self.st["ozet"]
        return o if o and o["sid"] == sid else {"sid": sid, "n": 0, "sn": 0}


def sure_yaz(sn: float) -> str:
    sn = round(sn)
    if sn < 90:
        return f"{sn} sn"
    dk = round(sn / 60)
    return f"{dk} dk" if dk < 60 else f"{dk // 60} sa {dk % 60} dk"


NEDEN = {"akim": "Priz açıktı ama araca akım gitmedi.", "priz": "Priz kapanmıştı.",
         "okunamadi": "Prize ulaşılamadı: elektrik ya da Wi-Fi kesilmiş olabilir.",
         "elektrik": "Raspberry Pi de kapanmıştı: evde elektrik kesilmiş olabilir."}
