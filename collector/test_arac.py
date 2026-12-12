"""Çalıştır: python test_arac.py (ya da pytest)"""
from arac import oturum_doldur, surus_noktasi, temizle

CAR = {"battery_kwh": 89.6, "efficiency": 0.87, "hedef_yuzde": 100}


def _o(z, soc, odo):
    return {"zaman": z, "soc": soc, "odo": odo}


def test_basla_sarj_surerken_eklenen_dusulur():
    s = {"start": 1000, "kwh": 10.3, "active": True}
    soc, otu, b = oturum_doldur(s, {}, _o(19000, 69, 4589.2), CAR, 19000)
    assert soc["basla"] == 59 and otu["odo"] == 4589 and not b


def test_basla_taze_veri_beklenir_sonra_eldekiyle_yetinilir():
    s = {"start": 10000, "kwh": 0.1}
    assert oturum_doldur(s, {}, _o(9000, 59, 4589), CAR, 10300) == ({}, {}, True)
    soc, otu, b = oturum_doldur(s, {}, _o(9000, 59, 4589), CAR, 13000)
    assert soc["basla"] == 59 and otu["odo"] == 4589 and not b


def test_kullanici_girdisine_dokunulmaz():
    s = {"start": 1000, "end": 9000, "kwh": 30, "odo": 4500}
    assert oturum_doldur(s, {"basla": 50, "bitis": 80}, _o(9500, 85, 4500), CAR, 9600) == ({}, {}, False)


def test_bitis_gercek_yuzde():
    s = {"start": 1000, "end": 60000, "kwh": 35, "odo": 4589, "full": False}
    soc, otu, b = oturum_doldur(s, {"basla": 59}, _o(60300, 100, 4589.2), CAR, 60400)
    assert soc["bitis"] == 100 and otu["full"] is True and not b
    soc, otu, _ = oturum_doldur({**s, "full": True}, {"basla": 59}, _o(60300, 93, 4589), CAR, 60400)
    assert soc["bitis"] == 93 and otu["full"] is False


def test_bitis_yola_cikildiysa_geri_alinir():
    s = {"start": 1000, "end": 60000, "kwh": 27, "odo": 4529}
    soc, _, _ = oturum_doldur(s, {"basla": 43}, _o(60900, 68, 4537), CAR, 61000)
    assert soc["bitis"] == 70
    soc, _, _ = oturum_doldur(s, {"basla": 43}, _o(69000, 60, 4569), CAR, 70000)
    assert "bitis" not in soc                       # çok yol yapılmış: uydurma


def test_surus_noktalari():
    ilk = surus_noktasi({}, _o(1, 100, 1000), False)
    assert ilk[0] == []
    d = ilk[1]
    yaz, d = surus_noktasi(d, _o(2, 98, 1008), False)
    assert yaz == []
    yaz, d = surus_noktasi(d, _o(3, 95, 1020), False)
    assert len(yaz) == 1 and yaz[0]["odo"] == 1020
    yaz, d = surus_noktasi(d, _o(4, 93, 1028), False)
    yaz, d = surus_noktasi(d, _o(5, 110 - 50, 1028), True)      # evde şarj: nokta yazılmaz
    assert yaz == [] and d["kayit"]["odo"] == 1028


def test_disarida_sarj_dc_isaretlenir():
    _, d = surus_noktasi({}, _o(1, 50, 1000), False)
    _, d = surus_noktasi(d, _o(2, 48, 1008), False)
    yaz, d = surus_noktasi(d, _o(3, 60, 1008), False)
    assert yaz == [_o(2, 48, 1008)] and d["dc"]
    yaz, d = surus_noktasi(d, _o(4, 80, 1008), False)
    assert yaz == []
    yaz, d = surus_noktasi(d, _o(5, 80, 1010), False)
    assert yaz[0]["dc"] and yaz[0]["soc"] == 80 and not d["dc"]


def test_bozuk_veri_elenir():
    assert temizle({"zaman": "2026-12-12T08:48:02.347+00:00", "soc": 0, "odo": 5}) is None
    assert temizle({"zaman": None, "soc": 50, "odo": 5}) is None
    assert temizle({"zaman": "2026-12-12T08:48:02.347+00:00", "soc": 100, "odo": 4589.2})["zaman"] == 1797065282


if __name__ == "__main__":
    for ad, f in list(globals().items()):
        if ad.startswith("test_"):
            f()
            print("geçti", ad)
