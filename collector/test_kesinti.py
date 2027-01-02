"""Şarj kesintisi testleri:  python test_kesinti.py"""
from concurrent.futures import Future
import time

import collector as C
from kesinti import KesintiTakip, sure_yaz
from meter import SessionTracker
from providers import Reading
from test_collector import make

T0 = 1_790_000_000


def kos(adimlar, bas=T0):
    """adimlar: (sn, watt | None=okunamadı | 'kapali', açılış kimliği?). 3 sn'de bir; olayları döndürür."""
    s, k, t, olay = SessionTracker({}), KesintiTakip({}), bas, []
    for a in adimlar:
        sn, w, boot = (*a, "a")[:3]
        if len(a) == 4:                    # Pi kapalı: hiç okuma yok
            t += sn
            continue
        for _ in range(sn // 3):
            ok, on, g = w is not None, w != "kapali", 0.0 if w == "kapali" else w
            s.update(t, g, 0.002 if g else 0)
            olay += k.update(t, ok, on, g, 230.0, s.active or s.st.get("son"), boot, t - 60 if boot == "b" else 0)
            t += 3
    return olay, k


def test_kesintisiz_sarj():
    assert kos([(30, 1), (3600, 1900), (3600, 1)])[0] == []


def test_kisa_kesinti_oturum_bitmeden():
    o, _ = kos([(600, 1900), (12, 0), (600, 1900)])
    assert len(o) == 1 and o[0][1]["sn"] == 12 and o[0][1]["tur"] == "akim" and o[0][1]["bas"] == T0 + 600


def test_uzun_kesinti_oturum_bitip_devam():
    o, k = kos([(600, 1900), (660, 0), (600, 1900), (90, 0), (600, 1900)])     # 11 dk (23.12.2026 akşamı) + 90 sn
    assert [x[1]["sn"] for x in o] == [660, 90] and k.st["ozet"]["n"] == 2 and k.st["ozet"]["sn"] == 750


def test_fis_cekilip_gidilince_kesinti_yok():
    assert kos([(600, 1900), (7200, 0), (600, 1900)])[0] == []


def test_tek_bozuk_okuma_ve_kisa_okuma_hatasi_sayilmaz():
    assert kos([(600, 1900), (3, 0), (300, 1900), (30, None), (300, 1900)])[0] == []


def test_priz_kayboldu():
    o, _ = kos([(600, 1900), (300, None), (30, 0), (600, 1900)])
    assert [x[0] for x in o] == ["okunamiyor", "kesinti"] and o[1][1]["tur"] == "okunamadi" and o[1][1]["sn"] == 330


def test_priz_kapatildi():
    assert kos([(600, 1900), (60, "kapali"), (600, 1900)])[0][0][1]["tur"] == "priz"


def test_evde_elektrik_kesildi():
    o, _ = kos([(600, 1900), (900, None, "a", "kapali"), (30, 0, "b"), (600, 1900, "b")])
    assert len(o) == 1 and o[0][1]["tur"] == "elektrik" and 800 <= o[0][1]["sn"] <= 903, o


def test_servis_yeniden_baslarsa_kesinti_degil():
    assert kos([(600, 1900), (120, None, "a", "kapali"), (600, 1900)])[0] == []


def test_arac_dolunca_sonraki_kisa_cekis_sayilmaz():
    k = KesintiTakip({})
    s = {"id": "x", "kwh": 5, "end": T0, "full": True}
    assert not [e for i in range(40) for e in k.update(T0 + i * 3, True, True, 0 if i < 20 else 1900, 230, s)]


def test_kayit_ve_bildirim_uctan_uca():
    c, plug = make()
    def hemen(f, *a, **kw):
        g = Future()
        g.set_result(f(*a, **kw))
        return g
    c.pool = type('Havuz', (), {'submit': staticmethod(hemen)})()
    t, real = time.time(), time.time
    try:
        for sn, w in [(900, 1900.0), (60, 0.0), (900, 1900.0), (15, 0.0), (900, 1900.0), (300, 0.0)]:
            for _ in range(sn // 3):
                plug.w = w
                C.time.time = lambda: t
                c.poll_once()
                t += 3
    finally:
        C.time.time = real
    s = next(iter(c.fb.data["sessions"]["togg"].values()))
    assert sorted(x["sn"] for x in s["kesinti"].values()) == [15, 60], s
    b = [x for x in c.ntfy.sent if "kesildi" in x[0]]
    assert len(b) == 2 and "1 dk akım" in b[0][1].replace("60 sn", "1 dk") and "2. kesinti" in b[1][1], b
    son = [x for x in c.ntfy.sent if "bitti" in x[0]][-1][1]
    assert "2 kesinti oldu" in son and "Araç dolmadı" in son, son


def test_sure():
    assert [sure_yaz(x) for x in (12, 89, 660, 4000)] == ["12 sn", "89 sn", "11 dk", "1 sa 7 dk"]


if __name__ == "__main__":
    import sys
    hata = 0
    for ad, f in list(globals().items()):
        if ad.startswith("test_") and callable(f):
            try:
                f(); print("tamam", ad)
            except Exception as e:
                hata += 1; print("HATA ", ad, type(e).__name__, str(e)[:300])
    sys.exit(bool(hata))
