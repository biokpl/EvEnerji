import hava
from hava import HavaSimdi, coz


def yanit(**k):
    return {"current": {"temperature_2m": 9.1, "rain": 0.0, "showers": 0.0, "weather_code": 3, "wind_speed_10m": 20.0, **k}}


def test_kuru_yagmur_ve_islak_zemin():
    a = coz(yanit(), 1000, None)
    assert a["yagmur"] is False and "islak" not in a and a["ruz"] == 20
    b = coz(yanit(rain=0.3, showers=0.2, weather_code=61), 2000, a)
    assert b["yagmur"] is True and b["mm"] == 0.5 and b["islak"] == 2000
    c = coz(yanit(), 2600, b)
    assert c["yagmur"] is False and c["islak"] == 2000
    assert coz(yanit(weather_code=51), 1, None)["yagmur"] is True      # çisenti: miktar 0 yazabilir


def test_kar():
    k = coz(yanit(weather_code=73, snowfall=0.35, snow_depth=0.04), 1, None)
    assert k["kar"] is True and k["yagmur"] is False and k["kar_cm"] == 0.35 and k["yerde"] == 0.04 and "islak" not in k
    assert coz(yanit(weather_code=85), 1, None)["kar"] is True                       # miktar henüz 0 yazsa da
    sulu = coz(yanit(weather_code=61, rain=0.2, snowfall=0.1), 1, None)
    assert sulu["kar"] is True and sulu["yagmur"] is True                            # sulu kar: ikisi birden
    d = coz(yanit(snow_depth=None), 1, None)
    assert d["kar"] is False and d["yerde"] == 0                                     # bilgi yoksa kar yok
    assert coz(yanit(snow_depth=0.06), 1, k)["yerde"] == 0.06                        # yağış dursa da yerde kalır


def test_hata_eski_veriyi_bozmaz_ve_erken_yeniden_dener():
    class R:
        def raise_for_status(self): pass
        def json(self): return {"error": True}
    asil = hava.requests.get
    try:
        hava.requests.get = lambda *a, **k: R()
        h = HavaSimdi({"ts": 5, "yagmur": True}); h.t = 10_000
        h.oku()
        assert h.son == {"ts": 5, "yagmur": True}
        assert 10_000 - h.t == hava.ARALIK_S - 120
        hava.requests.get = lambda *a, **k: type("R2", (R,), {"json": lambda s: yanit(rain=1.0, weather_code=63)})()
        h.tazele(h.t + hava.ARALIK_S); h.calisan.join(5)
        assert h.son["mm"] == 1.0 and h.son["yagmur"] is True
        once = h.calisan; h.tazele(h.t + 5); assert h.calisan is once     # süre dolmadan yeniden okumaz
    finally:
        hava.requests.get = asil
