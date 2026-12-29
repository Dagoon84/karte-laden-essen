// Öffnungszeiten aus OSM ("Mo-Th 10:00-23:00; Fr,Sa 10:00-01:00; PH off") verstehen.
// Deckt die Schreibweisen ab, die bei Restaurants vorkommen; alles andere gilt als unbekannt.
const TAGE = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const KURZ = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const T = "(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)";
const ZEIT = "\\d{1,2}:\\d{2}\\s*-\\s*\\d{1,2}:\\d{2}";
const REGEL = new RegExp(`^(${T}(?:\\s*-\\s*${T})?(?:\\s*,\\s*${T}(?:\\s*-\\s*${T})?)*)?\\s*:?\\s*(${ZEIT}(?:\\s*,\\s*${ZEIT})*|24/7|off|closed)`);
const speicher = new Map();

/** → null (unbekannt) oder { tage: [[von, bis] … je Wochentag 0 = So], ph: Zeiten | null, immer } – Minuten, bis > 1440 = nach Mitternacht */
export function lies(text) {
  if (!speicher.has(text)) speicher.set(text, text ? zerlege(text) : null);
  return speicher.get(text);
}

// Zusätze, die an den normalen Zeiten nichts ändern: Kommentar als eigene Regel, vage Feiertage
const ohneZusatz = (t) => t.replace(/;\s*"[^"]*"\s*$/, "")
  .replace(/[;,]\s*PH(\s+(open|unknown|\d{1,2}:\d{2}\+|-1 day\s[^;]*))?\s*(?=;|$)/g, "");

function zerlege(text) {
  const tage = Array.from({ length: 7 }, () => []);
  let ph = null, rest = ohneZusatz(text).trim(), zusatz = false, irgendwas = false;
  while (rest) {
    const m = REGEL.exec(rest);
    if (!m) return null;
    const zeiten = /^(off|closed)$/.test(m[2]) ? [] : m[2] === "24/7" ? [[0, 1440]] : m[2].split(",").map((z) => {
      const [a, b, c, d] = z.match(/\d+/g).map(Number);
      const von = a * 60 + b, bis = c * 60 + d;
      return [von, bis <= von ? bis + 1440 : bis];
    });
    const wann = m[1] ? tageAus(m[1]) : [0, 1, 2, 3, 4, 5, 6];
    if (!wann) return null;
    for (const t of wann) {
      if (t === "PH") ph = zusatz && ph ? [...ph, ...zeiten] : zeiten;
      else tage[t] = zusatz ? [...tage[t], ...zeiten] : zeiten;
    }
    irgendwas = true;
    rest = rest.slice(m[0].length);
    const trenner = /^\s*(;|,|\|\|)?\s*/.exec(rest);
    if (rest.trim() && !trenner[1]) return null;
    zusatz = trenner[1] === ",";
    rest = rest.slice(trenner[0].length);
  }
  if (!irgendwas) return null;
  tage.forEach((z) => z.sort((a, b) => a[0] - b[0]));
  return { tage, ph, immer: tage.every((z) => z.length === 1 && z[0][0] === 0 && z[0][1] === 1440) };
}

function tageAus(text) {
  const aus = [];
  for (const teil of text.split(",")) {
    const [a, b] = teil.split("-").map((x) => x.trim());
    if (b && (a === "PH" || b === "PH")) return null; // „Mo-PH“ ist kein Bereich, den man abzählen kann
    if (a === "PH") { aus.push("PH"); continue; }
    const von = TAGE.indexOf(a), bis = b ? TAGE.indexOf(b) : von;
    for (let t = von; ; t = (t + 1) % 7) { aus.push(t); if (t === bis) break; }
  }
  return aus;
}

/** Bundesweite Feiertage; regionale fehlen bewusst (Bundesland ist nicht bekannt) */
export function feiertag(d) {
  const j = d.getFullYear(), fest = { "1.1": "Neujahr", "1.5": "Tag der Arbeit", "3.10": "Tag der Deutschen Einheit", "25.12": "1. Weihnachtstag", "26.12": "2. Weihnachtstag" };
  const f = fest[`${d.getDate()}.${d.getMonth() + 1}`];
  if (f) return f;
  const a = j % 19, b = Math.floor(j / 100), c = j % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  const ostern = new Date(j, Math.floor(n / 31) - 1, (n % 31) + 1);
  const abstand = Math.round((new Date(j, d.getMonth(), d.getDate()) - ostern) / 864e5);
  return { "-2": "Karfreitag", 1: "Ostermontag", 39: "Christi Himmelfahrt", 50: "Pfingstmontag" }[abstand] || null;
}

// Kein Feiertag, aber viele Restaurants schließen am Nachmittag
const kurzerTag = (d) => ({ "24.12": "Heiligabend", "31.12": "Silvester" })[`${d.getDate()}.${d.getMonth() + 1}`];

const zeitenAm = (p, d) => (p.ph && feiertag(d) ? p.ph : p.tage[d.getDay()]);
const plusTage = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** → null | { offen, immer, wechsel: Date | null, hinweis } */
export function status(text, wann = new Date()) {
  const p = lies(text);
  if (!p) return null;
  const f = feiertag(wann), kurz = kurzerTag(wann);
  const hinweis = kurz ? `${kurz}: Viele Restaurants schließen früher` : f && !p.ph ? `${f}: Zeiten können abweichen` : "";
  if (p.immer && !(p.ph && f)) return { offen: true, immer: true, wechsel: null, hinweis };
  // Zeiträume von gestern bis in 8 Tagen als echte Zeitpunkte, lückenlose zusammengefasst
  const spannen = [];
  for (let i = -1; i <= 8; i++) {
    const tag = plusTage(wann, i);
    for (const [von, bis] of zeitenAm(p, tag)) {
      const a = new Date(tag.getFullYear(), tag.getMonth(), tag.getDate(), 0, von), b = new Date(tag.getFullYear(), tag.getMonth(), tag.getDate(), 0, bis);
      spannen.push([a, b]);
    }
  }
  spannen.sort((a, b) => a[0] - b[0]);
  const dicht = [];
  for (const s of spannen) {
    const l = dicht[dicht.length - 1];
    if (l && s[0] <= l[1]) { if (s[1] > l[1]) l[1] = s[1]; } else dicht.push([...s]);
  }
  for (const [a, b] of dicht) {
    if (wann >= a && wann < b) return { offen: true, immer: false, wechsel: b, hinweis };
    if (a > wann) return { offen: false, immer: false, wechsel: a, hinweis };
  }
  return { offen: false, immer: false, wechsel: null, hinweis };
}

const UHR = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
const uhr = (d) => UHR.format(d);

/** Kurztext: { art: "offen" | "bald" | "zu" | "unbekannt", text } */
export function statusText(text, wann = new Date()) {
  const s = status(text, wann);
  if (!s) return { art: "unbekannt", text: "Öffnungszeiten unbekannt" };
  if (s.immer) return { art: "offen", text: "Rund um die Uhr offen", hinweis: s.hinweis };
  if (!s.wechsel) return { art: s.offen ? "offen" : "zu", text: s.offen ? "Offen" : "Geschlossen", hinweis: s.hinweis };
  const min = (s.wechsel - wann) / 6e4;
  if (s.offen) return { art: min <= 45 ? "bald" : "offen", text: min > 1440 ? "Offen" : `${min <= 45 ? "Schließt um" : "Offen bis"} ${uhr(s.wechsel)}`, hinweis: s.hinweis };
  const tag = s.wechsel.toDateString() === wann.toDateString() ? "" : s.wechsel.toDateString() === plusTage(wann, 1).toDateString() ? "morgen " : KURZ[s.wechsel.getDay()] + " ";
  return { art: "zu", text: `Zu, öffnet ${tag}${uhr(s.wechsel)}`, hinweis: s.hinweis };
}

/** Wochenübersicht: [{ tage: "Mo–Do", zeiten: "10:00–23:00", heute }] */
export function woche(text, wann = new Date()) {
  const p = lies(text);
  if (!p) return null;
  const f = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const als = (z) => (!z.length ? "geschlossen" : z.map(([a, b]) => (a === 0 && b === 1440 ? "24 Stunden" : `${f(a)}–${f(b) === "00:00" ? "24:00" : f(b)}`)).join(", "));
  // "bis 24:00" + "00:00–02:00" am Folgetag liest sich besser als eine Öffnung bis 02:00
  const tage = p.tage.map((z) => z.map((x) => [...x]));
  if (!p.immer) for (let t = 0; t < 7; t++) {
    const l = tage[t][tage[t].length - 1], n = tage[(t + 1) % 7][0];
    if (l && n && l[1] === 1440 && n[0] === 0 && n[1] <= 600) { l[1] = 1440 + n[1]; n[2] = true; }
  }
  tage.forEach((z, t) => { tage[t] = z.filter((x) => !x[2]); });
  const aus = [];
  for (const t of [1, 2, 3, 4, 5, 6, 0]) {
    const z = als(tage[t]), l = aus[aus.length - 1], heute = wann.getDay() === t;
    if (l && l.zeiten === z) { l.bis = KURZ[t]; l.heute ||= heute; } else aus.push({ von: KURZ[t], bis: null, zeiten: z, heute });
  }
  const zeilen = aus.map((x) => ({ tage: x.bis ? `${x.von}–${x.bis}` : x.von, zeiten: x.zeiten, heute: x.heute }));
  if (p.ph) zeilen.push({ tage: "Feiertag", zeiten: als(p.ph), heute: false });
  if (feiertag(wann) && p.ph) zeilen.forEach((z) => { z.heute = z.tage === "Feiertag"; });
  return zeilen;
}
