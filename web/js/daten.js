// Marken, Standorte und die Kombi-Logik (Restaurant + Ladesäule in Laufnähe)
export const MARKEN = {
  mcdonalds:  { typ: "essen", name: "McDonald's",  kurz: "M",  grund: "#c8161d", schrift: "#ffc72c" },
  burgerking: { typ: "essen", name: "Burger King", kurz: "BK", grund: "#f5ebdc", schrift: "#c4210a" },
  kfc:        { typ: "essen", name: "KFC",         kurz: "KFC", grund: "#ffffff", schrift: "#a6192e" },
  enbw:       { typ: "lader", name: "EnBW" },
  aral:       { typ: "lader", name: "Aral pulse" },
  tesla:      { typ: "lader", name: "Tesla" },
  ionity:     { typ: "lader", name: "Ionity" },
  eon:        { typ: "lader", name: "E.ON" },
  sonst:      { typ: "lader", name: "Sonstige" }, // alle übrigen Anbieter; eigene Datei, erst auf Wunsch geladen
};
export const ESSEN = Object.keys(MARKEN).filter((k) => MARKEN[k].typ === "essen");
export const LADER = Object.keys(MARKEN).filter((k) => MARKEN[k].typ === "lader" && k !== "sonst");
/** Anzeigename: Marke oder, bei sonstigen Säulen, der Betreiber */
export const anbieter = (p) => p.von || MARKEN[p.art].name;
export const STUFEN = [50, 100, 200, 300, 500, 1000];
const WEIT = STUFEN[STUFEN.length - 1];

/** Entfernung in Metern; für kurze Strecken genügt die ebene Näherung, für lange ist sie auf < 1 % genau */
export function meter(a, b) {
  const x = (b.lo - a.lo) * Math.cos(((a.la + b.la) / 2) * Math.PI / 180), y = b.la - a.la;
  return Math.sqrt(x * x + y * y) * 111320;
}

export const orte = { essen: [], lader: [], nachId: new Map(), stand: null, sonst: 0, sonstDa: false };

export async function lade() {
  const r = await fetch("daten/karte.json");
  if (!r.ok) throw new Error(`Daten nicht ladbar (${r.status})`);
  const d = await r.json();
  orte.stand = d.stand; orte.sonst = d.sonst || 0;
  for (const art of LADER) for (const [la, lo, kw, n, hpc, s, o, ab, nurOsm] of d.lader[art] || [])
    orte.lader.push({ art, typ: "lader", la, lo, kw, n, hpc, s, o, ab, nurOsm });
  for (const art of ESSEN) for (const [la, lo, s, o, h, fl, z] of d.essen[art] || [])
    orte.essen.push({ art, typ: "essen", la, lo, s, o, h, drive: !!(fl & 1), rolli: !!(fl & 2), z });
  [...orte.essen, ...orte.lader].forEach(merke);
  paare();
}
function merke(p) {
  // An einem Punkt stehen oft Säulen mehrerer sonstiger Anbieter, deshalb gehört dort der Anbieter zur Kennung
  p.id = `${p.art}:${p.la.toFixed(5)},${p.lo.toFixed(5)}${p.von ? "," + kennwort(p.von) : ""}`;
  p.stadt = p.o.replace(/^\d{5}\s*/, "");
  orte.nachId.set(p.id, p);
}
let sonstLauf = null;
/** Die übrigen Anbieter nachladen (einmal) */
export function ladeSonst() {
  return (sonstLauf ??= (async () => {
    const r = await fetch("daten/sonst.json");
    if (!r.ok) throw new Error(`Daten nicht ladbar (${r.status})`);
    const d = await r.json();
    for (const [la, lo, kw, n, hpc, s, o, von, ab = ""] of d.l) {
      const p = { art: "sonst", typ: "lader", la, lo, kw, n, hpc, s, o: d.orte[o], ab, von: d.anbieter[von] };
      merke(p); orte.lader.push(p);
    }
    paare(); orte.sonstDa = true;
  })().catch((e) => { sonstLauf = null; throw e; }));
}

// Einmal alle Paare bis 1 km bilden; Filterwechsel müssen dann nur noch auswählen
function paare() {
  const raster = new Map(), k = (x, y) => x * 100000 + y;
  for (const l of orte.lader) {
    const s = k(Math.floor(l.la * 100), Math.floor(l.lo * 100));
    raster.has(s) ? raster.get(s).push(l) : raster.set(s, [l]);
  }
  for (const r of orte.essen) {
    r.nah = [];
    const x = Math.floor(r.la * 100), y = Math.floor(r.lo * 100);
    for (let i = -1; i <= 1; i++) for (let j = -2; j <= 2; j++)
      for (const l of raster.get(k(x + i, y + j)) || []) {
        const m = meter(r, l);
        if (m <= WEIT) r.nah.push({ l, m: Math.max(5, Math.round(m / 5) * 5) });
      }
    r.nah.sort((a, b) => a.m - b.m);
  }
}

const glatt = (s) => s.toLowerCase().replaceAll("ß", "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const kennwort = (von) => glatt(von).replaceAll(" ", "-");
/** Ortssuche ohne Netz: Städte und Postleitzahlen aus den eigenen Adressen, genaue Treffer und Orte mit vielen Einträgen zuerst */
export function sucheEigene(text, liste = [...orte.essen, ...orte.lader]) {
  const t = glatt(text), zahl = t.match(/^\d{2,5}/)?.[0], wort = t.replace(/^\d+\s*/, "");
  if (!zahl && wort.length < 2) return [];
  const felder = new Map();
  for (const p of liste) {
    const [, plz, stadt] = /^(\d{5})\s+(.+)$/.exec(p.o) || [];
    if (!plz) continue;
    // Gleichnamige Orte trennt der Anfang der Postleitzahl; bei einer Postleitzahl als Suche zählt nur sie
    const k = zahl ? plz + stadt : plz.slice(0, 2) + stadt;
    felder.has(k) ? felder.get(k).push(p) : felder.set(k, [p]);
  }
  const aus = [];
  for (const l of felder.values()) {
    const plz = l[0].o.slice(0, 5), name = l[0].o.slice(6), g = glatt(name);
    if (zahl && !plz.startsWith(zahl)) continue;
    if (wort && !` ${g}`.includes(` ${wort}`)) continue;
    const mitte = (f) => l.map((p) => p[f]).sort((a, b) => a - b)[l.length >> 1];
    aus.push({ name, wo: zahl || l.length === 1 ? plz : `PLZ ${plz.slice(0, 2)}…`, la: mitte("la"), lo: mitte("lo"), gross: 12, rang: (g === wort ? 2 : g.startsWith(wort) ? 1 : 0) * 1e6 + l.length });
  }
  return aus.sort((a, b) => b.rang - a.rang).slice(0, 6).map(({ rang, ...o }) => o);
}

/** Ladesäulen eines Restaurants, die zum Filter passen */
export const passendeLader = (r, f) => r.nah.filter(({ l, m }) => m <= f.m && f.marken.has(l.art) && l.kw >= f.kw);

/** Liste für Karte und Liste: Kombi-Stopps { p, lader, kw } oder alle Einzelorte { p } */
export function auswahl(f, offenUm = null) {
  const aus = [];
  for (const r of orte.essen) {
    if (!f.marken.has(r.art) || (f.drive && !r.drive) || (offenUm && !offenUm(r))) continue;
    if (f.modus === "alle") { aus.push({ p: r, lader: passendeLader(r, f) }); continue; }
    const lader = passendeLader(r, f);
    if (lader.length) aus.push({ p: r, lader });
  }
  for (const s of aus) s.kw = s.lader.reduce((x, { l }) => Math.max(x, l.kw), 0);
  if (f.modus === "alle") for (const l of orte.lader) if (f.marken.has(l.art) && l.kw >= f.kw) aus.push({ p: l, lader: [], kw: l.kw });
  return aus;
}

/** Gespeicherten Ort wiederfinden – Koordinaten können sich mit neuen OSM-Daten leicht verschieben.
    von: Anbieter, falls er nicht in der Kennung steht (sonstige Säulen aus älteren Merklisten) */
export function finde(id, von = "") {
  const genau = orte.nachId.get(id);
  if (genau) return genau;
  const [art, ll] = String(id).split(":"), [a, b, wer] = (ll || "").split(","), la = Number(a), lo = Number(b);
  if (!MARKEN[art] || !Number.isFinite(la) || !Number.isFinite(lo)) return null;
  const wort = art === "sonst" ? wer || kennwort(von) : "";
  let best = null, d = 200;
  for (const p of orte[MARKEN[art].typ]) if (p.art === art && (!wort || kennwort(p.von) === wort)) { const m = meter(p, { la, lo }); if (m < d) { d = m; best = p; } }
  return best;
}
