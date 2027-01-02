"""Ev Enerji toplayıcı servisi (Raspberry Pi, systemd: ev-enerji).

Döngü (poll_seconds, varsayılan 3 sn; prizler aynı anda okunur):
  - kayıtlı her cihazı okur, enerjiyi biriktirir, araç şarj oturumlarını ayırır
  - canlı değerleri Firebase'e yazar; dakikada bir saat/gün/ay toplamlarını yazar
  - uygulamadan gelen imzalı komutları uygular (priz aç/kapa, kablo sarıcı)
  - limit / şarj / güvenlik bildirimlerini uygulama içi bildirimle (Web Push) gönderir

Firebase düzeni (base_path altında):
  devices/{id}        uygulamanın düzenlediği meta (ad, tür, oda, ikon, renk, enabled)
  live/{id}           anlık w, v, a, on, ts, ok
  hours/{id}/{gün}    24 elemanlı kWh dizisi
  days/{id}/{gün}     kWh
  months/{id}/{yyyy-mm}  kWh
  sessions/{id}/{oturum}  araç şarj oturumları
  settings/...        tarife, faturalar, uyarı eşikleri (uygulama yazar)
  commands/{push}     imzalı komutlar (Pi uygular ve siler)
  winder/state|cmd    kablo çekici (ESP32-C3) durumu ve komutu {c, v, ts}
  klima               Togg kliması (klima.py)
  discovered/{id}     Tuya bulutunda bulunan ama henüz eklenmemiş prizler
  status              servis kalp atışı
"""
from __future__ import annotations

import collections
import hashlib
import hmac
import json
import logging
import os
import queue
import re
import secrets
import signal
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import date, datetime, timedelta
from pathlib import Path

import requests

from arac import AracTakip
from hava import HavaSimdi
from fb import FB
from klima import Klima
from kesinti import NEDEN, KesintiTakip, acilis, sure_yaz
from meter import JOB_END_S, JOB_RUN_W, DeviceMeter, JobTracker, SessionTracker, day_key, dolu_mu, merge_months, next_wait
from notify import Notifier
from providers import Reading, make_provider
from tariff import Tarife, ay_maliyeti, asim_metni, birim_fiyat, onceki_son_aylar, sktt_ayi_mi, gunluk_butce, yil_durumu, yil_sonu_tahmini

HERE = Path(__file__).resolve().parent
CFG_FILE = HERE / "config.json"
LOCAL_FILE = HERE / "devices_local.json"
STATE_FILE = HERE / "state.json"
PRIZ_KOMUT_S = 30     # bundan geç ulaşan aç/kapa uygulanmaz: kullanıcı çoktan vazgeçmiştir
OKUMA_SINIR_S = 3.5   # yavaş yanıt veren priz bütün turu bekletmesin
WATCHDOG_S = 600   # ağdaki priz bu kadar süre bozuk yanıt verirse servis yeniden başlar

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s",
                    handlers=[logging.StreamHandler(sys.stdout)])
log = logging.getLogger("collector")

WINDER_BLOCKS_CHARGE = {"sarili", "sariyor", "aciliyor", "hata"}
# Kablo çekici komutları (ESP32 winder/cmd {c, v, ts} okur); hareket ettirenler şarj sürerken reddedilir
WINDER_CMDS = {"indir", "topla", "dur", "asagi", "yukari", "inis", "burasi_park", "sarim_gevset", "sarim_sar",
               "catal", "catal_tur", "catal_orta", "catal_yon", "catal_bas", "catal_tur0", "catal_son", "catal_ilk", "catal_kay", "catal_kol", "makara_bos"}   # 72 sarım yardımcısı (yalnız servo, makara dönmez)
WINDER_MOVES = {"indir", "topla", "asagi", "yukari", "sarim_gevset", "sarim_sar"}
OTO_KAPAT_W = 40          # iş bittikten sonra bu gücün altındaysa priz kapatılabilir (Bambu bekleme ~15 W)
SAAT_ISTEK_S = 15         # saatten internetle gelen istek en çok bu kadar eski olabilir
HAVA_SIMDI = "https://api.open-meteo.com/v1/forecast?latitude=41.01&longitude=28.97&current=temperature_2m"
LAN_PORT = 8099           # ev ağı "prizi aç" kapısı (yalnız açar, asla kapatmaz)


def load_json(p: Path, default):
    """Dosya bozuksa (ör. elektrik kesilirken yazılıyordu) bir önceki sağlam kopyası (.bak) okunur."""
    for q in (p, p.with_name(p.name + ".bak")):
        try:
            return json.loads(q.read_text(encoding="utf-8"))
        except FileNotFoundError:
            continue
        except (ValueError, UnicodeDecodeError) as e:
            logging.getLogger("collector").warning("%s bozuk (%s); yedeği deneniyor", q.name, e)
    return default


def save_json(p: Path, data) -> None:
    """Elektrik kesintisine dayanıklı yazma: önce geçici dosya diske tam yazılır (fsync),
    eski sağlam kopya .bak olarak saklanır, sonra yerine konur."""
    tmp = p.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(data, ensure_ascii=False))
        f.flush()
        os.fsync(f.fileno())
    if p.exists():
        os.replace(p, p.with_name(p.name + ".bak"))
    os.replace(tmp, p)
    if hasattr(os, "O_DIRECTORY"):
        fd = os.open(p.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def fmt_tl(x: float) -> str:
    s = f"{x:,.0f}".replace(",", ".")
    return f"{s} ₺"


def fmt_kwh(x: float) -> str:
    return f"{x:.1f}".replace(".", ",") + " kWh"


def sd_notify(msg: str) -> None:
    """systemd'ye durum bildirir (WatchdogSec): döngü takılırsa systemd servisi yeniden başlatır."""
    addr = os.environ.get("NOTIFY_SOCKET")
    if not addr:
        return
    if addr.startswith("@"):
        addr = chr(0) + addr[1:]
    try:
        import socket
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sk:
            sk.connect(addr)
            sk.sendall(msg.encode())
    except OSError as e:
        log.warning("systemd bildirimi gönderilemedi: %s", e)


class Collector:
    def __init__(self):
        self.cfg = load_json(CFG_FILE, None)
        if not self.cfg:
            sys.exit(f"{CFG_FILE} yok: config.example.json'u kopyalayıp doldur.")
        self.fb = FB(self.cfg["firebase_url"], self.cfg.get("base_path", ""),
                     self.cfg.get("firebase_secret", ""))
        self.ntfy = Notifier(self.fb, self.cfg.get("app_url", ""))       # adı eski; artık uygulama içi bildirim
        self.poll = float(self.cfg.get("poll_seconds", 3))
        self.pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="oku")
        self.flush_every = float(self.cfg.get("flush_seconds", 60))
        self.secret = (self.cfg.get("control_secret") or "").encode()
        self.state = load_json(STATE_FILE, {})
        self.state.setdefault("meters", {})
        self.state.setdefault("alerts", {})
        self.state.setdefault("hi_amp_since", {})
        self.state.setdefault("oto_kapat", {})      # cihaz -> {"zaman": ts}: iş bitince bu zamanda kapat
        self.state.setdefault("kesinti", {})        # araç şarjında akım kesintileri (kesinti.py)
        self.kesinti: dict[str, KesintiTakip] = {}
        self.lan_q: queue.Queue = queue.Queue()
        self.saat_kilit, self.saat_durum, self.saat_fb = threading.Lock(), (0.0, {}), None
        self.saat_kira, self.saat_uyan = 0.0, threading.Event()
        self.meta: dict = {}
        self.providers: dict = {}
        # sağlayıcılar arası ortak nesneler; save_cfg: yenilenen eWeLink jetonunu config.json'a yazar
        self.shared: dict = {"save_cfg": self.save_cfg}
        self.meters: dict[str, DeviceMeter] = {}
        self.sessions: dict[str, SessionTracker] = {}
        self.jobs: dict[str, JobTracker] = {}   # prizlerde "iş bitti" algılama
        self.settings: dict = {}
        self.winder: dict = {}
        self.komut_kilit = threading.Lock()
        self.komut_yerel = threading.local()
        self.komut_islenen = collections.deque(maxlen=200)
        self.komut_havuz = ThreadPoolExecutor(max_workers=2, thread_name_prefix="komut")
        self.priz_kilit: dict[str, threading.Lock] = collections.defaultdict(threading.Lock)
        self.son_istek: dict[str, int] = {}              # priz -> en yeni aç/kapa isteğinin zamanı (ms)
        self.son_anahtar: dict[str, tuple[float, Reading]] = {}   # priz -> (ne zaman anahtarlandı, o andaki durum)
        self.okunan: dict = {}                            # priz -> (başlama, süren okuma)
        self.live: dict[str, Reading] = {}
        self.live_ts: dict[str, float] = {}
        self.used_nonces: dict[str, float] = {}
        # ayrı bağlantı: kendi iş parçacığında çalışır
        self.bitis_bekleyen: set[str] = set()      # bildirimi aracın yüzdesini bekleyen şarjlar
        self.arac = AracTakip(FB(self.cfg["firebase_url"], self.cfg.get("base_path", ""), self.cfg.get("firebase_secret", "")),
                              self.ntfy)
        self.klima = self.klima_kur()
        self.hava = HavaSimdi(self.state.get("hava"))
        self.t_flush = self.t_meta = self.t_cmd = self.t_disc = 0.0
        self.running = True

    def klima_kur(self):
        """Togg istemcisi depoda yoktur; dosya yoksa yalnız klima çalışmaz."""
        try:
            from togg_klima import KlimaIstemci
        except ImportError:
            log.warning("togg_klima.py yok: uzaktan klima kapalı")
            return None
        fb = FB(self.cfg["firebase_url"], self.cfg.get("base_path", ""), self.cfg.get("firebase_secret", ""))

        def hava() -> float:
            try:
                r = requests.get(HAVA_SIMDI, timeout=15)
                return float(r.json()["current"]["temperature_2m"])
            except (requests.RequestException, KeyError, TypeError, ValueError):
                return float(self.arac.son["dis"])          # hava servisi yoksa aracın son ölçümü
        return Klima(fb, self.ntfy, self.arac, KlimaIstemci(lambda: self.arac.t), hava)

    def restore_meter(self, did: str):
        """Pi hafızasında (state.json) bu cihaz yoksa — yeni cihaz ya da hafıza kaybolmuş — bu ayın ve
        geçen ayın günlük toplamlarını Firebase'den geri yükler. Yoksa ay toplamı sıfırdan hesaplanıp
        Firebase'deki doğru değerin üstüne yazılırdı."""
        eski = self.fb.get(f"days/{did}") or {}
        bu = date.today()
        aylar = {bu.strftime("%Y-%m"), (bu.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")}
        gunler = {k: float(v) for k, v in eski.items() if k[:7] in aylar and isinstance(v, (int, float))}
        self.state["meters"][did] = {"last_ts": None, "last_w": None, "hours": {}, "days": gunler}
        if gunler:
            log.warning("%s: Pi hafızasında yoktu; %d günlük toplam Firebase'den geri yüklendi", did, len(gunler))

    def save_cfg(self):
        tmp = CFG_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.cfg, ensure_ascii=False, indent=2), encoding="utf-8")
        os.chmod(tmp, 0o600)
        tmp.replace(CFG_FILE)

    # ------------------------------------------------------------ cihazlar
    def refresh_devices(self):
        meta = self.fb.safe(self.fb.get, "devices")
        if meta is None:
            # Okunamadı (ağ takıldı) ya da liste boş: cihazları silinmiş sayma, eldekiyle devam et
            if self.meta:
                return
            meta = {}
        local = load_json(LOCAL_FILE, {})
        # devices_local'da olup Firebase'de metası olmayanları varsayılanla yayınla
        for did, loc in local.items():
            if did not in meta and loc.get("default_meta"):
                meta[did] = {**loc["default_meta"], "enabled": True}
                self.fb.safe(self.fb.put, f"devices/{did}", meta[did])
        self.meta = meta
        self.settings = self.fb.safe(self.fb.get, "settings") or self.settings
        self.winder = self.fb.safe(self.fb.get, "winder/state") or {}
        for did in [d for d in self.providers if d not in meta]:   # uygulamadan silinmiş
            self.providers.pop(did, None)
            self.meters.pop(did, None)
            self.jobs.pop(did, None)
            self.fb.safe(self.fb.delete, f"live/{did}")
            log.info("Cihaz kaldırıldı: %s", did)
        for did, m in meta.items():
            if not m.get("enabled") or m.get("provider") == "esp32":
                self.providers.pop(did, None)
                continue
            if did in self.providers:
                continue
            if did not in local:
                log.warning("%s için devices_local.json kaydı yok (discover.py çalıştır)", did)
                continue
            try:
                if did not in self.state["meters"]:
                    self.restore_meter(did)       # ağ hatasında istisna: cihaz 1 dk sonra yeniden denenir
                self.providers[did] = make_provider(did, local[did], self.cfg, self.shared)
                self.meters[did] = DeviceMeter(did, self.state["meters"], self.poll)
                if m.get("type") == "ev_sarj":
                    self.sessions[did] = SessionTracker(self.state.setdefault(f"sess_{did}", {}))
                elif m.get("type") == "priz":
                    self.jobs[did] = JobTracker(self.state.setdefault("jobs", {}).setdefault(did, {}))
                log.info("Cihaz eklendi: %s (%s)", m.get("name", did), local[did]["provider"])
            except Exception as e:
                log.error("%s başlatılamadı: %s", did, e)

    # ------------------------------------------------------------ tarife / özet
    def home_id(self) -> str | None:
        for did, m in self.meta.items():
            if m.get("type") == "ana_sayac" and m.get("enabled"):
                return did
        return None

    def year_months(self, year: int) -> list[float]:
        hid = self.home_id()
        meter = {}
        son_okuma = str(((self.settings.get("tariff") or {}).get(str(year)) or {}).get("son_okuma") or "")
        if hid and hid in self.meters:
            gunler = self.meters[hid].st["days"]
            for m in range(1, 13):
                ym = f"{year}-{m:02d}"
                # son fatura okumasından önceki sayaç günleri o faturanın içinde: iki kez sayılmasın
                ici = sum(v for k, v in gunler.items() if k.startswith(ym) and son_okuma and k < son_okuma)
                meter[f"{m:02d}"] = max(0.0, self.meters[hid].month_total(ym) - ici)
        bills = (self.settings.get("bills") or {}).get(str(year), {})
        return merge_months(bills, meter)

    def tariff(self, year: int) -> Tarife:
        t = Tarife.from_dict(year, (self.settings.get("tariff") or {}).get(str(year)))
        if t.onceki_yil_kwh is None:   # elle girilmediyse önceki yılın toplamı kendi verisinden
            onceki = sum(self.year_months(year - 1))
            if onceki > 0:
                t.onceki_yil_kwh = round(onceki)
        return t

    def togg_birim(self, did: str) -> float | None:
        """Togg'un bu ayki gerçek birim maliyeti (₺/kWh): ay faturası − Togg'suz ay faturası, Togg kWh'ine bölünür.
        Ay toplamı ve Togg'un ay payı son günlerin hızından tahmin edilir (uygulamadaki toggAyBirim ile aynı mantık),
        ay başında ucuz kademe henüz dolmadı diye Togg'u ucuz göstermez."""
        import calendar
        bugun = date.today()
        y, m = bugun.year, bugun.month
        gun_say = calendar.monthrange(y, m)[1]
        gunler = [(bugun - timedelta(days=i + 1)).isoformat() for i in range(60)]
        gecmis = ((self.settings.get("ev_history") or {}).get("days")) or {}
        tm = self.meters.get(did)
        if not tm:
            return None
        togg60 = sum(float(tm.st["days"].get(k, 0)) + float(gecmis.get(k, 0)) for k in gunler) / 60
        ym = f"{y}-{m:02d}"
        tg = max(tm.month_total(ym), togg60 * gun_say)
        hid = self.home_id()
        if hid and hid in self.meters:
            h = self.meters[hid].st["days"]
            g30 = [k for k in gunler[:30] if float(h.get(k, 0)) > 0]
            top = (sum(float(h[k]) for k in g30) / len(g30) * gun_say) if g30 else 0.0
        else:
            top = self.year_months(y)[m - 1] / max(1, bugun.day) * gun_say
        if tg < 0.5:
            return None
        t = self.tariff(y)
        sk = sktt_ayi_mi(t, yil_durumu(t, self.year_months(y)), m)
        top = max(top, tg)
        return (ay_maliyeti(t, top, sk, m) - ay_maliyeti(t, top - tg, sk, m)) / tg

    def price_now(self) -> tuple[float, float]:
        today = date.today()
        t = self.tariff(today.year)
        d = yil_durumu(t, self.year_months(today.year))
        return birim_fiyat(t, d, today.month), t.sktt_tl

    # ------------------------------------------------------------ okuma döngüsü
    def poll_once(self):
        now = time.time()
        live_out = {}
        # prizler aynı anda okunur: priz sayısı artınca tur süresi uzamasın
        provs = list(self.providers.items())
        readings = self.prizleri_oku(provs)
        for (did, prov), r in zip(provs, readings):
            m = self.meta.get(did, {})
            w = r.w if r.ok else None
            # okunamazsa 60 sn'ye kadar son değeri sürdür
            if w is None:
                prev = self.live.get(did)
                if prev and now - self.live_ts.get(did, 0) < 60:
                    w = prev.w
            added = self.meters[did].add(now, w)
            g = self.meters[did].last_gap
            if g:
                self.meters[did].last_gap = None
                log.info("%s: %d dk ölçüm yok (Pi/modem kesintisi); %s doldurma %.3f kWh", did,
                         (g["bit"] - g["bas"]) / 60, g["tur"], g["kwh"])
            if r.ok:
                self.live[did] = r
                self.live_ts[did] = now
            # Tek tük okuma hatasında priz "çevrimdışı" görünmesin: 30 sn'ye kadar son bilinen durum gösterilir
            g = r if r.ok or now - self.live_ts.get(did, 0) > 30 else self.live.get(did, r)
            live_out[did] = {"ok": g.ok, "on": g.on, "w": round(g.w or 0, 1),
                             "v": None if g.v is None else round(g.v, 1),
                             "a": None if g.a is None else round(g.a, 3),
                             "ts": int(now), "err": r.err,
                             "today": round(self.meters[did].st["days"].get(day_key(now), 0), 4)}
            if did in self.sessions:
                ev, sess = self.sessions[did].update(now, w, added)
                if sess:
                    live_out[did]["session"] = {"id": sess["id"], "start": sess["start"],
                                                "kwh": round(sess["kwh"], 4)}
                if ev == "basladi":
                    self.on_session_start(did, m, sess)
                elif ev == "devam":
                    log.info("Şarj devam ediyor (kısa ara): %s", sess["id"])
                    # tam alanlarla: önceki parça çok kısa olup kaydı silindiyse yeniden oluşur; patch girilen km/yüzdeyi korur
                    self.fb.safe(self.fb.patch, f"sessions/{did}/{sess['id']}",
                                 {"id": sess["id"], "start": sess["start"], "kwh": round(sess["kwh"], 3),
                                  "peak_w": sess["peak_w"], "active": True, "end": None, "full": None})
                    self.bitis_bekleyen.discard(sess["id"])
                    self.arac.devam(sess["id"], self.fb)
                elif ev == "iptal":
                    log.info("Çok kısa şarj sayılmadı (%.3f kWh): %s", sess["kwh"], sess["id"])
                    self.fb.safe(self.fb.put, f"sessions/{did}/{sess['id']}", None)
                elif ev == "bitti":
                    self.on_session_end(did, m, sess)
                try:
                    self.kesinti_bak(did, m, r, now)
                except Exception as e:      # ölçümü asla durdurmasın
                    log.warning("Kesinti kontrolü: %s", e)
            if did in self.jobs:
                end_s = float(m.get("bitti_dk") or JOB_END_S / 60) * 60
                ev, data = self.jobs[did].update(now, w, added, end_s)
                if ev == "bitti":
                    self.on_job_end(did, m, data)
                elif ev == "devam":
                    self.on_job_resume(did, m, data["gap"], end_s)
                self.oto_kapat_kontrol(did, m, r, w, now)
            self.check_safety(did, m, r, now)
        for did, (t, d) in list(self.son_anahtar.items()):
            if t >= now and did in live_out:          # bu tur sürerken basıldı: eski durum yazılmasın
                live_out[did].update(on=d.on, w=round(d.w or 0, 1), a=d.a, ok=True, ts=int(time.time()))
        if live_out:
            self.fb.safe(self.fb.patch, "live", live_out)

    def prizleri_oku(self, provs) -> list[Reading]:
        """Hepsini aynı anda okur. Geciken priz turu bekletmez: sonucu sonraki turda alınır, o arada son durumu geçerlidir."""
        for did, prov in provs:
            if did not in self.okunan:
                self.okunan[did] = (time.time(), self.pool.submit(prov.read))
        wait([self.okunan[did][1] for did, _ in provs], timeout=OKUMA_SINIR_S)
        out = []
        for did, _ in provs:
            bas, f = self.okunan[did]
            if f.done():
                del self.okunan[did]
                r = f.result()
            elif time.time() - self.live_ts.get(did, 0) < 15:
                r = self.live[did]
            else:
                r = Reading(ok=False, err="yanıt gecikti")
            t, d = self.son_anahtar.get(did, (0.0, None))
            out.append(d if d and bas <= t else r)      # okuma anahtarlamadan önce başladıysa eskidir
        return out

    def anahtarla(self, did: str, ac: bool) -> Reading:
        """Prizi açar/kapatır ve yeni durumu hemen geçerli sayar; uygulama sonraki ölçümü beklemez."""
        self.providers[did].set_switch(ac)
        es = self.live.get(did)
        r = Reading(ok=True, on=ac, w=(es.w if es and es.on and ac else 0.0), v=es.v if es else None,
                    a=(es.a if es and es.on and ac else 0.0))
        self.son_anahtar[did] = (time.time(), r)
        self.live[did], self.live_ts[did] = r, time.time()
        return r

    def kesinti_bak(self, did, m, r: Reading, now):
        """Şarj sürerken akım kesildiyse kaydeder (sessions/{did}/{sid}/kesinti/{baş}) ve haber verir."""
        k = self.kesinti.setdefault(did, KesintiTakip(self.state["kesinti"].setdefault(did, {})))
        t = self.sessions[did]
        ad = m.get("name", "Araç")
        for ev, d in k.update(now, r.ok, r.on, r.w, r.v, t.active or t.st.get("son"), *acilis()):
            if ev == "okunamiyor":
                log.info("Şarj sürerken priz okunamıyor")
                self.pool.submit(self.ntfy.send, f"{ad}: şarj prizine ulaşılamıyor",
                                 f"{datetime.fromtimestamp(d['bas']):%H:%M}'den beri okunamıyor. Elektrik ya da Wi-Fi kesilmiş olabilir.",
                                 tags="warning", priority=4, open_tab="togg", etiket=f"togg-kes-{did}")
                continue
            log.info("Şarj kesintisi: %s %s, %d sn, %s V", d["sid"], d["tur"], d["sn"], d["v"])
            self.fb.safe(self.fb.patch, f"sessions/{did}/{d['sid']}/kesinti",
                         {str(d["bas"]): {"sn": d["sn"], "tur": d["tur"], "v": d["v"]}})
            # art arda kesintide en sık 5 dk'da bir bildirim; kayıt hepsine düşer
            if now - (k.st.get("bildirim") or 0) < 300:
                continue
            k.st["bildirim"] = now
            n = k.ozet(d["sid"])["n"]
            self.pool.submit(self.ntfy.send, f"{ad}: şarj kesildi, yeniden başladı",
                             f"{datetime.fromtimestamp(d['bas']):%H:%M:%S} – {datetime.fromtimestamp(d['bit']):%H:%M:%S} · "
                             f"{sure_yaz(d['sn'])} akım gelmedi.\n{NEDEN[d['tur']]}" + (f"\nBu şarjda {n}. kesinti." if n > 1 else ""),
                             tags="warning", priority=4, open_tab="togg", etiket=f"togg-kes-{did}")

    def on_session_start(self, did, m, s):
        log.info("Şarj başladı: %s", s["id"])
        self.fb.safe(self.fb.put, f"sessions/{did}/{s['id']}", s)
        self.arac.uyandir()
        saat = f"Saat {datetime.fromtimestamp(s['start']):%H:%M}."
        # yüzde ve km araçtan gelir (arac.py); veri yoksa uygulama tahmin eder — kullanıcıya sorulmaz
        self.ntfy.send(f"{m.get('name', 'Araç')} şarjı başladı", saat, tags="electric_plug", priority=3,
                       open_tab="togg", etiket=f"togg-{s['id']}")

    def on_session_end(self, did, m, s):
        price, sktt = self.price_now()
        try:
            price = self.togg_birim(did) or price      # uygulamayla aynı: Togg'un bu ayki gerçek birim maliyeti
        except Exception as e:
            log.warning("Togg birim maliyeti hesaplanamadı: %s", e)
        dur = (s["end"] - s["start"]) / 60
        s.update({"kwh": round(s["kwh"], 3), "birim_tl": price, "tl": round(s["kwh"] * price, 2),
                  "tl_sktt": round(s["kwh"] * sktt, 2), "minutes": round(dur),
                  "avg_w": round(s["kwh"] * 60000 / dur) if dur > 0 else 0})
        s.pop("last_w", None)
        arac_var = self.arac.taze()         # doldu mu, araç söyler; hesap yalnız araç verisi yokken
        if not arac_var:
            self.dolu_hesapla(s)
        log.info("Şarj bitti: %s %.2f kWh%s", s["id"], s["kwh"], " (doldu)" if s.get("full") else "")
        self.fb.safe(self.fb.patch, f"sessions/{did}/{s['id']}", s)   # patch: kullanıcının girdiği km/not silinmesin
        self.arac.uyandir()
        if arac_var:
            self.bitis_bekleyen.add(s["id"])
            threading.Thread(target=self.bitis_araca_sor, args=(did, m, dict(s), dur), daemon=True, name="bitis").start()
        else:
            self.bitis_bildir(did, m, s, dur)

    def dolu_hesapla(self, s):
        if not s.get("full"):
            yuzde = self.fb.safe(self.fb.get, f"settings/soc/{s['id']}") or {}
            car = self.fb.safe(self.fb.get, "settings/car") or {}
            s["full"] = yuzde.get("bitis") is None and dolu_mu(yuzde.get("basla"), s["kwh"], car)

    def bitis_araca_sor(self, did, m, s, dur, bekle=180, adim=2):
        """Bildirimden önce aracın şarj sonrası yüzdesini bekler (araç ≈ 1 dk'da buluta yazar)."""
        try:
            son_an, soc = time.time() + bekle, None
            while soc is None and time.time() < son_an and s["id"] in self.bitis_bekleyen:
                o = self.arac.son
                if o and o["zaman"] >= s["end"]:
                    soc = o["soc"]
                else:
                    time.sleep(adim)
            if s["id"] not in self.bitis_bekleyen:
                return                          # şarj bu arada sürdü: bitmedi
            self.bitis_bekleyen.discard(s["id"])
            if soc is None:
                self.dolu_hesapla(s)
                if s.get("full"):
                    self.fb.safe(self.fb.patch, f"sessions/{did}/{s['id']}", {"full": True})
            else:
                car = self.fb.safe(self.fb.get, "settings/car") or {}
                s["full"] = soc >= float(car.get("hedef_yuzde") or 100) - 0.5
            self.bitis_bildir(did, m, s, dur, soc)
        except Exception as e:
            log.warning("Şarj bitiş bildirimi: %s", self.fb.redact(e))

    def bitis_bildir(self, did, m, s, dur, soc=None):
        h, mi = divmod(int(dur), 60)
        msg = f"{fmt_kwh(s['kwh'])} · {fmt_tl(s['tl'])} · {h} sa {mi} dk"
        if soc is not None:
            msg = f"Pil %{soc:.0f} · {msg}"
        k = self.kesinti.get(did)
        o = k.ozet(s["id"]) if k else {"n": 0}
        if o["n"]:
            msg += f"\nŞarj sırasında {o['n']} kesinti oldu, toplam {sure_yaz(o['sn'])}."
        if not s.get("full"):
            canli = self.live.get(did)
            msg += "\nPriz kapalı." if canli and canli.on is False else "\nAraç dolmadı. Fişi sen çekmediysen şarj kesilmiş."
        if self.winder.get("online") and self.winder.get("state") == "acik":
            msg += "\nKablo açıkta: uygulamadan sarabilirsin."
        if m.get("bitti_bildirim", True):
            title = f"{m.get('name', 'Araç')}: Araç Doldu" if s.get("full") else f"{m.get('name', 'Araç')} şarjı bitti"
            self.ntfy.send(title, msg, tags="white_check_mark", priority=4, etiket=f"togg-{s['id']}",
                           open_tab="togg", buton="Tamam" if s.get("full") else "Uygulamayı aç")

    def on_job_resume(self, did, m, gap, end_s):
        """Bildirilen iş sürdü: bekleme kısa kalmış. Duraklamayı kapsayan kademeye çıkar ve kaydet."""
        new_s = next_wait(gap)
        log.info("Erken bitti: %s %.0f sn duraklama, bekleme %.0f -> %d sn", did, gap, end_s, new_s)
        if new_s <= end_s:
            return
        a, b = end_s / 60, new_s / 60
        m["bitti_dk"] = b
        self.fb.safe(self.fb.patch, f"devices/{did}", {"bitti_dk": b, "bitti_dk_oto": True})
        job = self.jobs[did].st.get("job")
        if job is not None:   # gerçek bitişte bildirime not düşülsün (ilk düzeltmenin eski değeri korunur)
            job["duzeltme"] = [job.get("duzeltme", [a])[0], b]

    def on_job_end(self, did, m, job):
        mins = (job["end"] - job["start"]) / 60
        log.info("İş bitti: %s %.0f dk %.3f kWh", did, mins, job["kwh"])
        dk = float(m.get("oto_kapat_dk") or 0)
        if dk > 0:
            self.state["oto_kapat"][did] = {"zaman": time.time() + dk * 60}
            log.info("%s %g dk sonra kapatılacak (bekleme gücünde kalırsa)", did, dk)
        if not m.get("bitti_bildirim", True):
            return
        price, _ = self.price_now()
        h, mi = divmod(int(round(mins)), 60)
        sure = f"{h} sa {mi} dk" if h else f"{mi} dk"
        kwh = f"{job['kwh']:.2f}".replace(".", ",") + " kWh"
        msg = f"{sure} · {kwh} · {fmt_tl(job['kwh'] * price)}"
        if job.get("duzeltme"):
            a, b = job["duzeltme"]
            msg += f"\nErken bildirim yüzünden bekleme {a:g} → {b:g} dk yapıldı."
        # bildirim ağı beklerken ölçüm döngüsü durmasın
        self.pool.submit(self.ntfy.send, f"{m.get('name', did)} bitti", msg,
                         tags="white_check_mark", open_tab="cihazlar")

    def oto_kapat_kontrol(self, did, m, r: Reading, w, now):
        """İş bittikten sonra soğuma süresi doldu ve cihaz hâlâ bekleme gücündeyse prizi kapatır.
        Güç yeniden yükselirse (yeni iş) kapatma iptal; baskı/iş sürerken priz asla kapanmaz."""
        bek = self.state["oto_kapat"].get(did)
        if not bek:
            return
        if not float(m.get("oto_kapat_dk") or 0) or (r.ok and r.on is False):
            self.state["oto_kapat"].pop(did, None)
            return
        if w is not None and w >= JOB_RUN_W:
            self.state["oto_kapat"].pop(did, None)
            log.info("%s yeniden çalışıyor (%.0f W): otomatik kapatma iptal", did, w)
            return
        if now < bek["zaman"] or not r.ok or w is None or w >= OTO_KAPAT_W:
            return
        prov = self.providers.get(did)
        try:
            self.anahtarla(did, False)
        except Exception as e:
            log.warning("%s otomatik kapatılamadı: %s", did, e)
            bek["zaman"] = now + 60
            return
        self.state["oto_kapat"].pop(did, None)
        log.info("%s otomatik kapatıldı (%.0f W bekleme)", did, w)
        self.pool.submit(self.ntfy.send, f"{m.get('name', did)} kapatıldı",
                         f"İş bittikten sonra {float(m.get('oto_kapat_dk')):g} dk bekleme gücünde ({w:.0f} W) kaldı; priz kapatıldı. "
                         "Bambu Studio ya da Bambu Handy açılınca yeniden açılır.",
                         tags="zzz", priority=2, open_tab="cihazlar")

    # ---------------------------------------------------------- ev ağı "prizi aç" kapısı
    def lan_baslat(self):
        """http://<pi>:8099/ac/<cihaz>?k=<anahtar> — yalnız AÇAR. Bambu Studio (PC) / Bambu Handy (telefon) açılınca çağrılır."""
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from urllib.parse import parse_qs, urlparse
        if not self.cfg.get("lan_token"):
            self.cfg["lan_token"] = secrets.token_urlsafe(18)
            self.save_cfg()
        if not self.cfg.get("saat_anahtar"):
            self.cfg["saat_anahtar"] = secrets.token_urlsafe(32)       # saatteki sarıcı kartı; yalnız indir/topla/dur
            self.save_cfg()
        if not self.cfg.get("saat_kutu"):
            self.cfg["saat_kutu"] = secrets.token_urlsafe(32)
            self.save_cfg()
        for f in (self.saat_dinle, self.saat_yansit):
            threading.Thread(target=f, args=(self.cfg["saat_kutu"],), daemon=True, name=f.__name__).start()
        token = self.cfg["lan_token"]
        topla = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                u = urlparse(self.path)
                k = (parse_qs(u.query).get("k") or [""])[0]
                parca = u.path.strip("/").split("/")
                if len(parca) != 2 or parca[0] != "ac" or not hmac.compare_digest(k, token):
                    self.send_response(404); self.end_headers(); return
                bitti = threading.Event()
                sonuc: dict = {}
                topla.lan_q.put((parca[1], bitti, sonuc))
                bitti.wait(8)
                govde = json.dumps(sonuc or {"ok": False, "msg": "zaman aşımı"}, ensure_ascii=False).encode()
                self.send_response(200 if sonuc.get("ok") else 409)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(govde)

            def do_POST(self):
                """/saat: saatteki sarıcı kartı; gövde imzalı komut {device, action, ts, nonce, sig}."""
                self.connection.settimeout(6)
                try:
                    n = int(self.headers.get("Content-Length") or 0)
                    if self.path != "/saat" or not 0 < n <= 1000:
                        raise ValueError
                    c = json.loads(self.rfile.read(n))
                except (ValueError, OSError):
                    self.send_response(404); self.end_headers(); return
                kod, sonuc = topla.saat_istegi(c)
                govde = json.dumps(sonuc, ensure_ascii=False).encode()
                self.send_response(kod)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(govde)))
                self.end_headers()
                self.wfile.write(govde)

        srv = ThreadingHTTPServer(("0.0.0.0", int(self.cfg.get("lan_port", LAN_PORT))), H)
        threading.Thread(target=srv.serve_forever, daemon=True, name="lan").start()
        log.info("Ev ağı aç kapısı: port %s", srv.server_port)
        # Telefon otomasyonu (MacroDroid) için adres: uygulama Ayarlar'da kopyalanabilir gösterir (veritabanı yalnız sahibe açık)
        try:
            import socket
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as so:
                so.connect(("192.168.1.1", 80))
                ip = so.getsockname()[0]
            self.fb.safe(self.fb.patch, "settings/lan", {"ac_url": f"http://{ip}:{srv.server_port}/ac/{{cihaz}}?k={token}"})
        except OSError as e:
            log.warning("Pi ev ağı adresi bulunamadı: %s", e)

    def saat_istegi(self, c) -> tuple[int, dict]:
        """Saatteki sarıcı kartı: durum | indir | topla | dur. Şarj kilidi ve priz kuralı execute() içinde."""
        with self.komut_kilit:
            gecerli = isinstance(c, dict) and self.verify(c, str(self.cfg.get("saat_anahtar") or "").encode() or b"-")
        if not gecerli or c["device"] != "sarici" or c["action"] not in ("durum", "indir", "topla", "dur"):
            return 403, {"ok": False, "msg": "imza geçersiz"}
        sonuc = {"ok": True}
        try:
            if c["action"] != "durum":
                fb = FB.__new__(FB)                             # her isteğin kendi oturumu: Dur kimseyi beklemez
                fb.root, fb.auth, fb.s = self.fb.root, self.fb.auth, requests.Session()
                sonuc = {"ok": False, **self.execute("sarici", c["action"], fb)}
                log.info("Saat komutu %s -> %s", c["action"], sonuc)
                return 200, sonuc
            return 200, self.saat_durumu()
        except Exception as e:
            log.warning("Saat isteği: %s", self.fb.redact(e) if hasattr(self.fb, "redact") else e)
            return 502, {"ok": False, "msg": "internet yok"}

    def saat_durumu(self) -> dict:
        with self.saat_kilit:                                   # veritabanı en sık 0,4 sn'de bir okunur
            if time.time() - self.saat_durum[0] > 0.4:
                if self.saat_fb is None:
                    self.saat_fb = FB.__new__(FB)
                    self.saat_fb.root, self.saat_fb.auth, self.saat_fb.s = self.fb.root, self.fb.auth, requests.Session()
                self.saat_durum = (time.time(), self.saat_fb.get("winder/state") or {})
            w = self.saat_durum[1]
        sarj = any(m.get("type") == "ev_sarj" and (lv := self.live.get(i)) and (lv.w or 0) > 50 for i, m in list(self.meta.items()))
        return {"ok": True, **{k: w.get(k) for k in ("state", "mm", "inis", "bilinir", "hata")},
                "online": bool(w.get("online") and time.time() - (w.get("ts") or 0) < 100), "sarj": sarj}

    # ---- saatin internet yolu (telefon mobil verideyken): saat/<kutu>/{istek, cevap, durum}
    # Kutu adı gizli ve rastgele; kural yalnız saat_yetki/<kutu> varsa okuma/yazma verir. İptal: o kaydı sil.
    def saat_internet_istegi(self, c, fb, kutu: str) -> None:
        try:
            if abs(time.time() * 1000 - float(c["ts"])) > SAAT_ISTEK_S * 1000:      # Pi yeniden açılınca eski komut çalışmasın
                return
        except (KeyError, TypeError, ValueError):
            return
        kod, sonuc = self.saat_istegi(c)
        if kod == 403:
            return
        self.saat_kira = time.time() + 30                       # bu süre boyunca durum saate yansıtılır
        self.saat_uyan.set()
        if c["action"] != "durum":
            fb.put(f"saat/{kutu}/cevap", {"nonce": c["nonce"], "ok": bool(sonuc.get("ok")), "msg": sonuc.get("msg", "")})

    def saat_dinle(self, kutu: str):
        fb = FB.__new__(FB)
        fb.root, fb.auth, fb.s = self.fb.root, self.fb.auth, requests.Session()
        while self.running:
            try:
                fb.put(f"saat_yetki/{kutu}", True)
                with requests.get(fb._u(f"saat/{kutu}/istek"), params=fb.auth, headers={"Accept": "text/event-stream"},
                                  stream=True, timeout=(10, 60)) as r:
                    r.raise_for_status()
                    olay = ""
                    for satir in r.iter_lines(chunk_size=1, decode_unicode=True):
                        if not self.running:
                            return
                        if satir.startswith("event:"):
                            olay = satir[6:].strip()
                            if olay in ("cancel", "auth_revoked"):
                                break
                        elif satir.startswith("data:") and olay == "put":
                            d = json.loads(satir[5:]) or {}
                            if d.get("path") == "/" and isinstance(d.get("data"), dict):
                                self.saat_internet_istegi(d["data"], fb, kutu)
            except Exception as e:
                log.warning("Saat akışı koptu: %s", self.fb.redact(e).replace(kutu, "***"))
            time.sleep(2)

    def saat_yansit(self, kutu: str):
        """Saat bakarken (30 sn'lik kira) sarıcının durumunu saatin kutusuna yazar."""
        fb = FB.__new__(FB)
        fb.root, fb.auth, fb.s = self.fb.root, self.fb.auth, requests.Session()
        while self.running:
            if time.time() > self.saat_kira:
                self.saat_uyan.wait(30)
                self.saat_uyan.clear()
                continue
            bekle = 1.5
            try:
                d = self.saat_durumu()
                fb.put(f"saat/{kutu}/durum", {**d, "an": int(time.time() * 1000)})
                bekle = 0.4 if d["state"] in ("sariyor", "aciliyor") else 1.0
            except Exception as e:
                log.warning("Saat durumu yazılamadı: %s", self.fb.redact(e).replace(kutu, "***"))
            time.sleep(bekle)

    def lan_isle(self):
        while not self.lan_q.empty():
            did, bitti, sonuc = self.lan_q.get()
            try:
                sonuc.update(self.lan_ac(did))
            except Exception as e:
                sonuc.update({"ok": False, "msg": str(e)})
            bitti.set()

    def lan_ac(self, did: str) -> dict:
        m = self.meta.get(did)
        if not m or did not in self.providers:
            return {"ok": False, "msg": "cihaz yok"}
        dk = float(m.get("oto_kapat_dk") or 0)
        if did in self.state["oto_kapat"] and dk:          # kapatma bekleniyordu: süre baştan başlar
            self.state["oto_kapat"][did]["zaman"] = time.time() + dk * 60
        lv = self.live.get(did)
        if lv and lv.on:
            return {"ok": True, "msg": "zaten açık"}
        res = self.execute(did, "on")                       # sarıcı/şarj kuralları burada da geçerli
        log.info("Ev ağından açma isteği: %s -> %s", did, res)
        return res

    def check_safety(self, did, m, r: Reading, now):
        sf = self.cfg.get("safety", {})
        lim = float(m.get("max_amp") or sf.get("max_amp", 16)) * float(sf.get("warn_ratio", 0.85))
        since = self.state["hi_amp_since"]
        if r.ok and r.a and r.a >= lim:
            since.setdefault(did, now)
            mins = (now - since[did]) / 60
            key = f"amp_{did}_{day_key(now)}"
            if mins >= float(sf.get("warn_minutes", 30)) and not self.state["alerts"].get(key):
                self.state["alerts"][key] = True
                self.ntfy.send("Yüksek akım uyarısı",
                               f"{m.get('name', did)} {int(mins)} dakikadır {r.a:.1f} A çekiyor. "
                               "Fiş ve prizin ısınmasını kontrol et.",
                               tags="warning", priority=4, open_tab="cihazlar")
        else:
            since.pop(did, None)

    # ------------------------------------------------------------ dakikalık yazım
    def flush(self):
        now = time.time()
        today = date.today()
        ym = today.strftime("%Y-%m")
        upd = {}
        cutoff = (today - timedelta(days=800)).isoformat()
        for did, mtr in self.meters.items():
            for dk, arr in mtr.st["hours"].items():
                upd[f"hours/{did}/{dk}"] = [round(x, 4) for x in arr]
            for dk in [k for k in mtr.st["days"] if k < cutoff]:
                del mtr.st["days"][dk]
            for dk in sorted(mtr.st["days"])[-2:]:
                upd[f"days/{did}/{dk}"] = round(mtr.st["days"][dk], 4)
            upd[f"months/{did}/{ym}"] = round(mtr.month_total(ym), 3)
            sess = self.sessions.get(did)
            if sess and sess.active:
                a = sess.active
                upd[f"sessions/{did}/{a['id']}/kwh"] = round(a["kwh"], 3)
                upd[f"sessions/{did}/{a['id']}/peak_w"] = a["peak_w"]
        upd["status"] = {"ts": int(now), "devices": len(self.providers),
                         "host": os.uname().nodename if hasattr(os, "uname") else "pc"}
        self.hava.tazele(now)
        if self.hava.son:
            upd["status"]["hava"] = self.state["hava"] = self.hava.son
        self.fb.safe(self.fb.patch, "", upd)
        save_json(STATE_FILE, self.state)
        self.check_limits()

    def check_limits(self):
        if not self.home_id():
            return
        today = date.today()
        y = today.year
        t = self.tariff(y)
        months = self.year_months(y)
        ytd = sum(months)
        hid = self.home_id()
        son30 = sum(v for k, v in self.meters[hid].st["days"].items()
                    if k >= (today - timedelta(days=30)).isoformat())
        bas = ((self.settings.get("tariff") or {}).get(str(y)) or {}).get("baslangic")
        try:
            bas = date.fromisoformat(bas) if bas else None
        except ValueError:
            bas = None
        proj = yil_sonu_tahmini(ytd, son30, today, bas, *onceki_son_aylar(self.year_months(y - 1), y - 1))
        al = self.state["alerts"]
        esikler = (self.settings.get("alerts") or {}).get("esikler", [70, 85, 95])
        for e in sorted(esikler):
            key = f"esik_{y}_{e}"
            if ytd >= t.limit_kwh * e / 100 and not al.get(key):
                al[key] = True
                self.ntfy.send(f"Yıllık limitin %{e}'i doldu",
                               f"{y}: {fmt_kwh(ytd)} / {fmt_kwh(t.limit_kwh)}. "
                               f"Günlük bütçe: {fmt_kwh(gunluk_butce(t.limit_kwh, ytd, today))}.",
                               tags="chart_with_upwards_trend", priority=4 if e >= 85 else 3,
                               open_tab="pano")
        # Yılda bir kez ve gündüz: yıl dönümünde gece yarısı gitmesin, her ay yinelenmesin
        key = f"tahmin_{y}"
        if proj > t.limit_kwh and ytd < t.limit_kwh and not al.get(key) and datetime.now().hour >= 9:
            al[key] = True
            karar = (self.settings.get("tarife_oto") or {}).get("karar") or {}
            self.ntfy.send("Yıl sonu tahmini limiti aşıyor",
                           f"Bu gidişle {y} sonu ≈ {fmt_kwh(proj)} (limit {fmt_kwh(t.limit_kwh)}). "
                           + asim_metni(t, months, proj, today, karar.get("evde")),
                           tags="warning", priority=4, open_tab="pano")

    # ------------------------------------------------------------ komutlar
    def verify(self, c: dict, anahtar: bytes | None = None) -> bool:
        anahtar = anahtar or self.secret
        if not anahtar:
            return False
        try:
            ts = int(c["ts"])
            nonce = str(c["nonce"])
            msg = f"{c['device']}|{c['action']}|{ts}|{nonce}".encode()
            ok = hmac.compare_digest(hmac.new(anahtar, msg, hashlib.sha256).hexdigest(),
                                     str(c["sig"]))
        except (KeyError, ValueError, TypeError):
            return False
        now = time.time()
        if not ok or abs(now - ts / 1000) > 120 or nonce in self.used_nonces:
            return False
        self.used_nonces[nonce] = now
        for k in [k for k, v in self.used_nonces.items() if now - v > 300]:
            del self.used_nonces[k]
        return True

    def komut_dinle(self):
        """Kablo çekici komutları beklemesin: Firebase olay akışını dinler, "sarici" komutunu hemen işler.
        Ölçüm döngüsü (prizler) uzun sürse de Dur gecikmez. Priz aç/kapa da buradan hemen, ayrı iş parçacığında yapılır;
        kalan komutlar (klima, bildirim, Pi) ana döngüdedir."""
        fb = FB.__new__(FB)                    # ana döngünün oturumundan ayrı (requests.Session iş parçacığı güvenli değil)
        fb.root, fb.auth, fb.s = self.fb.root, self.fb.auth, requests.Session()
        while self.running:
            try:
                with fb.s.get(fb._u("commands"), params=fb.auth, headers={"Accept": "text/event-stream"},
                              stream=True, timeout=(10, 60)) as r:
                    r.raise_for_status()
                    olay = ""
                    for satir in r.iter_lines(chunk_size=1, decode_unicode=True):
                        if not self.running:
                            return
                        if satir.startswith("event:"):
                            olay = satir[6:].strip()
                            if olay in ("cancel", "auth_revoked"):
                                break
                        elif satir.startswith("data:") and olay in ("put", "patch"):
                            d = json.loads(satir[5:]) or {}
                            yol, veri = (d.get("path") or "/").strip("/"), d.get("data")
                            if not veri:
                                continue
                            kalem = {yol: veri} if yol and "/" not in yol else (veri if not yol else {})
                            for key, c in kalem.items():
                                if not isinstance(c, dict) or "sig" not in c:
                                    continue
                                if c.get("device") == "sarici":
                                    self.komut_uygula(key, c, fb)
                                elif c.get("device") in self.providers:
                                    self.komut_havuz.submit(self.priz_komutu, key, c)
            except Exception as e:
                log.warning("Komut akışı koptu: %s", self.fb.redact(e))
            time.sleep(2)

    def priz_komutu(self, key, c):
        yerel = self.komut_yerel
        if not hasattr(yerel, "fb"):           # requests.Session iş parçacığına özel
            yerel.fb = FB.__new__(FB)
            yerel.fb.root, yerel.fb.auth, yerel.fb.s = self.fb.root, self.fb.auth, requests.Session()
        try:
            self.komut_uygula(key, c, yerel.fb)
        except Exception as e:
            log.warning("Priz komutu: %s", self.fb.redact(e))

    def priz_uygula(self, c: dict, fb) -> dict:
        did, ts = c["device"], int(c["ts"])
        with self.priz_kilit[did]:             # aynı prize art arda basışlar sırayla; yalnız sonuncusu uygulanır
            if ts < self.son_istek.get(did, 0):
                return {"msg": "Yerine yeni istek geldi", "eski": True}
            if time.time() - ts / 1000 > PRIZ_KOMUT_S:
                return {"msg": "İstek geç ulaştı, uygulanmadı"}
            r = self.execute(did, c["action"], fb)
            return r

    def komut_uygula(self, key, c, fb):
        with self.komut_kilit:                 # akış ve ana döngü aynı komutu iki kez uygulamasın
            if key in self.komut_islenen:
                return
            self.komut_islenen.append(key)
            gecerli = isinstance(c, dict) and self.verify(c)
            priz = gecerli and c["device"] in self.providers
            if priz:
                self.son_istek[c["device"]] = max(self.son_istek.get(c["device"], 0), int(c["ts"]))
        res = {"ok": False, "ts": int(time.time() * 1000)}
        bas = time.time()
        try:
            if not gecerli:
                res["msg"] = "İmza geçersiz (Ayarlar > Kontrol anahtarı)"
            else:
                res.update(self.priz_uygula(c, fb) if priz else self.execute(c["device"], c["action"], fb))
        except Exception as e:
            res["msg"] = fb.redact(e) if hasattr(fb, "redact") else str(e)
        log.info("Komut %s %s -> %s", c.get("device") if isinstance(c, dict) else c, c.get("action") if isinstance(c, dict) else "",
                 {**res, "ulasma_ms": res["ts"] - int(c["ts"]), "islem_ms": int((time.time() - bas) * 1000)} if gecerli else res)
        # Hepsi tek istekte: yavaş ağda her ayrı istek bir saniyeyi bulabiliyor
        upd = {f"command_results/{key}": res, f"commands/{key}": None}
        if priz and res.get("ok"):             # ekran ölçüm turunu beklemesin
            d = self.live[c["device"]]
            upd.update({f"live/{c['device']}/{k}": v for k, v in
                        {"ok": True, "on": d.on, "w": round(d.w or 0, 1), "a": d.a, "ts": int(time.time())}.items()})
        fb.safe(fb.patch, "", upd)

    def run_commands(self):
        cmds = self.fb.safe(self.fb.get, "commands") or {}
        for key, c in list(cmds.items()):
            self.komut_uygula(key, c, self.fb)

    def execute(self, did: str, action: str, fb=None) -> dict:
        if did == "bildirim":
            if action != "test":
                return {"msg": "Geçersiz bildirim komutu"}
            ok = self.ntfy.send("Bildirimler çalışıyor", "Ev Enerji bildirimleri bu telefona doğrudan gelecek.",
                                tags="bell", priority=3, open_tab="ayarlar", etiket="test")
            return {"ok": ok, "msg": "Test bildirimi gönderildi" if ok else "Gönderilemedi: bu telefon kayıtlı değil ya da Pi'de anahtar yok"}
        if did == "pi":
            # Güvenli kapatma / yeniden başlatma (Pi 3'te düğme yok; fişi çekmek SD kartı bozabilir)
            if action not in ("kapat", "yeniden"):
                return {"msg": "Geçersiz Pi komutu"}
            self.flush()
            komut = ["sudo", "-n", "systemctl", "poweroff" if action == "kapat" else "reboot"]
            threading.Timer(4, lambda: subprocess.run(komut, check=False)).start()   # önce yanıt yazılsın
            log.warning("Pi %s komutu alındı", "kapatma" if action == "kapat" else "yeniden başlatma")
            return {"ok": True, "msg": "Pi kapanıyor; ışığı sönünce fişi çekebilirsin" if action == "kapat"
                    else "Pi yeniden başlıyor (~1 dk)"}
        if did == "klima":
            return self.klima.komut(action) if self.klima else {"msg": "Uzaktan klima Pi'de kurulu değil"}
        if did == "sarici":
            # Kablo çekici (ESP32-C3) komutları; değerli olanlar "ad:değer" (asagi:200 mm, inis:3.5 m)
            ad, _, deger = action.partition(":")
            ad = {"sar": "topla", "ac": "indir"}.get(ad, ad)          # eski uygulama sürümleri
            if ad not in WINDER_CMDS or (deger and not re.fullmatch(r"\d{1,5}(\.\d{1,3})?", deger)):
                return {"msg": "Geçersiz sarıcı komutu"}
            if ad in WINDER_MOVES:
                for cid, m in self.meta.items():
                    lv = self.live.get(cid)
                    if m.get("type") == "ev_sarj" and lv and (lv.w or 0) > 50:
                        return {"msg": "Şarj sürüyor; önce şarjı bitir."}
            # şarj prizi (kullanıcı isteği 2026-12-16): İndir'de açılır, Topla'da kapanır. Makara komutuyla AYNI ANDA:
            # priz ayrı iş parçacığında anahtarlanır, makara komutu beklemeden gider
            if ad in ("indir", "topla"):
                threading.Thread(target=self.sarj_prizi, args=(ad == "indir", "İndir" if ad == "indir" else "Topla"),
                                 daemon=True, name="sarj_prizi").start()
            (fb or self.fb).put("winder/cmd", {"c": ad, "v": float(deger or 0), "ts": int(time.time() * 1000)})
            return {"ok": True, "msg": "Kablo çekiciye iletildi"}
        m = self.meta.get(did)
        prov = self.providers.get(did)
        if not m or not prov:
            return {"msg": "Cihaz çevrimdışı ya da kayıtlı değil"}
        if not getattr(prov, "can_switch", False):
            return {"msg": "Bu cihaz uzaktan anahtarlanamaz"}
        if action not in ("on", "off"):
            return {"msg": "Geçersiz komut"}
        if action == "on" and m.get("type") == "ev_sarj" and self.winder.get("online") \
                and self.winder.get("state") in WINDER_BLOCKS_CHARGE:
            return {"msg": "Kablo sarılı/hareket halinde; önce kabloyu aç."}
        self.anahtarla(did, action == "on")
        return {"ok": True, "msg": "Açıldı" if action == "on" else "Kapatıldı"}

    def sarj_prizi(self, ac: bool, neden: str) -> bool:
        """Araç şarj prizini (ev_sarj) açar/kapatır; zaten o konumdaysa dokunmaz. Ağ hatasında 3 kez dener."""
        ok = True
        for did, m in self.meta.items():
            prov = self.providers.get(did)
            if m.get("type") != "ev_sarj" or not m.get("enabled") or not getattr(prov, "can_switch", False):
                continue
            lv = self.live.get(did)
            if lv and lv.ok and lv.on == ac:
                continue
            for i in range(3):
                try:
                    self.anahtarla(did, ac)
                    log.info("Şarj prizi %s: %s", "açıldı" if ac else "kapatıldı", neden)
                    break
                except Exception as e:
                    log.warning("Şarj prizi %s denemesi %d başarısız: %s", "açma" if ac else "kapatma", i + 1, e)
                    time.sleep(0.7)
            else:
                ok = False
        return ok

    # ------------------------------------------------------------ keşif
    def discover(self):
        tc = self.cfg.get("tuya_cloud") or {}
        if not tc.get("api_key"):
            return
        try:
            import discover
            new = discover.sync(tc, LOCAL_FILE, set(self.meta))
            if new:
                self.fb.safe(self.fb.patch, "discovered", new)
        except Exception as e:
            log.warning("Keşif hatası: %s", e)

    # ------------------------------------------------------------ ana döngü
    def run(self):
        signal.signal(signal.SIGTERM, lambda *_: setattr(self, "running", False))
        log.info("Ev Enerji toplayıcı başladı")
        sd_notify("READY=1\nWATCHDOG=1")
        self.refresh_devices()          # önce kayıtlı cihazlar: keşif bunları "yeni" saymasın
        self.t_meta = time.time()
        self.discover()
        self.t_disc = time.time()
        try:
            self.lan_baslat()
        except Exception as e:
            log.warning("Ev ağı kapısı açılamadı: %s", e)
        threading.Thread(target=self.komut_dinle, daemon=True).start()
        threading.Thread(target=self.arac.dongu, daemon=True, name="arac").start()
        if self.klima:
            threading.Thread(target=self.klima.dongu, daemon=True, name="klima").start()
        while self.running:
            t0 = time.time()
            if t0 - self.t_meta >= 60:
                self.refresh_devices()
                self.t_meta = t0
            self.poll_once()
            self.watchdog()
            sd_notify("WATCHDOG=1")      # canlıyım: döngü 2 dk dönmezse systemd yeniden başlatır
            if t0 - self.t_flush >= self.flush_every:
                self.flush()
                self.t_flush = t0
            if t0 - self.t_disc >= 6 * 3600:
                self.discover()
                self.t_disc = t0
            if time.time() - t0 > 8:
                log.info("Ölçüm turu %.1f sn sürdü", time.time() - t0)
            # tur uzasa da her turda en az bir kez bakılır; komutlar ölçüm aralığı içinde de hızlı kontrol edilir
            self.run_commands()
            self.t_cmd = time.time()
            self.lan_isle()
            while self.running and time.time() - t0 < self.poll:
                if time.time() - self.t_cmd >= 3:
                    self.run_commands()
                    self.t_cmd = time.time()
                self.lan_isle()
                time.sleep(0.5)
        self.flush()
        log.info("Durdu")

    def watchdog(self):
        """Ağdaki bir priz uzun süre bozuk yanıt veriyorsa servisi yeniden başlat.

        Deneyim: yeniden başlatma bu durumu hemen düzeltiyor (süreç içinde biriken bağlantılar).
        systemd Restart=always ile 15 sn sonra geri gelir. Saatte en fazla bir kez.
        """
        now_m, now = time.monotonic(), time.time()
        for did, prov in self.providers.items():
            since = getattr(prov, "proto_bad_since", None)
            if since is None or now_m - since < WATCHDOG_S:
                continue
            if now - float(self.state.get("self_restart_ts", 0)) < 3600:
                return
            log.warning("Bekçi: %s %d dk'dır bozuk yanıt veriyor; servis yeniden başlatılıyor", did, WATCHDOG_S // 60)
            self.state["self_restart_ts"] = now
            self.restart_requested = True
            self.running = False
            return


if __name__ == "__main__":
    c = Collector()
    c.run()
    if getattr(c, "restart_requested", False):
        sys.exit(3)   # systemd yeniden başlatır
