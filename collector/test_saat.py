"""Saatteki sarıcı kartının kapısı:  python test_saat.py"""
import time

import collector as C
from providers import Reading
from test_collector import make, sign

K = b"saat-anahtari"


def kur(**w):
    c, plug = make()
    c.cfg["saat_anahtar"] = K.decode()
    c.fb.root = c.fb.auth = None
    c.winder = {"online": True, "ts": time.time(), "state": "sarili", "mm": 0, "inis": 5550, "bilinir": True, "hata": "", **w}
    c.fb.data["winder"] = {"state": c.winder}
    veri = c.fb

    class FB2:
        def __init__(self, *a): pass     # yeni açılan oturumlar da sahte veritabanına gitsin
        get = staticmethod(veri.get); put = staticmethod(veri.put)
    C.FB = FB2
    c.sarj_prizi = lambda *a: True
    return c, plug


def test_durum():
    c, _ = kur()
    kod, s = c.saat_istegi(sign("sarici", "durum", K))
    assert kod == 200 and s["online"] and s["inis"] == 5550 and s["sarj"] is False, s


def test_indir_cihaza_gider():
    c, _ = kur()
    assert c.saat_istegi(sign("sarici", "indir", K))[1]["ok"] and c.fb.data["winder"]["cmd"]["c"] == "indir"


def test_yanlis_imza_tekrar_ve_baska_komut_red():
    c, _ = kur()
    s = sign("sarici", "topla", K)
    assert c.saat_istegi(s)[0] == 200 and c.saat_istegi(s)[0] == 403
    for x in (sign("sarici", "indir", b"baska"), sign("sarici", "indir"), sign("togg", "on", K), sign("pi", "kapat", K),
              sign("sarici", "makara_bos", K), {}, None, [1], {"device": 1}):
        assert c.saat_istegi(x)[0] == 403, x


def test_eski_istek_red():
    c, _ = kur()
    s = sign("sarici", "indir", K); gercek = time.time
    try:
        C.time.time = lambda: gercek() + 200
        assert c.saat_istegi(s)[0] == 403
    finally:
        C.time.time = gercek


def test_anahtar_yoksa_kapali():
    c, _ = kur(); c.cfg["saat_anahtar"] = ""
    assert c.saat_istegi(sign("sarici", "durum", b""))[0] == 403


def test_sarjda_hareket_yok_ama_dur_var():
    c, _ = kur()
    c.live["togg"] = Reading(ok=True, on=True, w=1900.0, v=230.0, a=8.0)
    r = c.saat_istegi(sign("sarici", "indir", K))[1]
    assert not r["ok"] and "Şarj" in r["msg"] and "cmd" not in c.fb.data["winder"]
    assert c.saat_istegi(sign("sarici", "durum", K))[1]["sarj"] is True
    assert c.saat_istegi(sign("sarici", "dur", K))[1]["ok"]


def test_eski_haber_cevrimdisi():
    c, _ = kur(ts=time.time() - 500)
    assert c.saat_istegi(sign("sarici", "durum", K))[1]["online"] is False


def test_internet_yolu():
    c, _ = kur()
    s = sign("sarici", "topla", K)
    c.saat_internet_istegi(s, c.fb, "kutu")
    assert c.fb.data["winder"]["cmd"]["c"] == "topla" and c.fb.data["saat"]["kutu"]["cevap"]["nonce"] == s["nonce"] and c.saat_kira > time.time()


def test_internet_eski_ve_sahte_istek_islemez():
    c, _ = kur(); gercek = time.time
    s = sign("sarici", "topla", K)
    try:
        C.time.time = lambda: gercek() + 20                 # Pi 20 sn sonra yeniden açıldı: eski komut akışta duruyor
        c.saat_internet_istegi(s, c.fb, "kutu")
    finally:
        C.time.time = gercek
    for x in (sign("sarici", "topla", b"x"), sign("pi", "kapat", K), {}, {"ts": "a"}):
        c.saat_internet_istegi(x, c.fb, "kutu")
    assert "cmd" not in c.fb.data["winder"] and "saat" not in c.fb.data and c.saat_kira == 0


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
