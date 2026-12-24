// Fremde Dienste – werden nur bei Suche und Routenplanung angesprochen
const SUCHE = "https://photon.komoot.io/api/";
const ROUTER = ["https://routing.openstreetmap.de/routed-car", "https://router.project-osrm.org"];

let abbruch;
/** Orte und Adressen in Deutschland und Umgebung; bricht die vorige Suche ab */
export async function sucheOrt(text, nahe) {
  abbruch?.abort();
  const lauf = abbruch = new AbortController();
  const frist = setTimeout(() => lauf.abort(new DOMException("Zeit abgelaufen", "TimeoutError")), 6000);
  const q = new URLSearchParams({ q: text, lang: "de", limit: 6, bbox: "5.2,46.8,15.6,55.2" });
  if (nahe) { q.set("lat", nahe.la.toFixed(2)); q.set("lon", nahe.lo.toFixed(2)); }
  const r = await fetch(`${SUCHE}?${q}`, { signal: lauf.signal }).finally(() => clearTimeout(frist));
  if (!r.ok) throw new Error("Suche nicht erreichbar");
  const gesehen = new Set();
  return (await r.json()).features.map(({ properties: p, geometry: g }) => {
    const strasse = p.street ? `${p.street}${p.housenumber ? " " + p.housenumber : ""}` : "";
    const name = p.name || strasse;
    const stadt = [p.postcode, p.city && p.city !== name ? p.city : ""].filter(Boolean).join(" ");
    const wo = [p.name && strasse, stadt, p.county && !p.city ? p.county : "", p.state !== name ? p.state : "", p.countrycode !== "DE" ? p.country : ""];
    return { name, wo: wo.filter(Boolean).join(", "), la: g.coordinates[1], lo: g.coordinates[0], gross: { city: 12, state: 7, country: 6, county: 10 }[p.type] || 14 };
  }).filter((o) => { const k = o.name + "|" + o.wo; return o.name && !gesehen.has(k) && gesehen.add(k); });
}

async function frage(pfad) {
  let fehler;
  for (const s of ROUTER) {
    try {
      const r = await fetch(s + pfad, { signal: AbortSignal.timeout(12000) });
      const d = await r.json();
      if (d.code === "Ok") return d;
      if (d.code === "NoRoute" || d.code === "NoSegment") throw Object.assign(new Error("Zwischen diesen Orten gibt es keine Straßenverbindung."), { endgueltig: true });
      fehler = new Error(d.message || d.code);
    } catch (e) { if (e.endgueltig) throw e; fehler = e; }
  }
  throw new Error("Der Routendienst antwortet gerade nicht. Bitte gleich noch einmal versuchen.", { cause: fehler });
}
const ll = (p) => `${p.lo.toFixed(5)},${p.la.toFixed(5)}`;

export async function route(von, nach) {
  const { routes: [r] } = await frage(`/route/v1/driving/${ll(von)};${ll(nach)}?overview=full&geometries=polyline6`);
  return { meter: r.distance, sekunden: r.duration, linie: entpacke(r.geometry) };
}

/** Mehr Fahrzeit (Sekunden) gegenüber der direkten Route, wenn man über `stopp` fährt */
export async function umweg(von, stopp, nach, direkt) {
  const { routes: [r] } = await frage(`/route/v1/driving/${ll(von)};${ll(stopp)};${ll(nach)}?overview=false`);
  return Math.max(0, r.duration - direkt);
}

export function entpacke(s) {
  const aus = []; let i = 0, la = 0, lo = 0;
  const zahl = () => { let b, v = 0, n = 0; do { b = s.charCodeAt(i++) - 63; v |= (b & 31) << n; n += 5; } while (b >= 32); return v & 1 ? ~(v >> 1) : v >> 1; };
  while (i < s.length) { la += zahl(); lo += zahl(); aus.push([lo / 1e6, la / 1e6]); }
  return aus;
}

const M = 111320;
/** Bereitet die Routenlinie für schnelle Abstandsfragen vor (Stücke von 40 Abschnitten mit Hüllkasten) */
export function strecke(linie) {
  const pkt = [linie[0]];
  for (const p of linie) { // Punkte dichter als ~40 m weglassen
    const l = pkt[pkt.length - 1];
    if (Math.hypot((p[0] - l[0]) * 0.63, p[1] - l[1]) * M > 40) pkt.push(p);
  }
  pkt.push(linie[linie.length - 1]);
  const weg = [0];
  for (let i = 1; i < pkt.length; i++) {
    const c = Math.cos(pkt[i][1] * Math.PI / 180);
    weg.push(weg[i - 1] + Math.hypot((pkt[i][0] - pkt[i - 1][0]) * c, pkt[i][1] - pkt[i - 1][1]) * M);
  }
  const teile = [];
  for (let i = 0; i < pkt.length - 1; i += 40) {
    const s = pkt.slice(i, i + 41), xs = s.map((p) => p[0]), ys = s.map((p) => p[1]);
    teile.push({ i, n: s.length - 1, w: Math.min(...xs), o: Math.max(...xs), s: Math.min(...ys), h: Math.max(...ys) });
  }
  const laenge = weg[weg.length - 1];
  /** → { m: Abstand zur Route, bei: Anteil 0…1 der Strecke } oder null, wenn weiter weg als max */
  return function abstand(p, max) {
    const c = Math.cos(p.la * Math.PI / 180), dy = max / M, dx = dy / c;
    let best = max, bei = -1;
    for (const t of teile) {
      if (p.lo < t.w - dx || p.lo > t.o + dx || p.la < t.s - dy || p.la > t.h + dy) continue;
      for (let i = t.i; i < t.i + t.n; i++) {
        const ax = (pkt[i][0] - p.lo) * c, ay = pkt[i][1] - p.la, bx = (pkt[i + 1][0] - p.lo) * c, by = pkt[i + 1][1] - p.la;
        const ux = bx - ax, uy = by - ay, q = ux * ux + uy * uy, f = q ? Math.max(0, Math.min(1, -(ax * ux + ay * uy) / q)) : 0;
        const d = Math.hypot(ax + f * ux, ay + f * uy) * M;
        if (d < best) { best = d; bei = weg[i] + f * (weg[i + 1] - weg[i]); }
      }
    }
    return bei < 0 ? null : { m: best, bei: laenge ? bei / laenge : 0 };
  };
}
