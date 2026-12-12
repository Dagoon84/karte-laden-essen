#!/usr/bin/env python3
"""Holt Ladesäulen (EnBW, Lidl, Aral, Tesla, Ionity, E.ON) und Restaurants (McDonald's, KFC, Burger King) in Deutschland
aus OpenStreetMap (Overpass) und schreibt kompakte JSON-Dateien nach web/daten/.

Aufruf: python3 abruf.py   (nur Standardbibliothek; wöchentlich per systemd-Timer)
"""
import json, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone
from pathlib import Path

ZIEL = Path(__file__).resolve().parent / "web" / "daten"
SERVER = ["https://overpass-api.de/api/interpreter",
          "https://overpass.kumi.systems/api/interpreter",
          "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]
DE = 'area["ISO3166-1"="DE"][admin_level=2]->.de;'

def lader(name, wikidata):
    return DE + "(" + "".join(f'nwr["amenity"="charging_station"]["{k}"~"{name}",i](area.de);' for k in ("operator", "network", "brand")) + \
        f'nwr["amenity"="charging_station"]["operator:wikidata"="{wikidata}"](area.de););'


def essen(name, wikidata):
    return DE + f'(nwr["brand:wikidata"="{wikidata}"](area.de);nwr["name"~"^{name}",i]["amenity"~"fast_food|restaurant"](area.de););'


# art: (Abfrage, Typ, Mindestleistung kW für Ladesäulen, Mindestanzahl Treffer)
ABFRAGEN = {
    "enbw": (lader("EnBW", "Q675470"), "lader", 0, 100),
    "lidl": (lader("Lidl", "Q151954"), "lader", 23.0001, 20),  # Säulen > 23 kW + ohne Leistungsangabe
    "aral": (lader("Aral", "Q565734"), "lader", 0, 50),   # Aral pulse
    "tesla": (lader("Tesla", "Q478214"), "lader", 0, 50),  # Supercharger + Destination Charger
    "ionity": (lader("Ionity", "Q42717773"), "lader", 0, 50),
    "eon": (lader("^E\\\\.?[ -]?ON( |$)", "Q270223"), "lader", 0, 50),  # E.ON Drive, „E.On“ usw.
    "mcdonalds": (essen("McDonald", "Q38076"), "essen", 0, 100),
    "kfc": (essen("KFC", "Q524757"), "essen", 0, 20),
    "burgerking": (essen("Burger King", "Q177054"), "essen", 0, 100),
}
NAMEN = {"enbw": "EnBW", "lidl": "Lidl", "aral": "Aral pulse", "tesla": "Tesla", "ionity": "Ionity", "eon": "E.ON", "mcdonalds": "McDonald's", "kfc": "KFC", "burgerking": "Burger King"}


def overpass(q):
    daten = urllib.parse.urlencode({"data": "[out:json][timeout:300];" + q + "out center tags;"}).encode()
    warte = 15
    for versuch in range(8):
        url = SERVER[versuch % len(SERVER)]
        try:
            req = urllib.request.Request(url, data=daten, headers={
                "User-Agent": "karte-laden-essen/1.0 (github.com/Dagoon84/karte-laden-essen)", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=330) as r:
                return json.load(r)["elements"]
        except Exception as e:
            print(f"  {url}: {e} – neuer Versuch in {warte}s", file=sys.stderr)
            time.sleep(warte)
            warte = min(warte * 2, 240)
    raise SystemExit("Overpass nicht erreichbar")


def kw(t):
    """Größte Ladeleistung in kW aus den socket:*:output-Tags."""
    best = 0.0
    for k, v in t.items():
        if k.endswith(":output") or k == "charging_station:output":
            try:
                best = max(best, float(str(v).lower().replace("kw", "").replace(",", ".").split(";")[0].strip()))
            except ValueError:
                pass
    return round(best) or None


def adresse(t):
    s = " ".join(x for x in (t.get("addr:street"), t.get("addr:housenumber")) if x)
    o = " ".join(x for x in (t.get("addr:postcode"), t.get("addr:city")) if x)
    return ", ".join(x for x in (s, o) if x)


def punkte(art, typ, min_kw, elemente):
    aus, gesehen = [], set()
    for e in elemente:
        key = (e["type"], e["id"])
        if key in gesehen:
            continue
        gesehen.add(key)
        lat = e.get("lat") or e.get("center", {}).get("lat")
        lon = e.get("lon") or e.get("center", {}).get("lon")
        if lat is None:
            continue
        t = e.get("tags", {})
        p = {"la": round(lat, 5), "lo": round(lon, 5), "a": adresse(t)}
        if typ == "lader":
            p["kw"] = kw(t)
            if min_kw and p["kw"] is not None and p["kw"] < min_kw:
                continue  # bekannte Leistung zu klein; ohne Angabe bleibt drin (Frontend markiert sie)
            p["n"] = int(t["capacity"]) if str(t.get("capacity", "")).isdigit() else None
            p["t"] = t.get("name") or f"{NAMEN[art]} Ladestation"
        else:
            p["t"] = t.get("name") or NAMEN[art]
            p["dr"] = t.get("drive_through") == "yes"
            p["h"] = t.get("opening_hours", "")
        aus.append(p)
    return aus


def zusammenfassen(punkte, name, radius=80):
    """Ladepunkte desselben Anbieters, die max. `radius` m auseinanderliegen, zu einem Standort zusammenfassen
    (OSM erfasst oft jede Säule einzeln). Höchste Leistung gilt, Ladepunkte werden addiert."""
    import math
    raster, standorte = {}, []
    for p in punkte:
        gx, gy = int(p["la"] * 1000), int(p["lo"] * 1000)  # Raster ~110 m
        ziel = None
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for s in raster.get((gx + i, gy + j), []):
                    d = math.hypot((s["lo"] - p["lo"]) * math.cos(math.radians(p["la"])), s["la"] - p["la"]) * 111320
                    if d <= radius:
                        ziel = s
                        break
                if ziel: break
            if ziel: break
        if not ziel:
            neu = dict(p, anz=1)
            standorte.append(neu)
            raster.setdefault((gx, gy), []).append(neu)
            continue
        ziel["anz"] += 1
        if p["kw"] and (ziel["kw"] or 0) < p["kw"]:
            ziel["kw"] = p["kw"]
        if p["n"]:
            ziel["n"] = (ziel["n"] or 0) + p["n"]
        if not ziel["a"] and p["a"]:
            ziel["a"] = p["a"]
        if ziel["t"].endswith("Ladestation") and not p["t"].endswith("Ladestation"):
            ziel["t"] = p["t"]
    for s in standorte:
        if s["anz"] == 1:
            del s["anz"]
    return standorte


def main():
    ZIEL.mkdir(parents=True, exist_ok=True)
    meta = {"stand": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    alt = ZIEL / "meta.json"
    meta.update({k: v for k, v in (json.loads(alt.read_text()) if alt.exists() else {}).items() if k in ABFRAGEN})
    nur = set(sys.argv[1:]) or set(ABFRAGEN)  # z. B. "python3 abruf.py kfc lidl"
    for art, (q, typ, min_kw, mindest) in ABFRAGEN.items():
        if art not in nur:
            continue
        print(f"Lade {art} …", file=sys.stderr)
        p = punkte(art, typ, min_kw, overpass(q))
        if typ == "lader":
            p = zusammenfassen(p, NAMEN[art])
        if len(p) < mindest:
            raise SystemExit(f"{art}: nur {len(p)} Punkte – alte Daten bleiben")
        tmp = ZIEL / f"{art}.json.tmp"
        tmp.write_text(json.dumps(p, ensure_ascii=False, separators=(",", ":")))
        tmp.replace(ZIEL / f"{art}.json")
        meta[art] = len(p)
        print(f"  {len(p)} Punkte", file=sys.stderr)
        time.sleep(10)
    (ZIEL / "meta.json").write_text(json.dumps(meta))


if __name__ == "__main__":
    main()
