// Live-Belegung: Meldungen der Betreiber, gebündelt von MobiData BW (Land Baden-Württemberg), bundesweit und ohne Anmeldung
import { orte, meter } from "./daten.js";

const API = "https://api.mobidata-bw.de/ocpdb/api/public/v1/locations";
const MARKE = { enbw: /enbw/i, aral: /^aral/i, tesla: /tesla/i, ionity: /ionity/i, eon: /^e\.?\s?on\b/i };
const ZUSTAND = { AVAILABLE: "frei", CHARGING: "belegt", BLOCKED: "belegt", RESERVED: "belegt", OUTOFORDER: "defekt", INOPERATIVE: "defekt" };
const FRISCH = 50e3, ZU_ALT = 72 * 3600e3; // meldet ein Standort drei Tage lang gar nichts, ist die Leitung tot, nicht die Säule frei
const ALLERWELT = /^(stadtwerke?|energie|energy|mobil|mobility|e-?mobility|emobility|charging|charge|laden|lade\w*|gmbh|und|der|die|versorgung\w*|deutschland|germany|service|netz|solutions?|drive|power|strom|elektro\w*|gesellschaft|stadt|kommunal\w*)$/i;
const worte = (s) => (s || "").toLowerCase().split(/[^a-zäöüß0-9]+/).filter((w) => w.length > 2 && !ALLERWELT.test(w));
const speicher = new Map(); // id der Säule → { zeit, stand | null }

/** Letzte bekannte Belegung einer Säule: undefined = nie gefragt, null = keine Live-Daten */
export const belegung = (l) => { const x = speicher.get(l.id); return x && Date.now() - x.zeit < 5 * FRISCH ? x.stand : undefined; };

/** Gemeldete Standorte unseren Säulen zuordnen → Map(Säule → Stand). Rein rechnend, daher testbar. */
export function ordneZu(gemeldet, lader, jetzt = Date.now()) {
  const punkte = new Map();
  for (const g of gemeldet) {
    const ort = { la: g.coordinates?.latitude, lo: g.coordinates?.longitude }, name = g.operator?.name || "";
    if (!Number.isFinite(ort.la) || !g.evses?.length) continue;
    const art = Object.keys(MARKE).find((k) => MARKE[k].test(name));
    const nahe = lader.map((l) => ({ l, m: meter(l, ort) })).filter(({ l, m }) => m <= 150 && (art ? l.art === art : l.art === "sonst")).sort((a, b) => a.m - b.m);
    let l = nahe[0]?.l;
    if (!art && l) {
      // fremder Betreiber: gleicher Name, sonst nur die einzige Säule direkt an derselben Stelle
      const w = worte(name);
      l = nahe.find(({ l }) => worte(l.von).some((x) => w.includes(x)))?.l || (nahe[0].m <= 30 && !(nahe[1]?.m <= 60) ? l : null);
    }
    if (!l) continue;
    const p = punkte.get(l) || punkte.set(l, new Map()).get(l);
    for (const e of g.evses) {
      const zustand = ZUSTAND[e.status], zeit = Date.parse(e.last_updated), id = (e.evse_id || e.uid).replace(/\*/g, "");
      if (!zustand || (p.has(id) && !(zeit > p.get(id).zeit))) continue; // derselbe Ladepunkt aus zwei Quellen: neuere Meldung gilt
      p.set(id, { zustand, zeit, schnell: Math.max(0, ...(e.connectors || []).map((c) => c.max_electric_power || 0)) >= 150000 });
    }
  }
  const aus = new Map();
  for (const [l, p] of punkte) {
    const alle = [...p.values()], n = (z, s) => alle.filter((x) => x.zustand === z && (!s || x.schnell)).length;
    if (!alle.length) continue;
    const zuletzt = Math.max(...alle.map((x) => x.zeit || 0));
    aus.set(l, { frei: n("frei"), belegt: n("belegt"), defekt: n("defekt"), gesamt: alle.length, schnell: alle.filter((x) => x.schnell).length, schnellFrei: n("frei", true), alt: jetzt - zuletzt > ZU_ALT, zuletzt });
  }
  return aus;
}

/** Kurzer Text und Farbe zu einem oder mehreren Ständen; null = nichts Aktuelles bekannt */
export function belegungText(staende, punkte = 0) {
  const da = staende.filter((s) => s && !s.alt);
  if (!da.length) return null;
  const su = (k) => da.reduce((n, s) => n + s[k], 0), [frei, belegt, defekt, gesamt, schnell, schnellFrei] = ["frei", "belegt", "defekt", "gesamt", "schnell", "schnellFrei"].map(su);
  const stumm = Math.max(0, punkte - gesamt), rest = [];
  let text;
  if (frei) { text = gesamt === 1 ? "frei" : `${frei} von ${gesamt} frei`; if (schnell && schnell < gesamt) rest.push(`${schnellFrei} davon ab 150 kW`); if (defekt) rest.push(`${defekt} gestört`); }
  else if (defekt === gesamt) text = "außer Betrieb";
  else { text = gesamt === 1 ? "belegt" : defekt ? "nichts frei" : `alle ${gesamt} belegt`; if (defekt) rest.push(`${belegt} belegt`, `${defekt} gestört`); }
  if (stumm) rest.push(`${stumm} ohne Meldung`);
  return { art: frei ? "offen" : "zu", text, rest: rest.join(", "), frei, gesamt };
}

// Schonend: eine Anfrage nach der anderen, der geöffnete Stopp zuerst
const warte = (ms) => new Promise((ja) => setTimeout(ja, ms));
let schlange = [], laeuft = false, umgebungNr = 0;
const reihe = (tun, eilig) => new Promise((ja, nein) => { schlange[eilig ? "unshift" : "push"]({ tun, ja, nein }); if (!laeuft) abarbeiten(); });
async function abarbeiten() {
  laeuft = true;
  for (let a; (a = schlange.shift()); await warte(250)) await a.tun().then(a.ja, a.nein);
  laeuft = false;
}

/** Belegung der Säulen holen; je Säule höchstens etwa einmal pro Minute, nah beieinander liegende in einer Anfrage.
    eilig: geöffneter Stopp. Sonst Umgebung: höchstens vier Anfragen, und eine neuere Umgebung löst die alte ab. */
export async function holeBelegung(lader, eilig = true) {
  const nr = eilig ? 0 : ++umgebungNr;
  const jetzt = Date.now(), gruppen = [];
  for (const l of lader) {
    if (jetzt - speicher.get(l.id)?.zeit < FRISCH) continue;
    const g = gruppen.find((g) => meter(g[0], l) < 1500);
    g ? g.push(l) : gruppen.push([l]);
  }
  const aufgaben = (eilig ? gruppen : gruppen.slice(0, 4)).map((g) => reihe(async () => {
    const offen = g.filter((l) => !(Date.now() - speicher.get(l.id)?.zeit < FRISCH)); // inzwischen beantwortet?
    if (offen.length && (eilig || nr === umgebungNr)) await frage(offen);
  }, eilig));
  const fehler = (await Promise.allSettled(aufgaben)).find((x) => x.status === "rejected");
  if (fehler) throw fehler.reason;
}
async function frage(offen) {
  const mitte = { la: offen.reduce((s, l) => s + l.la, 0) / offen.length, lo: offen.reduce((s, l) => s + l.lo, 0) / offen.length };
  const radius = Math.ceil(Math.max(...offen.map((l) => meter(mitte, l)))) + 160;
  const q = new URLSearchParams({ lat: mitte.la.toFixed(5), lon: mitte.lo.toFixed(5), radius, exclude_source_uids: "bnetza_api", limit: 499 }); // ab 500 drosselt der Dienst
  let r;
  for (const pause of [800, 2000, 4000, 0]) {
    r = await fetch(`${API}?${q}`, { signal: AbortSignal.timeout(12000) });
    if (r.status !== 429 || !pause) break;
    await warte(pause);
  }
  if (!r.ok) throw new Error(`Belegung nicht abrufbar (${r.status})`);
  const dl = (radius + 200) / 111320, umfeld = orte.lader.filter((l) => Math.abs(l.la - mitte.la) < dl && Math.abs(l.lo - mitte.lo) < dl * 1.8);
  const antwort = await r.json(), stand = ordneZu(antwort.items || [], umfeld), ganz = !antwort.next_offset;
  // die Antwort gilt auch für alle anderen Säulen im abgefragten Kreis
  for (const l of new Set([...offen, ...umfeld.filter((l) => meter(mitte, l) <= radius - 150)])) if (ganz || stand.has(l)) speicher.set(l.id, { zeit: Date.now(), stand: stand.get(l) || null });
}
