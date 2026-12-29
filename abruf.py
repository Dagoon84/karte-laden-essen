#!/usr/bin/env python3
"""Baut die Datendateien der Karte: web/daten/karte.json und sonst.json (alle übrigen Anbieter)

Quellen
  1. OpenStreetMap (Overpass)      – Restaurants mit Öffnungszeiten, Ladesäulen mit genauer Lage
  2. Ladesäulenregister der BNetzA – alle gemeldeten Ladesäulen mit Adresse und Leistung (CC BY 4.0)
     Unglaubwürdige Koordinaten werden über die Adresse berichtigt (Nominatim, OSM-Daten)

Beide Rohstände liegen verdichtet in web/daten/quelle/. Fällt eine Quelle aus, wird ihr letzter
Stand weiterverwendet; die jeweils andere Quelle wird trotzdem aktualisiert.

Aufruf (nur Standardbibliothek):
  python3 abruf.py            alles neu holen
  python3 abruf.py --sparsam  nur holen, was fehlt oder älter als 8 Tage ist (für Code-Änderungen)
"""
import csv
import io
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

FORMAT = 2
ZIEL = Path(__file__).resolve().parent / "web" / "daten"
QUELLE = ZIEL / "quelle"
KENNUNG = {"User-Agent": "karte-laden-essen/2.0 (github.com/Dagoon84/karte-laden-essen)"}

OVERPASS = ["https://overpass-api.de/api/interpreter",
            "https://overpass.private.coffee/api/interpreter",
            "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]
NOMINATIM = "https://nominatim.openstreetmap.org/search"
ADRESSEN = Path(__file__).resolve().parent / "adressen.json"  # Grundstock schon gesuchter Adressen, neue merkt sich die Quelldatei
REGISTER_SEITE = "https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/E-Mobilitaet/start.html"

# Anbieter: Muster für die OSM-Tags operator/network/brand, Wikidata-Kennung, Muster für den Betreiber im Register,
# Mindestzahl Standorte (Schutz vor halben Antworten)
LADER = {
    "enbw":   (r"enbw", "Q675470", r"^EnBW", 1000),
    "aral":   (r"\baral\b", "Q565734", r"^BP Europa", 250),
    "tesla":  (r"tesla", "Q478214", r"^Tesla Germany", 250),
    "ionity": (r"ionity", "Q42717773", r"^IONITY", 120),
    "eon":    (r"^e\.? ?-?on( |$)", "Q270223", r"^E\.ON", 300),
}
ESSEN = {
    "mcdonalds":  (r"^McDonald", "Q38076", 1000),
    "kfc":        (r"^KFC", "Q524757", 150),
    "burgerking": (r"^Burger King", "Q177054", 500),
}

DE = '[out:json][timeout:180];area["ISO3166-1"="DE"][admin_level=2]->.de;'
FRAGE_LADER = DE + (
    'nwr["amenity"="charging_station"][~"^(operator|network|brand|operator:wikidata)$"~'
    '"enbw|aral|tesla|ionity|e\\\\.? ?-?on( |$)|^(' + "|".join(v[1] for v in LADER.values()) + ')$",i](area.de);'
    "out center tags;")
FRAGE_ESSEN = DE + "(" + "".join(f'nwr["brand:wikidata"="{v[1]}"](area.de);' for v in ESSEN.values()) + \
    'nwr["amenity"="fast_food"]["name"~"^(McDonald|KFC|Burger King)",i](area.de););out center tags;'


def melde(*text):
    print(*text, file=sys.stderr, flush=True)


# ── Geometrie ───────────────────────────────────────────────────────────────
def meter(a, b):
    return math.hypot((b["lo"] - a["lo"]) * math.cos(math.radians((a["la"] + b["la"]) / 2)), b["la"] - a["la"]) * 111320


class Raster:
    """Schnelle Umkreissuche; Zellen von 0,01° (≈ 1,1 × 0,7 km)."""

    def __init__(self, punkte=()):
        self.z = {}
        for p in punkte:
            self.dazu(p)

    def dazu(self, p):
        self.z.setdefault((int(p["la"] * 100), int(p["lo"] * 100)), []).append(p)

    def nah(self, p, radius):
        w = math.ceil(radius / 640)
        x, y = int(p["la"] * 100), int(p["lo"] * 100)
        treffer = []
        for i in range(-w, w + 1):
            for j in range(-w, w + 1):
                for q in self.z.get((x + i, y + j), ()):
                    d = meter(p, q)
                    if d <= radius:
                        treffer.append((d, q))
        return sorted(treffer, key=lambda t: t[0])


# ── Quelle 1: OpenStreetMap ─────────────────────────────────────────────────
def overpass(frage, mindest, frist=900):
    """frist: nach so vielen Sekunden aufgeben, damit die Action in ihrer Zeit bleibt und der letzte Stand gilt"""
    daten = urllib.parse.urlencode({"data": frage}).encode()
    ende = time.monotonic() + frist
    for versuch in range(9):
        rest = ende - time.monotonic()
        if rest <= 0:
            break
        url = OVERPASS[versuch % len(OVERPASS)]
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=daten, headers=KENNUNG), timeout=min(240, rest)) as r:
                antwort = json.load(r)
            if "error" in antwort.get("remark", ""):  # abgebrochen, es fehlen Einträge
                raise ValueError(antwort["remark"])
            if len(antwort["elements"]) < mindest:
                raise ValueError(f"nur {len(antwort['elements'])} Treffer ({antwort.get('remark', 'ohne Hinweis')})")
            return antwort["elements"]
        except Exception as e:
            warte = min(10 * 2 ** (versuch // len(OVERPASS)), 60)
            melde(f"  {url}: {e} – weiter in {warte} s")
            time.sleep(warte)
    raise RuntimeError("Overpass nicht erreichbar")


def lage(e):
    c = e if "lat" in e else e.get("center") or {}
    return {"la": round(c["lat"], 5), "lo": round(c["lon"], 5)} if "lat" in c else None


def adresse(t):
    return (" ".join(x for x in (t.get("addr:street"), t.get("addr:housenumber")) if x),
            " ".join(x for x in (t.get("addr:postcode"), t.get("addr:city")) if x))


def zahl(text):
    m = re.match(r"\s*(\d+(?:[.,]\d+)?)", str(text or ""))
    return float(m[1].replace(",", ".")) if m else 0.0


def osm_lader(elemente):
    aus = {art: [] for art in LADER}
    for e in elemente:
        t, p = e.get("tags", {}), lage(e)
        if not p:
            continue
        kap = t.get("capacity", "")
        p["kw"] = round(max([zahl(v) for k, v in t.items() if k.endswith(":output")] or [0]))
        p["n"] = int(kap) if kap.isdigit() and int(kap) <= 60 else 0  # „1000“ meint dort die Leistung
        if p["kw"] > 1500:  # in Watt eingetragen
            p["kw"] = round(p["kw"] / 1000)
        p["s"], p["o"] = adresse(t)
        for art, (muster, wikidata, _, _) in LADER.items():
            if t.get("operator:wikidata") == wikidata or any(
                    re.search(muster, t.get(k, ""), re.I) for k in ("operator", "network", "brand")):
                aus[art].append(dict(p))
    return {art: gruppiere(liste) for art, liste in aus.items()}


def osm_essen(elemente):
    aus = {art: [] for art in ESSEN}
    raster = {art: Raster() for art in ESSEN}
    # Einträge mit den meisten Angaben zuerst: doppelt erfasste Filialen (Punkt + Gebäude) behalten den besseren
    for e in sorted(elemente, key=lambda e: -len(e.get("tags", {}))):
        t, p = e.get("tags", {}), lage(e)
        # nur echte Restaurants – keine Spielplätze, Parkplätze, Verwaltungen, Baustellen
        if not p or t.get("amenity") not in ("fast_food", "restaurant"):
            continue
        zeiten = " ".join(t.get("opening_hours", "").split())
        if zeiten.lower() in ("closed", "off"):  # dauerhaft geschlossen
            continue
        for art, (muster, wikidata, _) in ESSEN.items():
            if t.get("brand:wikidata") != wikidata and not re.search(muster, t.get("name", ""), re.I):
                continue
            if raster[art].nah(p, 40):
                break
            p["s"], p["o"] = adresse(t)
            p["h"] = zeiten
            p["d"] = int(t.get("drive_through") == "yes")
            p["r"] = int(t.get("wheelchair") == "yes")
            zusatz = re.sub(r"(?i)^(mc ?donald['’`]?s|burger king|kfc)\s*[&/]?\s*(mc ?caf[eé])?[\s\-–:]*", "", t.get("name", "")).strip()
            p["z"] = zusatz if len(zusatz) > 2 else ""
            aus[art].append(p)
            raster[art].dazu(p)
            break
    return aus


def gruppiere(punkte, radius=80):
    """Säulen desselben Anbieters, die höchstens `radius` m auseinanderliegen, werden ein Standort."""
    raster, orte = Raster(), []
    for p in punkte:
        nah = raster.nah(p, radius)
        if not nah:
            orte.append(p)
            raster.dazu(p)
            continue
        z = nah[0][1]
        z["kw"] = max(z["kw"], p["kw"])
        z["n"] += p["n"]
        if "hpc" in p:
            z["hpc"] += p["hpc"]
        for k in ("s", "o", "ab"):
            if k in p:
                z[k] = z[k] or p[k]
    return orte


def hole_osm():
    melde("OpenStreetMap: Restaurants …")
    essen = osm_essen(overpass(FRAGE_ESSEN, 1500))
    for art, (*_, mindest) in ESSEN.items():
        if len(essen[art]) < mindest:
            raise RuntimeError(f"{art}: nur {len(essen[art])} Restaurants")
    melde("OpenStreetMap: Ladesäulen …")
    return {"lader": osm_lader(overpass(FRAGE_LADER, 2000)), "essen": essen}


# ── Quelle 2: Ladesäulenregister ────────────────────────────────────────────
def autobahn(text):
    m = re.search(r"\bBAB ?(\d{1,3})\b", text) or re.search(r"(?:an der|autobahn|raststätte)\b.*?\bA ?(\d{1,3})\b", text, re.I)
    return f"A {m[1]}" if m else ""


def kurzname(betreiber):
    """"Lidl Dienstleistung GmbH & Co. KG" → "Lidl" – Rechtsformen und Füllwörter weg, der Rest bleibt lesbar"""
    n = re.sub(r"\S+@\S+|\bwww\.\S+", "", " ".join(betreiber.split()))
    n = re.sub(r"^(.{4,}?) \1$", r"\1", n)
    n = re.sub(r"(?i)\s*\(haftungsbeschränkt\)|\s*([&+]|\bu\.)\s*Co\s?\.?\s*(KG|oHG|KGaA)\b.*|\s+(g?GmbH|mbH|AG|SE|KG|KGaA|oHG|OHG|UG|eG|e\.\s?G\.|e\.\s?V\.|e\.\s?K\.|GbR|AöR|Aktiengesellschaft|Limited|Ltd\.?|B\.V\.)(?=\W|$)", "", n)
    n = re.sub(r"(?i)\s+(Deutschland|Germany|Dienstleistung|Immobilienverwaltungs-SE|Gesellschaft für verteilte Energiesysteme|Charging Solutions Deutschland|Public 1)\b", "", n)
    # was vor „GmbH“ übrig bleibt: „Lorenz Hotelbetriebs“, „Riedl Verwaltungs“
    n = re.sub(r"(?i)\bhotelbetriebs(?=-|$)", "Hotel", n)
    n = re.sub(r"(?i)(\s+(Stiftung|Holding|und|&|u\.|\S+-|\S*(ungs|triebs|handels|schafts)))+$", "", n)
    return n.strip(" ,-&") or betreiber


def norm(text):
    return re.sub(r"[^a-z0-9äöü]", "", text.lower().replace("ß", "ss").replace("strasse", "str"))


def suche_adresse(p):
    """Mögliche Lagen einer Adresse → [[Breite, Länge, Postleitzahl], …]; ohne Postleitzahl gesucht, denn auch die kann falsch sein"""
    if not p["s"] or not p["ort"]:
        return []
    frage = urllib.parse.urlencode({"street": p["s"], "city": p["ort"], "countrycodes": "de", "format": "jsonv2", "addressdetails": 1, "limit": 10})
    with urllib.request.urlopen(urllib.request.Request(f"{NOMINATIM}?{frage}", headers=KENNUNG), timeout=30) as r:
        treffer = json.load(r)
    return [[round(float(t["lat"]), 5), round(float(t["lon"]), 5), t.get("address", {}).get("postcode", "")] for t in treffer]


def waehle(p, treffer):
    """Treffer nahe der gemeldeten Lage bestätigt sie; sonst zählt der mit passender Postleitzahl (Zahlendreher am Ende erlaubt)"""
    for n in (5, 2):
        for la, lo, plz in treffer:
            if plz and plz[:n] == p["plz"][:n]:
                return {"la": la, "lo": lo}
    return None


def fragwuerdig(zeilen):
    """Koordinaten, die nicht zur eigenen Adresse passen: Säulen anderer Betreiber mit gleicher Postleitzahl, gleichem Ort
    oder gleichem Kreis stehen alle weit weg, oder ein Betreiber hat Säulen vieler Orte auf denselben Punkt gelegt.
    → [(Zeile, km bis zum nächsten passenden Nachbarn)]"""
    gleich = {k: defaultdict(list) for k in ("plz", "ort", "kreis")}
    punkt = defaultdict(set)
    for p in zeilen:
        punkt[p["la"], p["lo"]].add(p["plz"])
        for k in gleich:
            gleich[k][p[k]].append(p)

    def fern(p, k):
        return min((meter(p, q) / 1000 for q in gleich[k][p[k]] if q["b"] != p["b"]), default=None)

    aus = []
    for p in zeilen:
        if not (47.2 < p["la"] < 55.1 and 5.8 < p["lo"] < 15.1):
            aus.append((p, 999))
            continue
        plz = fern(p, "plz")
        if plz is None or plz > 8:
            ort = fern(p, "ort")
            if ort is None or ort > 8:
                da = [d for d in (plz, ort, fern(p, "kreis")) if d is not None]
                if da and (min(da) > 8 or (plz or 0) > 15 and (ort or 0) > 15):
                    aus.append((p, min(da)))
                    continue
        if len(punkt[p["la"], p["lo"]]) >= 3:
            aus.append((p, 0))
    return aus


def berichtige(zeilen, bekannt):
    """Fragwürdige Lagen über die Adresse prüfen. Liegt die Adresse woanders, gilt sie; ist sie nicht zu finden und
    die Koordinate klar falsch, entfällt der Eintrag. bekannt: Suchergebnisse früherer Läufe, damit jede Adresse nur
    einmal gefragt wird (Nominatim erlaubt eine Anfrage pro Sekunde)."""
    adressen, raus, zahlen, pannen = {}, set(), Counter(), 0
    for p, km in fragwuerdig(zeilen):
        k = f'{p["s"]}|{p["o"]}'
        if k not in adressen:
            if k in bekannt:
                adressen[k] = bekannt[k]
            elif pannen < 3 and zahlen["Anfragen"] < 900:
                zahlen["Anfragen"] += 1
                try:
                    adressen[k] = suche_adresse(p)
                    pannen = 0
                except Exception as e:
                    pannen += 1
                    melde(f"  Adresssuche: {e}")
                time.sleep(1.2)
        treffer, ziel = adressen.get(k, []), None
        # gleicher Punkt für viele Orte (km = 0): dort ist schon eine kleine Abweichung verdächtig
        if any(meter(p, {"la": t[0], "lo": t[1]}) <= (2000 if km else 300) for t in treffer):
            zahlen["bestätigt"] += 1
        elif ziel := waehle(p, treffer):
            p.update(ziel)
            zahlen["verschoben"] += 1
        elif km > 10 and (k in adressen or km == 999):  # ohne Antwort der Adresssuche bleibt der Eintrag stehen
            raus.add(id(p))
            zahlen["entfernt"] += 1
        else:
            zahlen["ungeklärt, belassen"] += 1
    melde("  Lagen geprüft:", ", ".join(f"{n} {was}" for was, n in zahlen.items()))
    return [p for p in zeilen if id(p) not in raus], adressen


def hole_register():
    melde("Bundesnetzagentur: Ladesäulenregister …")

    def lies(url, frist):
        with urllib.request.urlopen(urllib.request.Request(url, headers=KENNUNG), timeout=frist) as r:
            return r.read()

    seite = lies(REGISTER_SEITE, 60).decode("utf-8", "replace")
    links = re.findall(r'https://data\.bundesnetzagentur\.de/[^"\s]*Ladesaeulenregister[^"\s]*\.csv', seite)
    if not links:
        raise RuntimeError("kein CSV-Link auf der Registerseite")
    url = max(links, key=lambda u: re.findall(r"\d{4}-\d\d-\d\d", u) or [""])
    tag = (re.findall(r"\d{4}-\d\d-\d\d", url) or [""])[0]
    zeilen = csv.reader(io.StringIO(lies(url, 300).decode("utf-8-sig", "replace"), newline=""), delimiter=";")
    kopf = next(z for z in zeilen if z and z[0] == "Ladeeinrichtungs-ID")
    aus, orte, sonst, alle, namen = {art: [] for art in LADER}, Counter(), {}, [], {}
    stecker = [i for i, k in enumerate(kopf) if k.startswith("Nennleistung Stecker")]
    i = {k: kopf.index(k) for k in ("Betreiber", "Status", "Anzahl Ladepunkte", "Straße", "Hausnummer", "Adresszusatz",
                                    "Postleitzahl", "Ort", "Kreis/kreisfreie Stadt", "Breitengrad", "Längengrad")}
    for z in zeilen:
        if len(z) <= i["Längengrad"]:
            continue
        if z[i["Status"]] != "In Betrieb":
            continue
        kw = [zahl(z[s]) for s in stecker if s < len(z)]
        alle.append({"la": round(zahl(z[i["Breitengrad"]]), 5), "lo": round(zahl(z[i["Längengrad"]]), 5), "kw": round(max(kw or [0])),
                     "n": int(zahl(z[i["Anzahl Ladepunkte"]])), "hpc": sum(k >= 150 for k in kw),
                     "s": f'{z[i["Straße"]].strip()} {z[i["Hausnummer"]].strip()}'.strip().removesuffix(" 0"),
                     "o": f'{z[i["Postleitzahl"]].strip()} {z[i["Ort"]].strip()}'.strip(), "ab": autobahn(z[i["Adresszusatz"]] + " " + z[i["Straße"]]),
                     "b": z[i["Betreiber"]].strip(), "plz": z[i["Postleitzahl"]].strip(), "ort": z[i["Ort"]].strip(), "kreis": z[i["Kreis/kreisfreie Stadt"]].strip()})
    bekannt = {}
    for pfad in (ADRESSEN, QUELLE / "register.json"):
        try:
            d = json.loads(pfad.read_text(encoding="utf-8"))
            bekannt.update(d.get("adressen", {}))
        except (OSError, ValueError):
            pass
    alle, adressen = berichtige(alle, bekannt)
    for p in alle:
        orte[(round(p["la"], 2), round(p["lo"], 2), p["o"])] += 1
        betreiber = p.pop("b")
        for k in ("plz", "ort", "kreis"):
            del p[k]
        art = next((art for art, (_, _, muster, _) in LADER.items() if re.search(muster, betreiber, re.I)), None)
        if art:
            aus[art].append(p)
        else:
            name = kurzname(betreiber)
            sonst.setdefault(namen.setdefault(norm(name) or name, name), []).append(p)  # „CUBOS Service“ = „Cubos Service“
    aus = {art: gruppiere(liste) for art, liste in aus.items()}
    for art, (*_, mindest) in LADER.items():
        if len(aus[art]) < mindest * 0.7:
            raise RuntimeError(f"{art}: nur {len(aus[art])} Standorte im Register")
    sonst = {name: gruppiere(liste) for name, liste in sorted(sonst.items())}
    if sum(map(len, sonst.values())) < 30000:
        raise RuntimeError("zu wenige sonstige Standorte im Register")
    # je Rasterfeld der häufigste Ort – damit bekommen Restaurants ohne Adresse einen Ortsnamen
    felder = {}
    for (la, lo, name), n in orte.items():
        if n > felder.get((la, lo), (0, ""))[0]:
            felder[(la, lo)] = (n, name)
    return {"tag": tag, "lader": aus, "sonst": verdichte(sonst), "adressen": adressen, "orte": [[la, lo, name] for (la, lo), (_, name) in sorted(felder.items())]}


def verdichte(sonst):
    """Zehntausende Standorte klein halten: Namen und Orte nur einmal, Autobahn nur wo vorhanden.
    l: [Breite, Länge, kW, Ladepunkte, davon ≥ 150 kW, Straße, Nr. Ort, Nr. Anbieter(, Autobahn)]"""
    orte, zeilen = {}, []
    for nr, liste in enumerate(sonst.values()):
        for p in liste:
            zeilen.append([p["la"], p["lo"], p["kw"], p["n"], p["hpc"], p["s"], orte.setdefault(p["o"], len(orte)), nr] + ([p["ab"]] if p["ab"] else []))
    return {"anbieter": list(sonst), "orte": list(orte), "l": sorted(zeilen)}


# ── Zusammenführen ──────────────────────────────────────────────────────────
def verbinde(osm, register):
    """Registerstandort und OSM-Standort desselben Anbieters paaren (nächste zuerst, höchstens 200 m).
    Lage kommt aus OSM (genauer), Leistung/Ladepunkte/Adresse aus dem Register."""
    raster = Raster(osm)
    paare = sorted(((d, i, id(q), q) for i, p in enumerate(register) for d, q in raster.nah(p, 200)), key=lambda t: t[:2])
    partner, vergeben = {}, set()
    for _, i, k, q in paare:
        if i not in partner and k not in vergeben:
            partner[i] = q
            vergeben.add(k)
    aus = []
    for i, p in enumerate(register):
        q = partner.get(i)
        aus.append({**p, "la": q["la"], "lo": q["lo"], "kw": p["kw"] or q["kw"], "n": p["n"] or q["n"]} if q else p)
    amtlich = Raster(register)
    aus += [{**q, "hpc": 0, "ab": "", "nur_osm": 1} for q in osm if id(q) not in vergeben and not amtlich.nah(q, 120)]
    return aus


def baue(osm, register):
    lader, essen = {}, {}
    for art in LADER:
        # [Breite, Länge, kW, Ladepunkte, davon ≥ 150 kW, Straße, Ort, Autobahn, 1 = nur in OSM]
        lader[art] = [[p["la"], p["lo"], p["kw"], p["n"], p["hpc"], p["s"], p["o"], p["ab"], p.get("nur_osm", 0)]
                      for p in verbinde(osm["lader"][art], register["lader"][art])]
    felder = Raster({"la": la, "lo": lo, "name": name} for la, lo, name in register["orte"])
    for art in ESSEN:
        # [Breite, Länge, Straße, Ort, Öffnungszeiten, 1 = Drive-in + 2 = rollstuhlgerecht, Namenszusatz]
        essen[art] = []
        for p in osm["essen"][art]:
            nah = [] if p["o"] else felder.nah(p, 4000)
            essen[art].append([p["la"], p["lo"], p["s"], p["o"] or (nah[0][1]["name"] if nah else ""),
                               p["h"], p["d"] + 2 * p["r"], p["z"]])
    return {"format": FORMAT, "stand": {"osm": osm["stand"], "register": register["tag"]}, "lader": lader, "essen": essen,
            "sonst": len(register.get("sonst", {}).get("l", []))}


# ── Ablauf ──────────────────────────────────────────────────────────────────
def schreibe(pfad, daten):
    pfad.parent.mkdir(parents=True, exist_ok=True)
    tmp = pfad.with_suffix(".tmp")
    tmp.write_text(json.dumps(daten, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(pfad)


def quelle(name, holen, sparsam, braucht=()):
    pfad = QUELLE / f"{name}.json"
    alt = None
    try:
        alt = json.loads(pfad.read_text(encoding="utf-8"))
        if alt.get("format") != FORMAT:
            alt = None
    except (OSError, ValueError):
        pass
    jetzt = datetime.now(timezone.utc)
    if sparsam and alt and all(k in alt for k in braucht) and jetzt - datetime.fromisoformat(alt["stand"]) < timedelta(days=8):
        melde(f"{name}: Stand {alt['stand'][:10]} wird weiterverwendet")
        return alt
    try:
        neu = {"format": FORMAT, "stand": jetzt.isoformat(timespec="seconds"), **holen()}
    except Exception as e:
        if not alt:
            raise SystemExit(f"{name}: {e} – und kein älterer Stand vorhanden")
        print(f"::warning::{name} nicht aktualisiert ({e}) – Stand {alt['stand'][:10]} bleibt")
        return alt
    schreibe(pfad, neu)
    return neu


def main():
    sparsam = "--sparsam" in sys.argv[1:]
    register = quelle("register", hole_register, sparsam, ["sonst", "adressen"])
    osm = quelle("osm", hole_osm, sparsam)
    karte = baue(osm, register)
    schreibe(ZIEL / "karte.json", karte)
    schreibe(ZIEL / "sonst.json", register.get("sonst", {"anbieter": [], "orte": [], "l": []}))
    melde(f"  {'sonstige':11}{karte['sonst']:6}")
    for gruppe in ("lader", "essen"):
        for art, punkte in karte[gruppe].items():
            melde(f"  {art:11}{len(punkte):6}")


if __name__ == "__main__":
    main()
