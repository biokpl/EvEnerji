"""Uzaktan klima testi (sahte araç):  python test_klima.py"""
import time
from datetime import datetime

from klima import EN_AZ_S, SON_S, Klima, ayar, kosul, siradaki
from test_collector import FakeFB, FakeNtfy, make, sign


class Arac:
    giris_bekle = None

    def __init__(self): self.son, self.iz = {"soc": 80, "dis": 5}, []


class Togg:
    def __init__(self): self.acik, self.hedef, self.giden, self.yanit, self.uyar = False, 21.0, [], "IN-PROGRESS", True

    def durum(self): return self.acik, self.hedef

    def olcum(self): return {"ic": 19.5, "dis": 5, "soc": 80, "zaman": "z"}

    def gonder(self, ac, hedef):
        self.giden.append((ac, hedef))
        if self.uyar and self.yanit != "FAILED":
            self.acik, self.hedef = ac, hedef
        return self.yanit


def kur(dis=5.0, **s):
    fb = FakeFB()
    fb.redact = str
    fb.put("settings/klima", {"gun": [1, 2, 3, 4, 5], "sa": "07:55", **s})
    return Klima(fb, FakeNtfy(), Arac(), Togg(), lambda: dis)


def bitir(k):
    for _ in range(200):
        if not k.gonderiyor:
            return
        time.sleep(0.01)
    raise AssertionError("gönderim bitmedi")


PZT = datetime(2027, 1, 4, 7, 46).timestamp()


def test_ayar_sinirlari():
    a = ayar({"is": 99, "ih": 24, "sa": "25:00", "gun": [1, 9, 3, 3], "pl": True, "dk": "10"})
    assert (a["is"], a["ih"], a["sa"], a["gun"], a["pl"], a["dk"]) == (12, 24, "07:55", [1, 3], 20, 10)
    assert ayar(None)["gun"] == []


def test_kosul():
    a = ayar(None)
    assert [kosul(x, a) for x in (11.9, 12, 28, 28.1)] == [1, 0, 0, 2]


def test_siradaki():
    a = ayar({"gun": [1], "sa": "07:55", "dk": 10})
    z = lambda s, d, g=4: datetime(2027, 1, g, s, d)
    assert siradaki(a, z(7, 44)) is None and siradaki(a, z(7, 45)) == z(7, 55)
    assert siradaki(a, z(7, 53)) is None and siradaki(a, z(7, 50, 5)) is None
    gece = ayar({"gun": [2], "sa": "00:05", "dk": 15})
    assert siradaki(gece, z(23, 52)) == z(0, 5, 5)


def test_oto_bir_kez_isitir():
    k = kur()
    k.tur(PZT); bitir(k); k.tur(PZT + 15); k.tur(PZT + 40)
    assert k.c.giden == [(True, 21.0)]
    d = k.fb.get("klima")
    assert d["acik"] and d["mod"] == 1 and d["durum"] == "bosta" and d["oto"]["sonuc"] == "acildi" and d["ic"] == 19.5
    assert not k.ntfy.sent
    y = Klima(k.fb, k.ntfy, k.arac, k.c, k.hava); y.c.acik = False       # servis yeniden başladı
    y.oto_son = k.fb.get("klima")["oto"]["cikis"]; y.tur(PZT + 120)
    assert len(k.c.giden) == 1


def test_oto_sogutur_ve_ilik_havada_calismaz():
    k = kur(33); k.tur(PZT); bitir(k)
    assert k.c.giden == [(True, 22.0)]
    k = kur(18); k.tur(PZT); k.tur(PZT + 30)
    assert not k.c.giden and k.fb.get("klima")["oto"]["sonuc"] == "gerekmedi" and not k.ntfy.sent


def test_gun_secilmediyse_calismaz():
    k = kur(gun=[]); k.tur(PZT)
    assert not k.c.giden
    k = kur(gun=[6, 7]); k.tur(PZT)
    assert not k.c.giden


def test_oto_batarya_acik_yolda():
    k = kur(); k.arac.son["soc"] = 15; k.tur(PZT)
    assert not k.c.giden and "Batarya %15" in k.ntfy.sent[0][1]
    k = kur(); k.c.acik = True; k.tur(PZT)
    assert not k.c.giden and k.fb.get("klima")["oto"]["sonuc"] == "zaten_acik"
    k = kur(); k.arac.iz = [[PZT - 900, 100, 80], [PZT - 300, 108, 78]]; k.tur(PZT)
    assert not k.c.giden and k.fb.get("klima")["oto"]["sonuc"] == "yolda"


def test_oto_red_bildirir():
    k = kur(); k.c.yanit = "FAILED"; k.tur(PZT); bitir(k); k.tur(PZT + 15)
    assert len(k.c.giden) == 1 and k.ntfy.sent[0][0] == "Klima açılmadı" and "07:55" in k.ntfy.sent[0][1]
    assert k.fb.get("klima")["oto"]["sonuc"] == "acilmadi" and k.fb.get("klima")["durum"] == "bosta"


def test_oto_yanitsiz_bildirir():
    k = kur(); k.c.uyar = False; k.tur(PZT); bitir(k)
    k.tur(PZT + 30); assert not k.ntfy.sent and k.d["durum"] == "aciliyor"
    k.tur(PZT + SON_S + 30); assert len(k.ntfy.sent) == 1 and len(k.c.giden) == 1


def test_oto_okunamazsa_bekler():
    k = kur()
    def yok(): raise OSError
    asil, k.c.durum = k.c.durum, yok
    k.tur(PZT); assert not k.c.giden and not k.oto_son
    k.c.durum = asil; k.tur(PZT + 20); bitir(k); assert len(k.c.giden) == 1


def test_elle_ac_kapat():
    k = kur(gun=[])
    assert k.komut("ac:24:1")["ok"]; bitir(k); k.tur(time.time() + 1)
    d = k.fb.get("klima"); assert d["acik"] and d["hedef"] == 24 and d["mod"] == 1 and d["bas"]
    assert k.komut("kapat")["ok"]; bitir(k); k.tur(time.time() + 1)
    d = k.fb.get("klima"); assert not d["acik"] and "bas" not in d and k.c.giden == [(True, 24.0), (False, 24.0)]


def test_kapanmazsa_soyler():
    k = kur(gun=[]); k.c.acik = True; k.tur(time.time()); k.c.uyar = False
    k.komut("kapat"); bitir(k); k.tur(time.time() + SON_S + 5)
    assert "kendiliğinden kapanır" in k.fb.get("klima")["not"] and k.fb.get("klima")["acik"] and not k.ntfy.sent


def test_gecersiz_istekler():
    k = kur()
    for x in ("ac:15:1", "ac:29:1", "ac:21", "ac:21:3", "ac:21:1;x", "", "on"):
        assert "ok" not in k.komut(x), x
    k.arac.son["soc"] = 12; assert "ok" not in k.komut("ac:21:1") and k.komut("kapat")["ok"]
    bitir(k); assert all(not a for a, _ in k.c.giden)


def test_gonderirken_gelen_istek_sirada():
    k = kur(gun=[]); asil = k.c.gonder
    k.c.gonder = lambda ac, h: (time.sleep(0.15), asil(ac, h))[1]
    k.komut("ac:21:1"); k.komut("ac:23:1"); k.komut("kapat"); bitir(k)
    assert k.c.giden == [(True, 21.0), (False, 21.0)]


def test_imzali_komut_toplayicidan_gecer():
    c, _ = make(); c.klima = kur(gun=[])
    c.fb.redact = str
    s = sign("klima", "ac:21:1"); c.komut_uygula("a", s, c.fb); bitir(c.klima)
    assert c.fb.get("command_results/a")["ok"] and c.klima.c.giden == [(True, 21.0)]
    c.komut_uygula("b", {**s, "action": "kapat"}, c.fb)
    assert not c.fb.get("command_results/b")["ok"] and len(c.klima.c.giden) == 1


def test_govde_bicimi():
    try:
        from togg_klima import durum_coz, komut_govde
    except ImportError:
        return
    assert komut_govde("V" * 17, True, 21).hex()[38:] == "1209080112050d0000a841"
    assert komut_govde("V" * 17, False, 21).hex()[38:] == "1209080012050d0000a841"
    assert durum_coz(bytes.fromhex("0a09080112050d0000a841")) == (True, 21.0)
    assert durum_coz(bytes.fromhex("0a0712050d00009841")) == (False, 19.0)


if __name__ == "__main__":
    for ad, f in list(globals().items()):
        if ad.startswith("test_"):
            f(); print("ok", ad)
