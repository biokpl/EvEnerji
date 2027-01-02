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
    assert coz(yanit(weather_code=73), 1, None)["yagmur"] is False     # kar yağmur değil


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
