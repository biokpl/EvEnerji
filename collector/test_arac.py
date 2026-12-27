"""Çalıştır: python test_arac.py (ya da pytest)"""
import os

from arac import ARALIK_S, SARJ_S, SIK_S, AracTakip, dis_kayit, lastik_sec, lastik_uyari, oturum_doldur, surus_noktasi, temizle, yol_ayrinti, yolculuk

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


def _yuru(okumalar, ev=()):
    d, yaz, biten = {}, [], []
    for i, o in enumerate(okumalar):
        y, d, b = surus_noktasi(d, o, i in ev)
        yaz += y
        biten += [b] if b else []
    return yaz, biten, d


def test_surus_noktalari():
    yaz, biten, d = _yuru([_o(1, 100, 1000), _o(2, 98, 1008), _o(3, 95, 1020), _o(4, 93, 1028), _o(5, 99, 1028)], ev={4})
    assert [y["odo"] for y in yaz] == [1020] and not biten      # evde şarj dışarıda sayılmaz
    assert d["kayit"]["odo"] == 1028


def test_disarida_hizli_sarj_kaydedilir():
    # 48'den 80'e, 10 dk arayla; son yavaşlama da sayılır, sonra yola çıkılır
    yaz, biten, d = _yuru([_o(0, 50, 1000), _o(600, 48, 1008), _o(1200, 62, 1008), _o(1800, 79, 1008), _o(2400, 80, 1008),
                           _o(3000, 79, 1012)])
    b, = biten
    assert (b["soc_a"], b["soc_b"], b["odo"], b["emin"]) == (48, 80, 1008, True) and b["kw"] > 60
    assert abs(b["kwh"] - 32 * .867 / .93) < .2
    assert yaz[0]["odo"] == 1008 and yaz[1]["dc"] and not yaz[1]["sor"] and not d["dc"]
    k = dis_kayit(b, {"public_tl": 12.5}, {})
    assert k["birim"] == 12.5 and k["ts"] == 1200000 and k["oto"]
    assert dis_kayit(b, {}, {"3000000": {"kwh": 30}}) is None   # kullanıcı zaten girmiş


def test_disarida_sarj_seyrek_veri():
    # istasyona 20 km kala ve şarjdan 10 km sonra veri geldi: aradaki yol geri eklenir
    _, (b,), _ = _yuru([_o(0, 30, 1000), _o(3600, 80, 1030), _o(4200, 78, 1038)])
    assert abs(b["kwh"] - (50 * .867 + 30 * .21) / .93) < .2 and b["emin"]


def test_disarida_sarj_sonra_evde_fise_takildi():
    _, (b,), d = _yuru([_o(0, 40, 1000), _o(600, 60, 1000), _o(4000, 70, 1000)], ev={2})
    assert b["soc_b"] == 60 and not d["dc"]


def test_yokus_asagi_ve_yavas_sarj():
    _, biten, _ = _yuru([_o(0, 50, 1000), _o(600, 53, 1012), _o(1200, 50, 1024)])
    assert biten == []
    yaz, (b,), _ = _yuru([_o(0, 50, 1000), _o(36000, 85, 1000), _o(37000, 83, 1008)])   # ≈3 kW: priz okunamamış olabilir
    assert not b["emin"] and dis_kayit(b, {}, {}) is None and yaz[-1]["sor"]


def test_yolculuk_surerken_ayni_kayit_buyur():
    y = lambda z, odo, km: {**_o(z, 80, odo), "yol": {"km": km, "dk": 10, "tuk": 20, "hiz": 30}}
    a = yolculuk(None, y(100, 1005.0, 5.0))
    assert a["id"] == "100" and a["bas"] == 1000
    b = yolculuk(a, y(700, 1015.02, 15.0))
    assert b["id"] == "100" and b["km"] == 15.0
    assert yolculuk(b, y(1300, 1015.02, 15.0)) is None          # park halinde: değişiklik yok
    c = yolculuk(b, y(9000, 1018.0, 3.0))
    assert c["id"] == "9000" and c["km"] == 3.0
    assert yolculuk(c, y(9600, 1018.2, 0.2)) is None            # çok kısa


def test_bozuk_veri_elenir():
    assert temizle({"zaman": "2026-12-12T08:48:02.347+00:00", "soc": 0, "odo": 5}) is None
    assert temizle({"zaman": None, "soc": 50, "odo": 5}) is None
    assert temizle({"zaman": "2026-12-12T08:48:02.347+00:00", "soc": 100, "odo": 4589.2})["zaman"] == 1797065282


def test_uykuda_lastik_son_gecerli_kalir():
    assert lastik_sec(None, [37, 38, 37, 38]) == [37, 38, 37, 38]
    assert lastik_sec([-0.1] * 4, [-0.1] * 4) is None
    assert lastik_sec([36, 36, 36, 36], [37, 38, 37, 38])[0] == 36


def test_yeni_yolda_eski_yolculuk_tekrar_yazilmaz():
    """2026-12-14 gerçek akış: dönüş yolunda araç sabahki 23,3 km'yi göndermeyi sürdürdü."""
    y = lambda z, odo, km, dk, tuk: {**_o(z, 80, odo), "yol": {"km": km, "dk": dk, "tuk": tuk, "hiz": 26}}
    a = yolculuk(None, y(100, 4612.5, 23.3, 51, 30))
    for i, odo in enumerate((4612.5, 4614.7, 4620.6, 4627.0, 4629.9)):
        assert yolculuk(a, y(1000 + i * 600, odo, 23.3, 52, 30)) is None
    b = yolculuk(a, y(9000, 4630.1, 17.57, 40, 25))
    assert b["id"] == "9000" and b["bas"] == 4612.53
    c = yolculuk(b, y(9900, 4630.5, 18.0, 41, 25))
    assert c["id"] == "9000" and c["km"] == 18.0


IZ_1912 = [[t * 60, km, soc] for t, km, soc in (
    (484, 4688.1, 64), (494, 4688.1, 64), (504, 4688.1, 63), (514, 4688.1, 62), (524, 4688.1, 62), (534, 4688.1, 62), (544, 4688.3, 61),
    (554, 4688.3, 60), (564, 4688.3, 58), (574, 4688.3, 58), (584, 4688.3, 56), (594, 4688.3, 56), (604, 4688.3, 55), (613, 4688.5, 54),
    (624, 4688.5, 54), (634, 4690.6, 53), (644, 4705.3, 50), (654, 4719.7, 48), (664, 4728.2, 46), (672, 4729.6, 46), (682, 4729.6, 46), (1023, 4729.6, 56))]


def test_yola_cikmadan_acik_kalan_arac():
    """19.12: araç park hâlinde 2 saat açık kaldı, yolculuk 161 dk ve 40 kWh/100 km geldi; kayıt varıştan 6 saat sonraydı."""
    a = yol_ayrinti({"km": 41.53, "dk": 161, "tuk": 40}, 4688.07, IZ_1912)
    assert 664 * 60 <= a["var"] <= 672 * 60 and a["cik"] == 624 * 60
    assert 110 <= a["dur_dk"] <= 130 and 16 < a["sur_tuk"] < 20


def test_olagan_yolda_yalniz_varis():
    iz = [[0, 100.0, 80], [600, 100.0, 80], [1200, 106.0, 78], [1800, 112.0, 76], [2400, 118.0, 74], [3000, 118.0, 74]]
    a = yol_ayrinti({"km": 18.0, "dk": 30, "tuk": 25}, 100.0, iz)
    assert a == {"var": 2400}
    assert yol_ayrinti({"km": 18.0, "dk": 30, "tuk": 25}, 100.0, []) == {}


def test_sarj_surerken_sik_okunur():
    """Karttaki yüzde araçtan gelir; şarj sürerken 10 dk geride kalmasın."""
    now = 1798225265
    class FB:
        def __init__(s, son, soc): s.d = {"devices": {"t": {"type": "ev_sarj"}}, "sessions/t": {"a": {"start": now - 15900, "kwh": 8.3, "odo": 4929, **son}}, "settings/soc/a": soc, "settings/car": CAR}
        def get(s, p, **k): return s.d.get(p)
        def put(s, p, v): s.d[p] = v
        patch = put
    def bekle(son, soc):
        a = AracTakip.__new__(AracTakip); a.fb, a.iz, a.iz_dosya = FB(son, soc), [], os.devnull
        return a.isle(_o(now - 40, 95, 4928.8), now)
    assert bekle({}, {"basla": 88}) == SARJ_S < ARALIK_S
    assert bekle({}, {}) in (SARJ_S, SIK_S)
    assert bekle({"end": now - 7200}, {"basla": 88, "bitis": 95}) == ARALIK_S


def test_internet_hatasinda_bir_dakikada_yeniden_denenir():
    """26.12 00:18: tek zaman aşımı yüzünden kart 15 dk eski yüzdede kaldı."""
    from arac import YENIDEN_KEZ, YENIDEN_S
    from trumore import Gecici
    class T:
        dosya = __file__
        def ham(s): raise Gecici("veri: ReadTimeout")
    a = AracTakip(None, None, istemci=T())
    assert [a.tur() for _ in range(YENIDEN_KEZ + 1)] == [YENIDEN_S] * YENIDEN_KEZ + [ARALIK_S]
    import arac
    eski = arac.ayikla, arac.temizle
    try:
        arac.ayikla, arac.temizle = (lambda h: h), (lambda o: o)
        a.t.ham = lambda: {"soc": 99}
        a.isle = lambda o, now: ARALIK_S
        assert a.tur() == ARALIK_S and a.hata_say == 0
    finally:
        arac.ayikla, arac.temizle = eski


def _lastik(olcumler, durum=None):
    uyari = []
    for L in olcumler:
        durum, y = lastik_uyari(L, durum)
        uyari.append(y)
    return uyari


def test_inen_lastik_ikinci_olcumde_bir_kez_uyarir():
    n, d = [36.8] * 4, [36.8, 33, 36.8, 36.8]
    assert _lastik([n, d, d, d, d]) == [[], [], [1], [], []]
    assert _lastik([n, d, n, d, n]) == [[]] * 5                       # tek ölçümlük sapma uyarmaz
    assert _lastik([d, None, None, d]) == [[], [], [], [1]]           # araya uyku girse de unutulmaz
    assert _lastik([d, d, n, d, d]) == [[], [1], [], [], [1]]         # şişirildikten sonra yeniden inerse yine uyarır


def test_lastik_sinirda_oynarsa_yeniden_uyarmaz():
    a, b = [36.8, 33.8, 36.8, 36.8], [36.8, 34.2, 36.8, 36.8]
    assert sum(len(y) for y in _lastik([a, a] + [b, a] * 10)) == 1


def test_isinma_soguma_uyarmaz_hepsi_inerse_uyarir():
    assert not any(_lastik([[x, x + .5, x, x - .5] for x in (36, 38, 40, 41, 37, 34, 33.5)]))
    assert _lastik([[31, 31.5, 33, 33]] * 2) == [[], [0, 1]]


def test_tamamen_inmis_lastik_uyku_sanilmaz():
    from trumore import ayikla
    t = lambda *k: ayikla({"telemetry": {"tirePressure": {"content": {a: {a + "Value": x} for a, x in
                           zip(("frontLeft", "frontRight", "rearLeft", "rearRight"), k)}}}})["lastik"]
    assert t(-1, -1, -1, -1) is None and t(254, 254, -1, 254) is None and t(0, 0, 0, 0) is None
    assert t(254, 0, 254, 254) == [36.8, 0.0, 36.8, 36.8]
    assert lastik_sec([36.8, 0.0, 36.8, 36.8], [36.8] * 4)[1] == 0
    assert _lastik([[36.8, 0.0, 36.8, 36.8]] * 2) == [[], [1]]


def test_lastik_bildirimi_uctan_uca():
    class F:
        def __init__(self): self.d = {}
        def get(self, y, **k): return self.d.get(y)
        def put(self, y, v): self.d[y] = v
        def patch(self, y, v): self.d.setdefault(y, {}).update(v)
    class N:
        def __init__(self): self.g = []
        def send(self, b, m, **k): self.g.append((b, m, k))
    f, n = F(), N()
    a = AracTakip(f, n, istemci=object())
    a.iz_dosya = os.devnull
    z = 1798397707
    oku = lambda i, L: a.isle({**_o(z + i * 600, 80, 4928.8), "lastik": L}, z + i * 600 + 20)
    oku(0, [36.8] * 4); oku(1, [36.8, 36.8, 31.2, 36.8]); oku(1, [36.8, 36.8, 31.2, 36.8])
    assert not n.g                                                    # aynı ölçüm iki kez okundu
    oku(2, None); oku(3, [36.8, 36.8, 30.9, 36.8]); oku(4, [36.8, 36.8, 30.8, 36.8])
    assert len(n.g) == 1 and n.g[0][1] == "Arka sol 31 psi (2,1 bar). Diğerleri 37 psi (2,5 bar). Yola çıkmadan kontrol et."
    assert f.d["arac"]["lastik"][2] == 30.8


if __name__ == "__main__":
    for ad, f in list(globals().items()):
        if ad.startswith("test_"):
            f()
            print("geçti", ad)


def test_eski_yolculuk_suresi_degisip_gelirse_yazilmaz():
    """15.12: sabahki 21,1 km (36 dk) öğlen yeni yolculuk başlarken 40 dk olarak yeniden geldi, ikinci kayıt açıldı."""
    y = lambda z, odo, km, dk, tuk: {**_o(z, 80, odo), "yol": {"km": km, "dk": dk, "tuk": tuk, "hiz": 34}}
    a = yolculuk(None, y(100, 4651.6, 21.1, 36, 26))
    assert yolculuk(a, y(5000, 4656.4, 21.1, 40, 26)) is None
    b = yolculuk(a, y(9000, 4687.9, 36.27, 57, 21))
    assert b and b["id"] != a["id"] and abs(b["bas"] - 4651.63) < 0.01
