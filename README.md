# 🗺️ Essen & Laden

Interaktive Deutschlandkarte mit Ladesäulen und Schnellrestaurants – und einem **Kombi-Filter**: nur Restaurants, die eine Ladesäule in der Nähe haben (50 m – 1 km einstellbar).

**Live:** https://dagoon84.github.io/karte-laden-essen/

## Inhalt
- ⚡ **Laden:** EnBW, Lidl (> 23 kW bzw. ohne kW-Angabe, mit „?“ markiert), Aral, Tesla, Ionity, E.ON – große Kreise = ≥ 150 kW
- 🍴 **Essen:** McDonald's, KFC, Burger King
- Jede Ebene einzeln schaltbar, Kombi-Knopf ⚡🍴, Entfernungs-Regler am rechten Rand
- 📍 Eigener Standort über das Browser-GPS (die Position verlässt das Gerät nicht)
- Route per Klick in Google Maps
- Handy- und Desktop-Ansicht automatisch

## Wie es funktioniert
- Reine statische Seite (HTML/JS, [Leaflet](https://leafletjs.com) + MarkerCluster), kein Server, keine Cookies, nichts wird gespeichert außer der Regler-Einstellung im eigenen Browser.
- `abruf.py` (nur Python-Standardbibliothek) holt die Standorte per [Overpass API](https://overpass-api.de) aus OpenStreetMap, anhand der `brand:wikidata`-/`operator:wikidata`-Tags. Ladepunkte desselben Anbieters im Umkreis von 80 m werden zu einem Standort zusammengefasst.
- Eine GitHub Action führt `abruf.py` jeden Sonntag aus und veröffentlicht die Seite neu auf GitHub Pages.

## Selbst betreiben
```sh
python3 abruf.py              # alle Daten → web/daten/*.json
python3 abruf.py kfc lidl     # nur einzelne Ebenen
python3 -m http.server -d web 8000
```
Für das Browser-GPS braucht die Seite https (oder `localhost`).

## Daten & Lizenzen
- Kartendaten und Standorte © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/). Vollständigkeit und Aktualität hängen von OSM ab.
- Kartenkacheln von openstreetmap.org (bitte [Nutzungsrichtlinie](https://operations.osmfoundation.org/policies/tiles/) beachten).
- Leaflet (BSD-2) und Leaflet.markercluster (MIT) liegen in `web/lib`.
- Markennamen gehören ihren Inhabern; dieses Projekt ist privat und mit keinem der Unternehmen verbunden.
