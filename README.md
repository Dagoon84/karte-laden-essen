# Essen & Laden

Karte für Elektroautos in Deutschland: McDonald's, Burger King und KFC mit Schnellladesäule in Laufnähe.

**Live:** https://dagoon84.github.io/karte-laden-essen/

![Vorschau](web/symbol/vorschau.png)

## Was sie kann
- **Stopps finden:** Restaurants, bei denen eine Säule von EnBW, Aral pulse, Tesla, Ionity oder E.ON höchstens 50 m bis 1 km entfernt ist. Alternativ alle Orte einzeln.
- **Ort suchen:** Der Ort erscheint als Punkt mit Suchkreis (5 bis 50 km), die Liste zeigt die Stopps darin.
- **Live-Belegung:** „5 von 8 frei“ im Stopp, in der Liste und nah herangezoomt auf der Karte, soweit der Betreiber es meldet.
- **Sonstige Säulen:** rund 58.000 Standorte aller übrigen Anbieter, im Filter zuschaltbar (anfangs aus).
- **Route planen:** Start und Ziel eingeben, die Stopps entlang der Strecke erscheinen in Fahrtrichtung mit Kilometer, Ankunftszeit und Umweg. „Pause nach etwa 2 h“ grenzt sie ein.
- **Filtern:** jetzt geöffnet (auf der Route: bei Ankunft), Ladeleistung, Drive-in, Marken.
- **Details:** Öffnungszeiten, Leistung und Zahl der Ladepunkte, Fußweg, Fahrzeit vom eigenen Standort.
- **Navigation:** wahlweise zur Ladesäule oder zum Restaurant, mit Apple Karten, Google Maps oder Waze. Die Führung läuft damit auch über CarPlay und Android Auto.
- **Merken und teilen:** Lieblingsstopps bleiben im Browser, jeder Stopp und jede Route hat einen eigenen Link. Eine Sicherung der Merkliste gibt es nicht.
- Hell und dunkel, Handy, Tablet und Desktop, als App installierbar. Ohne Netz bleiben Liste, Details und bereits besuchte Kartenausschnitte nutzbar.

## Aufbau
Statische Seite ohne Build-Schritt, ohne Server, ohne Cookies.

| Datei | Aufgabe |
| --- | --- |
| `abruf.py` | holt die Daten und baut `web/daten/karte.json` und `sonst.json` (nur Python-Standardbibliothek) |
| `web/js/daten.js` | Standorte, Filter, Paare aus Restaurant und Säule |
| `web/js/zeiten.js` | liest Öffnungszeiten im OSM-Format |
| `web/js/dienste.js` | Ortssuche und Routen |
| `web/js/belegung.js` | Live-Belegung holen und den Säulen zuordnen |
| `web/js/karte.js` | MapLibre-Karte, gezeichnete Schilder |
| `web/js/app.js` | Bedienung |
| `web/sw.js` | Offline-Betrieb |

Eine GitHub Action holt die Daten jeden Sonntag neu und veröffentlicht die Seite. Fällt eine Quelle aus, bleibt ihr letzter Stand erhalten.

```sh
python3 abruf.py              # alles neu holen
python3 abruf.py --sparsam    # nur, was fehlt oder älter als 8 Tage ist
python3 -m http.server -d web 8000
node --test test/*.test.mjs && python3 test/lagen_test.py && python3 test/overpass_test.py
python test/oberflaeche.py && python test/offline.py   # Bedienung und Offline-Betrieb im Browser, braucht Playwright (offline.py auch openssl)
```
Standort und Offline-Betrieb brauchen https (Standort auch `localhost`).

## Datenschutz
Filter, Merkliste und letzte Suchen liegen nur im Browser. Das Gerät spricht mit diesen Diensten:
- **OpenFreeMap:** Kartenbilder (bei Ausfall openstreetmap.org)
- **Photon (komoot):** Suchtext und ungefähre Kartenmitte, sobald du einen Ort suchst; antwortet es nicht, sucht die Karte Städte und Postleitzahlen in ihren eigenen Daten
- **MobiData BW:** Koordinaten des geöffneten Stopps und, nah herangezoomt, der Stopps im Bild, um die Belegung abzufragen
- **OSRM von FOSSGIS**, bei Ausfall project-osrm.org: Start, Ziel und geöffnete Stopps, sobald du eine Route planst oder die Fahrzeit abfragst. Das gilt auch für den eigenen Standort, wenn du ihn als Start wählst.

## Daten & Lizenzen
- Restaurants, Öffnungszeiten, Kartendaten: © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/)
- Ladesäulen: [Ladesäulenregister der Bundesnetzagentur](https://www.bundesnetzagentur.de/ladesaeulenregister), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.de), mit OpenStreetMap zusammengeführt. Säulen, die nur in OpenStreetMap stehen, sind gekennzeichnet.
- Falsche Koordinaten im Register: `abruf.py` vergleicht jede Lage mit den Säulen anderer Betreiber in derselben Postleitzahl, demselben Ort und Kreis. Passt sie nicht, wird die Adresse über [Nominatim](https://nominatim.org) gesucht (höchstens eine Anfrage pro Sekunde) und die Säule verschoben oder, wenn nichts gefunden wird und sie weit daneben liegt, weggelassen. Schon gesuchte Adressen stehen in `adressen.json`. Abweichungen unter etwa 8 km bleiben unbemerkt.
- Belegung: [MobiData BW](https://mobidata-bw.de), Open Charge Point Database. Enthält Daten von Eco-Movement und EnBW ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.de)) sowie weiterer Betreiber (CC0), hier den Standorten des Registers zugeordnet und zusammengezählt.
- [MapLibre GL JS](https://maplibre.org) (BSD-3), Schrift [Barlow](https://github.com/jpt/barlow) (OFL 1.1); Lizenztexte liegen bei den Dateien.
- Markennamen gehören ihren Inhabern. Privates Projekt ohne Verbindung zu den Unternehmen.
