"""Bedienung im echten Browser, nur mit erfundenen Daten und nachgemachten Diensten.
Braucht Playwright mit Chromium:  python test/oberflaeche.py
KARTE_WEB=/pfad/web prüft eine andere Fassung (Gegenprobe)."""
import functools
import json
import os
import re
import threading
import unittest
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

WEB = os.environ.get("KARTE_WEB", str(Path(__file__).resolve().parent.parent / "web"))
STIL = {"version": 8, "sources": {}, "layers": [{"id": "background", "type": "background", "paint": {"background-color": "#eee"}}]}
ZEIT = "Mo-Su 10:00-22:00"
KARTE = {"format": 2, "stand": {"osm": "2026-12-27T10:00:00+00:00", "register": "2026-12-08"}, "sonst": 2,
         "lader": {"enbw": [[51.3005, 9.5, 300, 8, 8, "Teststr. 1", "34117 Kassel", "", 0], [51.3205, 9.52, 150, 4, 4, "Teststr. 2", "34117 Kassel", "", 0]]},
         "essen": {"mcdonalds": [[51.3, 9.5, "Teststr. 1", "34117 Kassel", ZEIT, 1, ""]], "kfc": [[51.32, 9.52, "Teststr. 2", "34117 Kassel", ZEIT, 0, ""]]}}
SONST = {"anbieter": ["Alpha Strom", "Beta Netz"], "orte": ["34117 Kassel"],
         "l": [[51.301, 9.501, 22, 2, 0, "Gleichweg 1", 0, 0], [51.301, 9.501, 150, 4, 4, "Gleichweg 1", 0, 1]]}
ROUTE = "#k=10,51.3,9.5&r=51.0,9.5,Astadt;51.6,9.5,Bstadt"
LISTE = "#liste .eintrag"
ABEND = datetime.fromisoformat("2027-01-12T18:00:00+01:00")


class Still(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def linie(punkte):
    aus, alt = "", (0, 0)
    for p in punkte:
        neu = tuple(round(x * 1e6) for x in p)
        for a, b in zip(neu, alt):
            d = a - b
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 32:
                aus += chr((32 | d & 31) + 63)
                d >>= 5
            aus += chr(d + 63)
        alt = neu
    return aus


def strecke(r, sekunden=7200):
    r.fulfill(json={"code": "Ok", "routes": [{"distance": 200000, "duration": sekunden, "geometry": linie([(51.0, 9.5), (51.3, 9.5), (51.6, 9.5)])}]})


def orte(r, *namen):
    r.fulfill(json={"features": [{"properties": {"name": n, "countrycode": "DE", "type": "city"}, "geometry": {"coordinates": [10, 53.5]}} for n in namen]})


def gespeichert(**werte):
    return "".join(f"if(!localStorage.getItem('el-{k}'))localStorage.setItem('el-{k}',{json.dumps(json.dumps(v))});" for k, v in werte.items())


class Oberflaeche(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Still, directory=WEB))
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(args=["--use-angle=swiftshader"])
        expect.set_options(timeout=4000)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()
        cls.server.shutdown()

    def setUp(self):
        self.stil, self.sonst, self.photon, self.osrm = STIL, SONST, lambda r: r.abort(), strecke
        self.fehler = []

    def kontext(self, uhr=None, **k):
        c = self.browser.new_context(viewport={"width": 1200, "height": 800}, timezone_id="Europe/Berlin", locale="de-DE", **k)
        c.set_default_timeout(6000)
        self.addCleanup(c.close)
        c.route(re.compile(r"^https?://(?!127\.0\.0\.1)"), self.fremd)
        c.route("**/daten/karte.json", lambda r: r.fulfill(json=KARTE))
        c.route("**/daten/sonst.json", lambda r: r.fulfill(json=self.sonst) if self.sonst else r.abort())
        if uhr:
            c.clock.install(time=uhr)
        return c

    def fremd(self, r):
        u = r.request.url
        if "openfreemap" in u:
            return r.fulfill(json=self.stil) if self.stil else None  # None: Dienst hängt
        if "photon" in u:
            return self.photon(r)
        if "routed-car" in u:
            return self.osrm(r)
        if "mobidata" in u:
            return r.fulfill(json={"items": []})
        r.abort()

    def seite(self, c=None, ziel="#k=13,51.31,9.51", vorher="", warte=LISTE):
        s = (c or self.kontext()).new_page()
        s.on("pageerror", lambda e: self.fehler.append(str(e)))
        if vorher:
            s.add_init_script(vorher)
        s.goto(f"http://127.0.0.1:{self.server.server_port}/{ziel}")
        if warte:
            s.wait_for_selector(warte)
        return s

    def merkliste(self, s):
        return [g["name"] for g in json.loads(s.evaluate("localStorage.getItem('el-gemerkt')") or "[]")]

    def test_zwei_fenster_behalten_beide_sterne(self):
        c = self.kontext()
        a, b = self.seite(c), self.seite(c)
        for s, art in ((a, "mcdonalds"), (b, "kfc")):
            s.click(f"#liste [data-id^={art}]")
            s.click("[data-tu=merken]")
        self.assertEqual(sorted(self.merkliste(a)), ["KFC", "McDonald's"])
        a.click("[data-tab=gemerkt]")
        expect(a.locator("#gemerkt .eintrag")).to_have_count(2)

    def test_voller_speicher_wird_gemeldet(self):
        s = self.seite(vorher="Storage.prototype.setItem=()=>{throw new DOMException('voll','QuotaExceededError')}")
        s.click(LISTE)
        s.click("[data-tu=merken]")
        expect(s.locator("#meldung")).to_contain_text("Nicht gespeichert")
        expect(s.locator("[data-tu=merken]")).to_have_attribute("aria-pressed", "false")

    def test_gleicher_punkt_oeffnet_den_richtigen_anbieter(self):
        s = self.seite(vorher=gespeichert(filter={"modus": "alle", "marken": ["sonst"]}))
        for name in ("Alpha Strom", "Beta Netz"):
            s.click(f"{LISTE}:has-text('{name}')")
            expect(s.locator("#blatt-titel")).to_have_text(name)

    def test_ladefehler_laesst_filter_stehen(self):
        self.sonst = None
        c = self.kontext()
        s = self.seite(c, vorher=gespeichert(filter={"modus": "alle", "marken": ["enbw", "sonst"]}))
        expect(s.locator("#meldung")).to_contain_text("nicht geladen")
        self.assertIn("sonst", json.loads(s.evaluate("localStorage.getItem('el-filter')"))["marken"])
        self.sonst = SONST
        c.set_offline(True)
        c.set_offline(False)
        expect(s.locator(LISTE)).to_have_count(4)

    def test_merkliste_bleibt_nicht_beim_laden_stehen(self):
        self.sonst = None
        s = self.seite(vorher=gespeichert(gemerkt=[{"id": "sonst:51.30100,9.50100", "name": "Alpha Strom", "ort": "Kassel"}]))
        s.click("[data-tab=gemerkt]")
        expect(s.locator("#gemerkt")).to_contain_text("Gerade nicht geladen")

    def test_alter_stern_findet_seinen_anbieter(self):
        s = self.seite(vorher=gespeichert(gemerkt=[{"id": "sonst:51.30100,9.50100", "name": "Alpha Strom", "ort": "Kassel"}]))
        s.click("[data-tab=gemerkt]")
        expect(s.locator("#gemerkt .eintrag")).to_contain_text("Alpha Strom")

    def test_enter_nimmt_den_getippten_ort(self):
        self.photon = lambda r: orte(r, "Hamm" if "q=Ham&" in r.request.url else "Hamburg")
        s = self.seite()
        s.click("[data-tab=route]")
        s.click("#nach")
        s.keyboard.type("Ham")
        s.wait_for_selector("#v-nach [role=option]")
        s.keyboard.type("burg")
        s.keyboard.press("Enter")
        expect(s.locator("#nach")).to_have_value("Hamburg")

    def test_pfeil_und_enter_waehlen_weiter_den_vorschlag(self):
        self.photon = lambda r: orte(r, "Hamm", "Hameln")
        s = self.seite()
        for tasten, ziel in ((["Enter"], "Hamm"), (["ArrowDown", "ArrowDown", "Enter"], "Hameln")):
            s.fill("#suche", "")
            s.click("#suche")
            s.keyboard.type("Ham")
            s.wait_for_selector("#v-haupt [role=option] >> text=Hameln")
            for t in tasten:
                s.keyboard.press(t)
            expect(s.locator("#suche")).to_have_value(ziel)

    def test_vorschlaege_bleiben_nach_der_wahl_zu(self):
        offen = []
        self.photon = lambda r: orte(r, "Hamm") if "q=Ham&" in r.request.url else offen.append(r)
        s = self.seite()
        s.click("#suche")
        s.keyboard.type("Ham")
        s.wait_for_selector("#v-haupt [role=option]")
        with s.expect_request(re.compile("q=Hamm&")):
            s.keyboard.type("m")
        s.click("#v-haupt [role=option]")
        s.wait_for_timeout(300)
        for r in offen:
            orte(r, "Hamm")
        s.wait_for_timeout(300)
        expect(s.locator("#v-haupt")).to_be_hidden()

    def test_liste_wartet_nicht_auf_die_karte(self):
        self.stil = None
        s = self.seite(warte=None)
        s.wait_for_selector(LISTE, timeout=3000)
        s.click(LISTE)
        expect(s.locator("#blatt")).to_be_visible()

    def test_geteilter_link_faehrt_zum_stopp(self):
        s = self.seite(ziel="#s=mcdonalds:51.30000,9.50000", warte="#blatt:not([hidden])")
        s.wait_for_function("/k=1[4-7]/.test(location.hash)")

    def test_blatt_folgt_der_uhr_und_behaelt_den_fokus(self):
        s = self.seite(self.kontext(ABEND.replace(hour=21, minute=30)))
        s.click("#liste [data-id^=mcdonalds]")
        expect(s.locator(".eckdaten .status")).to_have_text("Schließt um 22:00")
        s.focus("#blatt [data-tu=merken]")
        s.clock.run_for(3600e3)
        expect(s.locator(".eckdaten .status")).to_have_text("Zu, öffnet morgen 10:00")
        self.assertEqual(s.evaluate("document.activeElement.dataset.tu"), "merken")

    def test_alte_abfahrt_ist_erkennbar_und_erneuerbar(self):
        s = self.seite(self.kontext(ABEND), ROUTE, warte=None)
        s.click("[data-tab=route]")
        km = s.locator(".weg .km").first
        expect(km).to_contain_text("19:00")
        expect(s.locator("[data-tu=jetzt]")).to_have_count(0)
        s.clock.run_for(2 * 3600e3)
        expect(km).to_contain_text("19:00")  # wer schon fährt, behält seine Ankunftszeiten
        s.click("[data-tu=jetzt]")
        expect(km).to_contain_text("21:0")
        expect(s.locator("[data-tu=jetzt]")).to_have_count(0)

    def test_spaeter_umweg_der_alten_route_zaehlt_nicht(self):
        alt = []

        def osrm(r):
            if r.request.url.count(";") < 2:
                return strecke(r)
            strecke(r, 7500) if alt else alt.append(r)
        self.osrm = osrm
        s = self.seite(ziel=ROUTE, warte=None)
        s.click("[data-tab=route]")
        s.click(".weg .eintrag")
        s.wait_for_timeout(200)
        s.click("#planen")
        expect(s.locator("#blatt")).to_be_hidden()
        strecke(alt[0], 10800)
        s.wait_for_timeout(200)
        s.click(".weg .eintrag")
        expect(s.locator("#umweg")).to_have_text("5 min Umweg")

    def suche_kassel(self, s):
        self.photon = lambda r: r.fulfill(json={"features": [{"properties": {"name": "Kassel", "countrycode": "DE", "type": "city"}, "geometry": {"coordinates": [9.48, 51.26]}}]})
        s.fill("#suche", "Kassel")
        s.click("#v-haupt [role=option]")

    def test_suche_zeigt_punkt_und_umkreis(self):
        s = self.seite()  # McDonald's liegt 4,7 km vom gesuchten Punkt entfernt, KFC 7,2 km
        self.suche_kassel(s)
        expect(s.locator(".ziel")).to_be_visible()
        expect(s.locator("#lage")).to_have_text("2 Stopps bis 10 km um Kassel")
        s.click("#umkreis [data-w='5000']")
        expect(s.locator(LISTE)).to_have_count(1)
        expect(s.locator(LISTE)).to_contain_text("McDonald's")
        s.wait_for_function("/k=1[12]/.test(location.hash)")  # der Kreis füllt das Bild
        s.reload()
        s.wait_for_selector(LISTE)
        expect(s.locator("#umkreis-wahl")).to_be_hidden()
        self.suche_kassel(s)
        expect(s.locator("#lage")).to_have_text("1 Stopp bis 5 km um Kassel")
        s.fill("#suche", "")
        expect(s.locator(".ziel")).to_have_count(0)
        expect(s.locator("#umkreis-wahl")).to_be_hidden()

    def test_umkreis_ruht_auf_der_route(self):
        s = self.seite(ziel=ROUTE, warte=None)
        s.wait_for_selector("#lage:has-text('Astadt')")
        self.suche_kassel(s)
        expect(s.locator(".ziel")).to_have_count(0)
        s.click("[data-tab=route]")
        s.click("#route-leer")
        expect(s.locator(".ziel")).to_be_visible()

    def test_route_zuruecksetzen(self):
        s = self.seite(ziel=ROUTE, warte=None)
        s.click("[data-tab=route]")
        s.wait_for_selector(".weg .eintrag")
        s.fill("#abfahrt", "2027-01-13T08:00")
        s.click("#route-leer")
        for feld in ("#von", "#nach", "#abfahrt"):
            expect(s.locator(feld)).to_have_value("")
        for weg in ("#route-ergebnis", "#route-leer", "#abfahrt-jetzt"):
            expect(s.locator(weg)).to_be_hidden()
        s.wait_for_function("!location.hash.includes('r=')")
        s.click("#planen")
        expect(s.locator("#route-fehler")).to_contain_text("Wähle einen Start")

    def test_zuruecksetzen_waehrend_die_strecke_berechnet_wird(self):
        offen = []
        self.osrm = offen.append
        s = self.seite(ziel=ROUTE, warte=None)
        s.click("[data-tab=route]")
        expect(s.locator("#planen")).to_be_disabled()
        s.click("#route-leer")
        expect(s.locator("#planen")).to_be_enabled()
        strecke(offen[0])
        s.wait_for_timeout(400)
        expect(s.locator("#route-ergebnis")).to_be_hidden()
        expect(s.locator("#von")).to_have_value("")

    def test_fahrzeit_ohne_webgl(self):
        c = self.kontext(geolocation={"latitude": 51.31, "longitude": 9.51}, permissions=["geolocation"])
        s = self.seite(c, vorher="const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){return /webgl/.test(t)?null:g.call(this,t,...a)}")
        s.click(LISTE)
        s.click("#anfahrt")
        expect(s.locator("#anfahrt")).to_contain_text("2 h 00")
        self.assertEqual(s.text_content("#meldung"), "")

    def tearDown(self):
        self.assertEqual(self.fehler, [], "Fehler im Browser")


if __name__ == "__main__":
    unittest.main()
