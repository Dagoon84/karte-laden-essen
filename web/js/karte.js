// Karte (MapLibre): Grundkarte, Schilder-Symbole, Ebenen
import { MARKEN, passendeLader, anbieter } from "./daten.js";
import { belegung, belegungText } from "./belegung.js";

const DE = [[5.6, 47.1], [15.3, 55.1]];
const STIL = "https://tiles.openfreemap.org/styles/positron";
// Nachtfarben für dieselben Ebenen; der erste passende Eintrag gilt
const NACHT = [[/^background/, "#161c24"], [/^water$/, "#0c1117"], [/^waterway$/, "#0c1117"], [/wood|park/, "#18231f"], [/residential/, "#1a212a"], [/ice|glacier/, "#1d252e"],
  [/^building/, "#222b36"], [/aeroway.*casing/, "#10161c"], [/aeroway|pier/, "#27313c"], [/major_casing/, "#10161c"], [/major_inner/, "#3a4755"], [/major_subtle/, "#2c3743"],
  [/path/, "#252e39"], [/highway|tunnel|road/, "#2b3541"], [/railway.*dash/, "#161c24"], [/railway/, "#2f3a46"], [/boundary/, "#566575"]];
const NOTFALL = { version: 8, sources: { osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende' } }, layers: [{ id: "osm", type: "raster", source: "osm" }] };
const BLAU = "#0a56a5", GELB = "#ffd200", TINTE = "#10151c";
const FONT = '"Barlow Semi Condensed", system-ui, sans-serif';
const leer = () => ({ type: "FeatureCollection", features: [] });
const punkt = (p, properties) => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: [p.lo, p.la] } });

let map, daten = { orte: leer(), umkreis: leer(), verbindung: leer(), nah: leer(), route: leer(), ziel: leer() };
let liste = [], filter = null, gewaehlt = null, routenModus = false, rueckruf = {}, bereit = false, position = null, ortMarker, ziel = null, zielMarker;

// ── Symbole: auf Abruf gezeichnete Verkehrsschilder ─────────────────────────
const DICHTE = 2;
function leinwand(b, h) {
  const c = document.createElement("canvas");
  c.width = b * DICHTE; c.height = h * DICHTE;
  const x = c.getContext("2d");
  x.scale(DICHTE, DICHTE); x.textAlign = "center"; x.textBaseline = "alphabetic";
  return x;
}
const mess = document.createElement("canvas").getContext("2d");
const breite = (t, font) => { mess.font = font; return Math.ceil(mess.measureText(t).width); };
function kasten(x, l, o, b, h, r, farbe) { x.beginPath(); x.roundRect(l, o, b, h, r); x.fillStyle = farbe; x.fill(); }
function rand(x, l, o, b, h, r, farbe, w) { x.beginPath(); x.roundRect(l, o, b, h, r); x.strokeStyle = farbe; x.lineWidth = w; x.stroke(); }
function blitz(x, mx, my, h, farbe) {
  const s = h / 16; x.beginPath();
  [[1.6, -8], [-5, 1.4], [-0.6, 1.4], [-1.8, 8], [5, -1.8], [0.5, -1.8]].forEach(([a, b], i) => x[i ? "lineTo" : "moveTo"](mx + a * s, my + b * s));
  x.closePath(); x.fillStyle = farbe; x.fill();
}
function marke(x, art, l, o, g) {
  const m = MARKEN[art];
  kasten(x, l, o, g, g, 4, m.grund);
  x.fillStyle = m.schrift;
  x.font = `700 ${m.kurz.length > 2 ? g * 0.52 : m.kurz.length > 1 ? g * 0.66 : g * 0.86}px ${FONT}`;
  x.fillText(m.kurz, l + g / 2, o + g / 2 + (m.kurz.length > 2 ? g * 0.18 : m.kurz.length > 1 ? g * 0.235 : g * 0.31));
}
function spitze(x, mx, o, farbe) { x.beginPath(); x.moveTo(mx - 5, o); x.lineTo(mx, o + 6); x.lineTo(mx + 5, o); x.closePath(); x.fillStyle = farbe; x.fill(); }

const ZEICHNER = {
  // Kombi-Stopp: blaues Schild, Marke links, Ladeleistung als gelbe Tafel rechts
  s([art, kw, an]) {
    const f = `700 14px ${FONT}`, t = kw > 0 ? String(kw) : "", pb = t ? breite(t, f) + 10 : 18, b = 22 + pb + 13, h = 32, x = leinwand(b + 4, h + 10);
    x.translate(2, 2);
    const grund = an === "1" ? TINTE : BLAU;
    spitze(x, b / 2, h - 1, "#fff"); spitze(x, b / 2, h - 3, grund);
    kasten(x, 0, 0, b, h, 7, "#fff"); kasten(x, 1.5, 1.5, b - 3, h - 3, 5.5, grund);
    marke(x, art, 5, 5, 22);
    kasten(x, 30, 6, pb, 20, 3, GELB);
    if (t) { x.font = f; x.fillStyle = TINTE; x.fillText(t, 30 + pb / 2, 21); } else blitz(x, 30 + pb / 2, 16, 14, TINTE);
    return x;
  },
  // einzelne Ladesäule: gelbe Tafel mit Anbieter und Leistung, dahinter grün/rot die freien Plätze
  l([kw, n, unten, frei]) {
    const f = `700 13px ${FONT}`, f2 = `600 11px ${FONT}`, t = kw > 0 ? `${kw}` : "?", f3 = `700 12px ${FONT}`;
    const b1 = breite(n, f2), b2 = breite(t, f), b3 = frei ? breite(frei, f3) + 11 : 0, b = b1 + b2 + 28 + b3, h = 24, x = leinwand(b + 4, h + 9);
    x.translate(2, unten ? 7 : 1);
    if (unten) { x.beginPath(); x.moveTo(b / 2 - 5, 1); x.lineTo(b / 2, -6); x.lineTo(b / 2 + 5, 1); x.closePath(); x.fillStyle = TINTE; x.fill(); } else spitze(x, b / 2, h - 1, TINTE);
    kasten(x, 0, 0, b, h, 5, TINTE); kasten(x, 1.5, 1.5, b - 3, h - 3, 3.5, GELB);
    blitz(x, 10.5, 12, 13, TINTE);
    x.fillStyle = TINTE; x.textAlign = "left"; x.font = f; x.fillText(t, 18, 16.5); x.font = f2; x.fillText(n, 22 + b2, 16);
    if (frei) { kasten(x, b - b3 - 1.5, 1.5, b3, h - 3, [0, 3.5, 3.5, 0], frei.startsWith("0/") ? "#b52217" : "#0b7337"); x.fillStyle = "#fff"; x.font = f3; x.textAlign = "center"; x.fillText(frei, b - 1.5 - b3 / 2, 16); }
    return x;
  },
  // einzelnes Restaurant
  r([art]) {
    const x = leinwand(32, 38); x.translate(2, 2);
    spitze(x, 14, 27, BLAU); kasten(x, 0, 0, 28, 28, 7, BLAU); kasten(x, 1.5, 1.5, 25, 25, 5.5, "#fff"); marke(x, art, 3, 3, 22);
    return x;
  },
  // Gruppe
  c([n]) {
    const t = n >= 10000 ? `${Math.round(n / 1000)}T` : Number(n).toLocaleString("de-DE"), g = n < 10 ? 15 : n < 100 ? 16 : n < 1000 ? 18 : 20;
    const f = `700 ${g}px ${FONT}`, h = n < 10 ? 32 : n < 100 ? 36 : n < 1000 ? 42 : 48, b = Math.max(h, breite(t, f) + 18), x = leinwand(b + 2, h + 2);
    x.translate(1, 1);
    kasten(x, 0, 0, b, h, 9, BLAU); rand(x, 2.5, 2.5, b - 5, h - 5, 6.5, "#fff", 1.5);
    x.fillStyle = "#fff"; x.font = f; x.fillText(t, b / 2, h / 2 + g * 0.35);
    return x;
  },
  // Entfernung Restaurant – Ladesäule
  m([m]) {
    const t = `${m} m`, f = `600 12px ${FONT}`, b = breite(t, f) + 12, x = leinwand(b, 18);
    kasten(x, 0, 0, b, 18, 9, "#fff"); x.fillStyle = BLAU; x.font = f; x.fillText(t, b / 2, 13);
    return x;
  },
  // Autobahnnummer (Zeichen 405)
  a([ref]) {
    const t = ref.replace(/^A\s*/, ""), f = `700 12px ${FONT}`, b = Math.max(22, breite(t, f) + 14), h = 17, x = leinwand(b, h);
    const sechs = (r, farbe) => { x.beginPath(); [[5, r], [b - 5, r], [b - r, h / 2], [b - 5, h - r], [5, h - r], [r, h / 2]].forEach(([a, c], i) => x[i ? "lineTo" : "moveTo"](a, c)); x.closePath(); x.fillStyle = farbe; x.fill(); };
    sechs(0, "#fff"); sechs(1.3, BLAU);
    x.fillStyle = "#fff"; x.font = f; x.fillText(t, b / 2, 12.8);
    return x;
  },
};
function symbolFehlt({ id }) {
  const [typ, ...rest] = id.split("|");
  if (map.hasImage(id)) return;
  if (!ZEICHNER[typ]) { map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) }); return; } // Symbole des Grundstils, die es dort nicht gibt
  const { canvas } = ZEICHNER[typ](rest);
  map.addImage(id, canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: DICHTE });
}

// ── Grundkarte anpassen: deutsche Namen, Autobahnen in Schildblau ───────────
async function stil(dunkel) {
  let s;
  try {
    const r = await fetch(STIL, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(r.status);
    s = await r.json();
  } catch { return structuredClone(NOTFALL); }
  s.layers = s.layers.filter((l) => !/shield/.test(l.id));
  for (const l of s.layers) {
    const feld = l.layout?.["text-field"];
    if (feld && JSON.stringify(feld).includes("name")) l.layout["text-field"] = ["coalesce", ["get", "name:de"], ["get", "name:latin"], ["get", "name"]];
    if (l.type === "line" && /motorway/.test(l.id)) {
      const hof = /casing/.test(l.id);
      l.paint["line-color"] = dunkel ? (hof ? "#10161c" : "#3a6ea8") : hof ? "#ffffff" : "#8fb4dc";
      delete l.paint["line-dasharray"];
    }
  }
  if (dunkel) for (const l of s.layers) {
    const p = (l.paint ??= {});
    if (l.type === "symbol") Object.assign(p, { "text-color": l["source-layer"] === "place" ? "#c6d0da" : /water/.test(l.id) ? "#5f7a93" : "#93a1af", "text-halo-color": "#10161d", "text-halo-width": 1.2, "icon-opacity": 0 });
    else if (l.type === "raster") p["raster-opacity"] = 0;
    else if (!/motorway/.test(l.id)) {
      const farbe = NACHT.find(([m]) => m.test(l.id))?.[1];
      if (farbe) p[`${l.type}-color`] = farbe;
      if (p["fill-outline-color"]) p["fill-outline-color"] = "#2c3743";
    }
  }
  return s;
}

function ebenen() {
  const linie = document.documentElement.dataset.thema === "dunkel" ? "#6fb0f2" : BLAU;
  for (const [id, d] of Object.entries(daten)) if (id !== "orte") map.addSource(id, { type: "geojson", data: d });
  quelleOrte();
  if (map.getSource("openmaptiles")) map.addLayer({ id: "autobahn", type: "symbol", source: "openmaptiles", "source-layer": "transportation_name", minzoom: 7,
    filter: ["all", ["==", ["get", "class"], "motorway"], ["==", ["slice", ["coalesce", ["get", "ref"], ""], 0, 1], "A"]],
    layout: { "symbol-placement": ["step", ["zoom"], "point", 9, "line"], "symbol-spacing": 320, "icon-image": ["concat", "a|", ["get", "ref"]], "icon-rotation-alignment": "viewport", "icon-padding": 14 } });
  map.addLayer({ id: "ziel-f", type: "fill", source: "ziel", paint: { "fill-color": linie, "fill-opacity": 0.06 } });
  map.addLayer({ id: "ziel-l", type: "line", source: "ziel", paint: { "line-color": linie, "line-width": 2.5 } });
  map.addLayer({ id: "umkreis-f", type: "fill", source: "umkreis", paint: { "fill-color": linie, "fill-opacity": 0.08 } });
  map.addLayer({ id: "umkreis-l", type: "line", source: "umkreis", paint: { "line-color": linie, "line-width": 1.5, "line-dasharray": [3, 2], "line-opacity": 0.75 } });
  map.addLayer({ id: "route-r", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 6, 14, 12] } });
  map.addLayer({ id: "route-l", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": BLAU, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 3.5, 14, 7] } });
  map.addLayer({ id: "verbindung", type: "line", source: "verbindung", paint: { "line-color": linie, "line-width": 2, "line-dasharray": [2, 1.5] } });
  ortsEbenen();
}

function quelleOrte() {
  const alle = filter?.modus === "alle";
  map.addSource("orte", { type: "geojson", data: daten.orte, cluster: !routenModus, clusterRadius: 52, clusterMaxZoom: alle ? 13 : 11, attribution:
    'Orte: <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>, <a href="https://www.bundesnetzagentur.de/ladesaeulenregister">Bundesnetzagentur</a> (CC BY 4.0)' });
}
function ortsEbenen() {
  const einzeln = ["!", ["has", "point_count"]];
  // auf einer Route stehen Stopps dicht: blaue Punkte zeigen alle, Schilder nur, soweit Platz ist (stärkste zuerst)
  map.addLayer({ id: "punkte", type: "circle", source: "orte", filter: einzeln, layout: { visibility: routenModus ? "visible" : "none" }, paint: { "circle-radius": 5, "circle-color": BLAU, "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  map.addLayer({ id: "meter", type: "symbol", source: "verbindung", minzoom: 13, layout: { "symbol-placement": "line-center", "icon-image": ["get", "bild"], "icon-rotation-alignment": "viewport", "icon-allow-overlap": false } });
  // Kombi: Restaurantschild über der Säule; Einzelansicht: Säule mit Belegung über dem einfachen Schild
  const nah = () => map.addLayer({ id: "nah", type: "symbol", source: "nah", layout: { "icon-image": ["get", "bild"], "icon-anchor": ["get", "anker"], "icon-allow-overlap": true } });
  if (filter?.modus !== "alle") nah();
  map.addLayer({ id: "schilder", type: "symbol", source: "orte", filter: einzeln, layout: { "icon-image": ["get", "bild"], "icon-anchor": "bottom", "icon-allow-overlap": !routenModus, "icon-padding": 1, "symbol-sort-key": routenModus ? ["-", 0, ["get", "kw"]] : ["get", "kw"] } });
  if (filter?.modus === "alle") nah();
  map.addLayer({ id: "gruppen", type: "symbol", source: "orte", filter: ["has", "point_count"], layout: { "icon-image": ["concat", "c|", ["to-string", ["get", "point_count"]]], "icon-allow-overlap": true, "icon-ignore-placement": true } });
}

const setze = (id, d) => { daten[id] = d; if (bereit) map.getSource(id)?.setData(d); };
const kurz = (n) => { n = n.replace(" pulse", "").replace(/\|/g, " "); return n.length > 20 ? n.slice(0, 19).trimEnd() + "…" : n; };
/** Bildname einer Säule; mitStand hängt „frei/gesamt“ an, sofern aktuell gemeldet */
const saeule = (l, unten = false, mitStand = false) => { const t = mitStand && belegungText([belegung(l)]); return `l|${l.kw}|${kurz(anbieter(l))}|${unten ? "u" : ""}|${t ? `${t.frei}/${t.gesamt}` : ""}`; };
const bild = (s, an) => (s.p.typ === "lader" ? saeule(s.p) : filter.modus === "alle" && !s.lader.length ? `r|${s.p.art}` : `s|${s.p.art}|${s.kw}|${an ? 1 : 0}`);

let gebaut = "";
/** Stopps anzeigen. route = true: ohne Gruppen, als Perlenkette entlang der Strecke */
export function zeige(neueListe, neuerFilter, route = false) {
  liste = neueListe; filter = neuerFilter; routenModus = route;
  daten.orte = { type: "FeatureCollection", features: liste.map((s) => punkt(s.p, { id: s.p.id, kw: s.kw, bild: bild(s, false) })) };
  const art = `${route}|${filter.modus}`;
  if (bereit && art !== gebaut) {
    for (const l of ["punkte", "nah", "meter", "schilder", "gruppen"]) map.removeLayer(l);
    map.removeSource("orte"); quelleOrte(); ortsEbenen(); auswahlEbene();
    gebaut = art;
  } else if (bereit) map.getSource("orte").setData(daten.orte);
  nahbereich();
}

// Umkreis, Verbindungslinien und Ladesäulen: ab Zoom 13 für alle sichtbaren Stopps, sonst nur für den gewählten
function kreis(p, r) {
  const c = [], dy = r / 111320, dx = dy / Math.cos(p.la * Math.PI / 180);
  for (let i = 0; i <= 96; i++) c.push([p.lo + dx * Math.cos(i * Math.PI / 48), p.la + dy * Math.sin(i * Math.PI / 48)]);
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [c] } };
}
const meterJePixel = (la, z) => 78271.5 * Math.cos(la * Math.PI / 180) / 2 ** z;
function nahbereich() {
  if (!bereit || !filter) return;
  const stopps = [];
  if (map.getZoom() >= 13 && filter.modus === "kombi") {
    const b = map.getBounds();
    for (const s of liste) if (b.contains([s.p.lo, s.p.la])) stopps.push(s);
  }
  if (gewaehlt?.typ === "essen" && !stopps.some((s) => s.p === gewaehlt)) stopps.push({ p: gewaehlt, lader: passendeLader(gewaehlt, filter) });
  const lader = new Map(), linien = [];
  // Einzelansicht: über die Säulenschilder im Bild kommt dasselbe Schild mit den freien Plätzen (erst ohne Gruppen)
  if (filter.modus === "alle" && map.getZoom() >= 14) {
    const b = map.getBounds();
    for (const { p } of liste) if (p.typ === "lader" && belegungText([belegung(p)]) && b.contains([p.lo, p.la])) lader.set(p.id, { l: p, unten: false });
  }
  for (const s of stopps) for (const { l, m } of s.lader) {
    const unten = (l.la - s.p.la) * 111320 < 56 * meterJePixel(s.p.la, map.getZoom()); // sonst verdeckt das Restaurantschild die Säule
    if (filter.modus !== "alle" && (!lader.has(l.id) || unten)) lader.set(l.id, { l, unten });
    linien.push({ type: "Feature", properties: { bild: `m|${m}` }, geometry: { type: "LineString", coordinates: [[s.p.lo, s.p.la], [l.lo, l.la]] } });
  }
  setze("umkreis", { type: "FeatureCollection", features: stopps.map((s) => kreis(s.p, filter.m)) });
  setze("verbindung", { type: "FeatureCollection", features: linien });
  setze("nah", { type: "FeatureCollection", features: [...lader.values()].filter(({ l }) => l !== gewaehlt).map(({ l, unten }) => punkt(l, { id: l.id, bild: saeule(l, unten, !routenModus), anker: unten ? "top" : "bottom" })) });
}

/** Nach einer Abfrage die Schilder der sichtbaren Säulen erneuern */
export function belegungNeu() { if (!bereit) return; nahbereich(); auswahlEbene(); }
function auswahlEbene() {
  if (map.getLayer("auswahl")) map.removeLayer("auswahl");
  if (map.getSource("auswahl")) map.removeSource("auswahl");
  if (!gewaehlt) return;
  const l = gewaehlt.typ === "essen" ? passendeLader(gewaehlt, filter) : [];
  const kw = l.reduce((x, y) => Math.max(x, y.l.kw), 0);
  map.addSource("auswahl", { type: "geojson", data: punkt(gewaehlt, { bild: gewaehlt.typ === "lader" ? saeule(gewaehlt, false, true) : `s|${gewaehlt.art}|${kw}|1` }) });
  map.addLayer({ id: "auswahl", type: "symbol", source: "auswahl", layout: { "icon-image": ["get", "bild"], "icon-anchor": "bottom", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": 1.25 } });
}
export function waehle(p, hin = true) {
  gewaehlt = p;
  if (bereit) { auswahlEbene(); nahbereich(); }
  if (!map || !p || !hin) return; // hinfahren geht schon, bevor die Karte gezeichnet ist
  // so nah heran, dass Restaurant und nächste Säule getrennt zu sehen sind
  const m = p.typ === "essen" ? passendeLader(p, filter)[0]?.m : 0, getrennt = m ? Math.min(17, Math.log2(meterJePixel(p.la, 0) * 62 / Math.max(m, 1))) : 0;
  fahre(p, Math.max(map.getZoom(), filter.m >= 500 ? 14.3 : 15.3, getrennt));
}

// ── Kamera ──────────────────────────────────────────────────────────────────
const ruhig = matchMedia("(prefers-reduced-motion: reduce)");
let polster = () => ({ top: 0, bottom: 0, left: 0, right: 0 });
export function fahre(p, zoom) { 
  // offset statt padding: padding bliebe an der Karte haften und verfälschte spätere Ausschnitte
  const q = polster();
  map?.flyTo({ center: [p.lo, p.la], zoom, offset: [(q.left - q.right) / 2, (q.top - q.bottom) / 2], duration: ruhig.matches ? 0 : 900 });
}
export function rahme(punkte) {
  if (!map || !punkte.length) return;
  const b = punkte.reduce((k, [x, y]) => k.extend([x, y]), new maplibregl.LngLatBounds(punkte[0], punkte[0]));
  const q = polster();
  map.fitBounds(b, { padding: { top: q.top + 40, bottom: q.bottom + 40, left: q.left + 40, right: q.right + 40 }, maxZoom: 15, duration: ruhig.matches ? 0 : 900 });
}
export const mitte = () => { const c = map.getCenter(); return { la: c.lat, lo: c.lng, z: map.getZoom() }; };
export const imBild = () => { const b = map.getBounds(); return (p) => b.contains([p.lo, p.la]); };
export const groesse = () => map?.resize();

export function zeigeRoute(linie) {
  setze("route", linie ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: linie } } : leer());
}
export function zeigePosition(p) {
  position = p;
  if (!map || !p) return;
  if (!ortMarker) {
    const el = document.createElement("div"); el.className = "ich"; el.setAttribute("aria-label", "Mein Standort");
    ortMarker = new maplibregl.Marker({ element: el }).setLngLat([p.lo, p.la]).addTo(map);
  } else ortMarker.setLngLat([p.lo, p.la]);
}

/** Gesuchter Ort als Punkt mit seinem Suchkreis (radius in Metern); null nimmt beides weg */
export function zeigeZiel(p, radius) {
  ziel = p && { p, radius };
  setze("ziel", p ? { type: "FeatureCollection", features: [kreis(p, radius)] } : leer());
  if (!map) return;
  zielMarker?.remove(); zielMarker = null;
  if (!p) return;
  const el = document.createElement("div"); el.className = "ziel"; el.setAttribute("role", "img"); el.setAttribute("aria-label", `Gesuchter Ort: ${p.name}`);
  zielMarker = new maplibregl.Marker({ element: el }).setLngLat([p.lo, p.la]).addTo(map);
}
/** Den ganzen Suchkreis zeigen */
export const rahmeKreis = (p, radius) => rahme(kreis(p, radius).geometry.coordinates[0]);

export async function thema(dunkel) {
  if (!map) return;
  bereit = false;
  map.setStyle(await stil(dunkel), { diff: false });
}

/** Karte starten. opt: { dunkel, blick: {la, lo, z} | null, polster(), ortGewaehlt(id), leer(), bewegt() } */
export async function start(opt) {
  rueckruf = opt; polster = opt.polster;
  const [s] = await Promise.all([stil(opt.dunkel), document.fonts.load(`700 14px ${FONT}`), document.fonts.load(`600 14px ${FONT}`)]);
  map = new maplibregl.Map({
    container: "karte", style: s, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 18.5, minZoom: 3.5,
    ...(opt.blick ? { center: [opt.blick.lo, opt.blick.la], zoom: opt.blick.z } : { bounds: DE, fitBoundsOptions: { padding: polster() } }),
    locale: { "NavigationControl.ZoomIn": "Vergrößern", "NavigationControl.ZoomOut": "Verkleinern", "AttributionControl.ToggleAttribution": "Quellenangaben", "Map.Title": "Karte" },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
  // Quellenangabe nach einigen Sekunden einklappen (OSM-Leitlinie), das ⓘ bleibt
  setTimeout(() => document.querySelector("#karte .maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"), 6000);
  map.on("styleimagemissing", symbolFehlt);
  map.on("style.load", () => { ebenen(); bereit = true; gebaut = `${routenModus}|${filter?.modus}`; auswahlEbene(); nahbereich(); });
  map.on("moveend", () => { nahbereich(); rueckruf.bewegt(); });
  const TREFFER = ["auswahl", "schilder", "gruppen", "nah", "punkte"];
  const unter = (e) => { const r = 6, vorhanden = TREFFER.filter((l) => map.getLayer(l)); return map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: vorhanden })[0]; };
  map.on("click", async (e) => {
    const f = bereit && unter(e);
    if (!f) return rueckruf.leer();
    if (f.properties.cluster) {
      const z = await map.getSource("orte").getClusterExpansionZoom(f.properties.cluster_id);
      map.easeTo({ center: f.geometry.coordinates, zoom: Math.min(z + 0.4, 15), duration: ruhig.matches ? 0 : 500 });
    } else if (f.properties.id) rueckruf.ortGewaehlt(f.properties.id);
  });
  map.on("mousemove", (e) => { map.getCanvas().style.cursor = bereit && unter(e) ? "pointer" : ""; });
  if (position) zeigePosition(position);
  if (ziel) { zeigeZiel(ziel.p, ziel.radius); rahmeKreis(ziel.p, ziel.radius); }
  return map;
}
