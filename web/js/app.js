// Essen & Laden – Bedienung
import { MARKEN, ESSEN, LADER, STUFEN, orte, lade, ladeSonst, anbieter, auswahl, passendeLader, finde, meter, sucheEigene } from "./daten.js";
import { statusText, woche, status } from "./zeiten.js";
import { sucheOrt, route as holeRoute, strecke, umweg } from "./dienste.js";
import { belegung, belegungText, holeBelegung } from "./belegung.js";
import * as karte from "./karte.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const FORM = [0, 1].map((n) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: n })), UHR = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
const zahl = (n) => FORM[0].format(n);
const mText = (m) => (m >= 1000 ? `${FORM[m < 10000 ? 1 : 0].format(m / 1000)} km` : `${Math.round(m)} m`);
const uhr = (d) => UHR.format(d);
const dauer = (s) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`; };
const gehzeit = (m) => Math.max(1, Math.round((m * 1.3) / 80)); // Umwegfaktor 1,3; 80 m pro Minute
const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const handy = () => document.documentElement.classList.contains("handy");
const merke = {
  lies(k, sonst) { try { return JSON.parse(localStorage.getItem("el-" + k)) ?? sonst; } catch { return sonst; } },
  schreib(k, v) { try { localStorage.setItem("el-" + k, JSON.stringify(v)); return true; } catch { return false; } }, // voll oder gesperrt
};

// ── Zustand ─────────────────────────────────────────────────────────────────
const GRUND = { modus: "kombi", m: 300, marken: [...ESSEN, ...LADER], kw: 0, offen: false, drive: false };
const f = (() => {
  const g = { ...GRUND, ...merke.lies("filter", {}) };
  g.marken = new Set((Array.isArray(g.marken) ? g.marken : GRUND.marken).filter((k) => MARKEN[k]));
  if (!STUFEN.includes(g.m)) g.m = GRUND.m;
  return g;
})();
let tab = "karte", stopps = [], sicht = [], gezeigt = 40, offenerOrt = null, geladen = false, kartenFehler = false;
let ich = null, ziel = null;           // eigener Standort, gesuchter Ort
let fahrt = null;                      // geplante Route { von, nach, meter, sekunden, linie, abstand, start }
let pause = 0, korridor = merke.lies("korridor", 2000);
let gemerkt = [];
const liesGemerkt = () => { const g = merke.lies("gemerkt", gemerkt); return Array.isArray(g) ? g.filter((x) => typeof x?.id === "string") : []; };
gemerkt = liesGemerkt();
/** Merkliste ändern: immer vom gespeicherten Stand aus, ein zweites Fenster kann sie inzwischen geändert haben */
function aendereGemerkt(tun) {
  const neu = tun(liesGemerkt()), ok = merke.schreib("gemerkt", neu);
  if (ok) gemerkt = neu; else melde("Nicht gespeichert: Der Speicher des Browsers ist voll oder gesperrt");
  return ok;
}

const UMKREISE = [5000, 10000, 25000, 50000];
let umkreis = merke.lies("umkreis", 10000);
if (!UMKREISE.includes(umkreis)) umkreis = 10000;
const bezug = () => ziel || ich;
/** Gesuchter Ort: Punkt und Suchkreis auf der Karte, die Liste zeigt genau die Stopps darin. Auf einer Route ruht beides. */
const suchkreis = () => (ziel && !fahrt ? ziel : null);
const imUmkreis = () => stopps.filter((s) => meter(ziel, s.p) <= umkreis);
function setzeZiel(o, hin = true) {
  ziel = o; gezeigt = 40;
  zeichneZiel(); zeichneListe(); zeichneLage();
  if (hin && suchkreis()) karte.rahmeKreis(ziel, umkreis);
}
function zeichneZiel() {
  $("umkreis-wahl").hidden = !suchkreis();
  segmente($("umkreis"), UMKREISE.map((m) => [m, mText(m)]), umkreis, (v) => { umkreis = +v; merke.schreib("umkreis", umkreis); setzeZiel(ziel); document.querySelector(`#umkreis [data-w="${v}"]`)?.focus(); });
  karte.zeigeZiel(suchkreis(), umkreis);
}
const titel = anbieter;

// ── Bausteine ───────────────────────────────────────────────────────────────
const marke = (art) => (MARKEN[art].typ === "essen" ? `<span class="marke" data-art="${art}" aria-hidden="true">${MARKEN[art].kurz}</span>` : `<span class="marke strom" aria-hidden="true">${icon("blitz")}</span>`);
const tafel = (kw) => (kw ? `<span class="kw">${kw}<small> kW</small></span>` : `<span class="kw">kW ?</span>`);
const zustand = (p, wann) => { const s = statusText(p.h, wann); return `<span class="status ${s.art}">${esc(s.text)}</span>`; };
const wannDa = (s) => (fahrt && s.bei != null ? new Date(+fahrt.start + s.bei * fahrt.sekunden * 1000) : new Date());

// ── Live-Belegung ───────────────────────────────────────────────────────────
// Jede Anzeige trägt die Kennungen ihrer Säulen (data-live) und wird nach einer Abfrage an Ort und Stelle erneuert
let liveFehler = false, liveUm = null;
function liveHtml(ids, knapp) {
  const lader = ids.map((id) => orte.nachId.get(id)).filter(Boolean), st = lader.map(belegung);
  const t = belegungText(st, knapp ? 0 : lader.reduce((n, l) => n + (l.n || 0), 0));
  if (t) return `<span class="status ${t.art}">${t.text}</span>${t.rest && !knapp ? ` <small>${t.rest}</small>` : ""}`;
  if (knapp) return "";
  const still = (x) => `<span class="status unbekannt">${x}</span>`;
  if (st.some((x) => x === undefined)) return still(liveFehler ? "Belegung gerade nicht abrufbar" : "Belegung wird abgefragt …");
  return still(st.some(Boolean) ? "Keine aktuelle Belegung gemeldet" : "Meldet keine Belegung");
}
const live = (lader, knapp = false) => { const ids = lader.map((l) => l.id); return `<span class="live" data-live="${esc(ids.join(" "))}"${knapp ? " data-knapp" : ""}>${liveHtml(ids, knapp)}</span>`; };
// Das Register hinkt nach: Melden sich mehr Ladepunkte, als dort stehen, gilt die Meldung
const punkte = (l) => { const s = belegung(l), n = Math.max(l.n || 0, s && !s.alt ? s.gesamt : 0); return `${n} ${n === 1 ? "Ladepunkt" : "Ladepunkte"}`; };
const punkteHtml = (l) => `<span data-punkte="${esc(l.id)}">${punkte(l)}</span>`;
const liveQuelle = () => (liveUm ? `Belegung von ${uhr(liveUm)} Uhr, Daten: <a href="https://mobidata-bw.de" target="_blank" rel="noopener">MobiData BW</a>` : "");
async function frageLive(lader, eilig = true) {
  if (!lader.length) return;
  try { if (!navigator.onLine) throw new Error("offline"); await holeBelegung(lader, eilig); liveFehler = false; liveUm = new Date(); }
  catch { liveFehler ||= eilig; }
  document.querySelectorAll("[data-live]").forEach((e) => { const neu = liveHtml(e.dataset.live.split(" "), "knapp" in e.dataset); if (e.innerHTML !== neu) e.innerHTML = neu; });
  document.querySelectorAll("[data-punkte]").forEach((e) => { e.textContent = punkte(orte.nachId.get(e.dataset.punkte)); });
  if ($("live-quelle")) $("live-quelle").innerHTML = liveQuelle();
  try { karte.belegungNeu(); } catch { /* ohne Karte */ }
}
const blattLader = () => (offenerOrt.typ === "lader" ? [offenerOrt] : (passendeLader(offenerOrt, f).length ? passendeLader(offenerOrt, f) : offenerOrt.nah.slice(0, 4)).slice(0, alleSaeulen ? 60 : 6).map((x) => x.l));
// Nah herangezoomt: die Stopps um die Kartenmitte gleich mit abfragen (nicht auf einer Route, dort zählt erst die Ankunft)
let liveUhr;
function liveUmgebung() {
  clearTimeout(liveUhr);
  liveUhr = setTimeout(() => {
    const m = karteMitte();
    if (!m || m.z < 12 || fahrt || document.hidden || !geladen) return;
    const drin = karte.imBild();
    frageLive([...new Set(stopps.filter((s) => drin(s.p)).map((s) => ({ s, d: meter(m, s.p) })).sort((a, b) => a.d - b.d).slice(0, m.z >= 14 ? 60 : 8).flatMap(({ s }) => (s.p.typ === "lader" ? [s.p] : s.lader.map((x) => x.l))))], false);
  }, 700);
}
function erneuereLive() { if (document.hidden || !geladen) return; if (offenerOrt) frageLive(blattLader()); liveUmgebung(); }

// ── Übrige Anbieter: eigene, größere Datei, erst wenn jemand sie sehen will ──
let sonstLaeuft = false;
async function holeSonst() {
  if (orte.sonstDa) return true;
  sonstLaeuft = true; zeichneFilter();
  try { await ladeSonst(); return true; }
  catch (e) { console.error(e); melde(navigator.onLine ? "Die sonstigen Säulen konnten nicht geladen werden" : "Für die sonstigen Säulen brauchst du einmal Netz"); return false; }
  finally { sonstLaeuft = false; rechne(); liveUmgebung(); }
}

function eintrag(s, opt = {}) {
  const { p } = s, b = bezug(), essen = p.typ === "essen";
  const ab = p.ab || s.lader?.find((x) => x.l.ab)?.l.ab;
  const von = essen ? [...new Set(s.lader.map(({ l }) => titel(l)))] : [], wer = von.slice(0, 3).join(", ") + (von.length > 3 ? ` und ${von.length - 3} weitere` : "");
  const frei = fahrt ? "" : essen ? (s.lader.length ? live(s.lader.map((x) => x.l), true) : "") : live([p], true);
  return `<li><button class="eintrag${offenerOrt === p ? " an" : ""}" data-id="${esc(p.id)}">${marke(p.art)}<span class="mitte">
    <span class="name">${esc(titel(p))} <span class="wo">${esc(p.z || p.stadt)}</span>${ab ? `<span class="bab" title="Autobahn">${esc(ab.replace("A ", ""))}</span>` : ""}</span>
    ${essen ? (s.lader.length ? `<span class="strom-zeile">${tafel(s.kw)} ${esc(wer)}, ${s.lader[0].m} m ${frei}</span>` : "") : `<span class="strom-zeile">${tafel(p.kw)} ${p.n ? punkteHtml(p) : ""} ${frei}</span>`}
    ${essen ? zustand(p, wannDa(s)) : `<span class="leise">${esc(p.s)}</span>`}</span>
    ${opt.rechts ?? (b ? `<span class="entf">${mText(meter(b, p))}</span>` : "")}</button></li>`;
}

// ── Auswahl berechnen und überall anzeigen ──────────────────────────────────
function offenPruefer() {
  if (!f.offen) return null;
  const jetzt = new Date();
  return (r) => status(r.h, jetzt)?.offen;
}
function rechne() {
  if (!geladen) return;
  if (fahrt) {
    stopps = [];
    for (const s of auswahl({ ...f, modus: "kombi" })) {
      const a = fahrt.abstand(s.p, korridor);
      if (!a) continue;
      s.neben = a.m; s.bei = a.bei;
      if (f.offen && !status(s.p.h, wannDa(s))?.offen) continue;
      stopps.push(s);
    }
    stopps.sort((a, b) => a.bei - b.bei);
  } else stopps = auswahl(f, offenPruefer());
  merke.schreib("filter", { ...f, marken: [...f.marken] });
  karte.zeige(fahrt ? fahrtSicht() : stopps, fahrt ? { ...f, modus: "kombi" } : f, !!fahrt);
  zeichneFilter(); zeichneZiel(); zeichneListe(); zeichneLage();
  if (fahrt) zeichneRoute();
  if (offenerOrt) zeichneBlatt();
}
const fahrtSicht = () => (pause ? stopps.filter((s) => Math.abs(s.bei * fahrt.sekunden - pause * 3600) <= 1800) : stopps);

function zeichneListe() {
  if (!geladen || (handy() && tab !== "liste")) return; // auf dem Handy erst bauen, wenn sie zu sehen ist
  let drin = () => true;
  try { drin = karte.imBild(); } catch { /* Karte noch nicht da oder kein WebGL */ }
  const quelle = fahrt ? fahrtSicht() : stopps;
  const b = bezug(), m = (!kartenFehler && karteMitte()) || b;
  const kreis = suchkreis();
  sicht = kreis ? imUmkreis() : quelle.filter((s) => drin(s.p));
  const punkt = kreis || (b && drin(b) ? b : m);
  if (punkt) { for (const s of sicht) s.d = meter(punkt, s.p); sicht.sort((x, y) => x.d - y.d); }
  const was = f.modus === "kombi" ? ["Stopp", "Stopps"] : ["Ort", "Orte"];
  $("liste-kopf").textContent = `${zahl(sicht.length)} ${was[sicht.length === 1 ? 0 : 1]}`;
  $("liste-unter").textContent = kreis ? `höchstens ${mText(umkreis)} Luftlinie von ${ziel.name}, nächste zuerst` : sicht.length ? !punkt ? "in ganz Deutschland" : `${m === b ? "" : "im Kartenausschnitt, "}${b && punkt === b ? (ziel ? `nächste zu ${ziel.name} zuerst` : "nächste zuerst") : "von der Kartenmitte aus"}` : "";
  $("liste").innerHTML = sicht.length ? sicht.slice(0, gezeigt).map((s) => eintrag(s)).join("") : leereListe(quelle, punkt);
  $("mehr").hidden = sicht.length <= gezeigt;
}
const karteMitte = () => { try { return karte.mitte(); } catch { return null; } };
function leereListe(quelle, punkt) {
  if (!quelle.length) return `<li class="leer"><b>Kein Ort passt zu deinen Filtern.</b><button class="knopf" data-tu="zuruecksetzen">Filter zurücksetzen</button></li>`;
  const n = punkt && quelle.reduce((x, s) => { const d = meter(punkt, s.p); return !x || d < x.d ? { s, d } : x; }, null);
  return `<li class="leer"><b>${suchkreis() ? `Im Umkreis von ${mText(umkreis)}` : "In diesem Kartenausschnitt"} gibt es keinen Stopp.</b>${n ? `<button class="knopf" data-id="${esc(n.s.p.id)}">Nächsten zeigen (${mText(n.d)})</button>` : ""}</li>`;
}

function zeichneLage() {
  const el = $("lage");
  el.hidden = false;
  if (fahrt) { const n = fahrtSicht().length; el.innerHTML = `<b>${esc(fahrt.von.name)} → ${esc(fahrt.nach.name)}</b> ${zahl(n)} ${n === 1 ? "Stopp" : "Stopps"} ${icon("zu")}`; el.setAttribute("aria-label", "Route beenden"); el.disabled = false; return; }
  el.disabled = true; el.removeAttribute("aria-label");
  if (suchkreis()) { const n = imUmkreis().length; el.innerHTML = `<b>${zahl(n)} ${f.modus === "kombi" ? (n === 1 ? "Stopp" : "Stopps") : (n === 1 ? "Ort" : "Orte")}</b> bis ${mText(umkreis)} um ${esc(ziel.name)}`; return; }
  el.innerHTML = f.modus === "kombi" ? `<b>${zahl(stopps.length)} ${stopps.length === 1 ? "Stopp" : "Stopps"}</b> Ladesäule bis ${mText(f.m)}` : `<b>${zahl(stopps.length)} Orte</b> Essen und Laden einzeln`;
}

// ── Filter ──────────────────────────────────────────────────────────────────
function segmente(el, werte, wert, wahl) {
  el.innerHTML = werte.map(([v, t]) => `<button type="button" aria-pressed="${String(v) === String(wert)}" data-w="${v}">${t}</button>`).join("");
  el.onclick = (e) => { const b = e.target.closest("button"); if (b) wahl(b.dataset.w); };
}
function filterZahl() {
  const fehlt = (g) => (g.some((k) => !f.marken.has(k)) ? 1 : 0);
  return fehlt(ESSEN) + (fehlt(LADER) || f.marken.has("sonst") ? 1 : 0) + (f.kw ? 1 : 0) + (f.offen ? 1 : 0) + (f.drive ? 1 : 0) + (f.modus !== GRUND.modus ? 1 : 0) + (f.m !== GRUND.m && f.modus === "kombi" ? 1 : 0);
}
function zeichneFilter() {
  const fokus = document.activeElement?.closest?.("#filter button[data-w], #filter button[data-marke]");
  const merkmal = fokus && `#${fokus.parentElement.id} [data-${fokus.dataset.w != null ? "w" : "marke"}="${fokus.dataset.w ?? fokus.dataset.marke}"]`;
  segmente($("f-modus"), [["kombi", "Essen + Laden"], ["alle", "Alles einzeln"]], f.modus, (v) => setze({ modus: v }));
  segmente($("f-kw"), [[0, "Alle"], [50, "ab 50"], [150, "ab 150"], [300, "ab 300 kW"]], f.kw, (v) => setze({ kw: +v }));
  $("f-abstand").hidden = f.modus !== "kombi";
  const i = STUFEN.indexOf(f.m);
  $("m-regler").value = i; $("m-regler").setAttribute("aria-valuetext", mText(f.m)); $("m-regler").style.setProperty("--voll", `${i * 20}%`);
  $("m-wert").textContent = mText(f.m);
  const anzahl = (art) => art === "sonst" ? orte.sonst : orte[MARKEN[art].typ].reduce((n, p) => n + (p.art === art), 0);
  for (const [el, arten] of [["f-essen", ESSEN], ["f-lader", orte.sonst ? [...LADER, "sonst"] : LADER]])
    $(el).innerHTML = arten.map((k) => `<button type="button" class="kachel" data-marke="${k}" aria-pressed="${f.marken.has(k)}">${marke(k)}<span><b>${MARKEN[k].name}</b><small>${k === "sonst" && sonstLaeuft ? "wird geladen …" : k === "sonst" && geladen && !orte.sonstDa && f.marken.has(k) ? "nicht geladen" : geladen ? zahl(anzahl(k)) : "…"}</small></span></button>`).join("");
  $("f-offen").checked = f.offen; $("f-drive").checked = f.drive;
  const n = filterZahl();
  $("filter-zahl").hidden = !n; $("filter-zahl").textContent = n;
  $("filter-btn").setAttribute("aria-label", n ? `Filter, ${n} aktiv` : "Filter");
  const menge = fahrt ? fahrtSicht().length : stopps.length;
  $("filter-kopf").textContent = geladen ? `${zahl(menge)} ${f.modus === "kombi" || fahrt ? (menge === 1 ? "Stopp" : "Stopps") : "Orte"}` : "Filter";
  const an = { offen: f.offen, kw: f.kw >= 150, drive: f.drive };
  document.querySelectorAll("[data-schnell]").forEach((b) => b.setAttribute("aria-pressed", an[b.dataset.schnell]));
  document.querySelector('[data-schnell="kw"]').textContent = f.kw === 300 ? "ab 300 kW" : "ab 150 kW";
  if (merkmal) document.querySelector(merkmal)?.focus();
}
function setze(neu) { Object.assign(f, neu); gezeigt = 40; rechne(); }
function zuruecksetzen() { Object.assign(f, GRUND, { marken: new Set(GRUND.marken) }); gezeigt = 40; rechne(); }
function filterOffen(auf) {
  if (auf) schliesse(false);
  $("filter").hidden = $("schleier").hidden = !auf;
  document.body.classList.toggle("filter-offen", auf);
  $("filter-btn").setAttribute("aria-expanded", auf);
  (auf ? $("filter-kopf") : $("filter-btn")).focus({ preventScroll: true });
}

// ── Detailblatt ─────────────────────────────────────────────────────────────
const istApple = /iPhone|iPad|Mac/.test(navigator.userAgent);
// Übergabe an die Navigations-App; alle drei laufen auch in CarPlay und Android Auto (Apple Karten nur in CarPlay)
const NAVI = {
  ...(istApple && { apple: { name: "Apple Karten", url: (p) => `https://maps.apple.com/?daddr=${p.la},${p.lo}&dirflg=d` } }),
  google: { name: "Google Maps", url: (p) => `https://www.google.com/maps/dir/?api=1&destination=${p.la},${p.lo}&travelmode=driving&dir_action=navigate` },
  waze: { name: "Waze", url: (p) => `https://waze.com/ul?ll=${p.la},${p.lo}&navigate=yes` },
};
let naviApp = merke.lies("navi", "");
if (!NAVI[naviApp]) naviApp = Object.keys(NAVI)[0];
let alleSaeulen = false, naviZiel = "lader", anfahrt = null; // Ziel im Blatt: Säule oder Restaurant; Strecke vom eigenen Standort
const naviLink = (k, p, klasse, text = NAVI[k].name) => `<a class="${klasse}" data-navi="${k}" href="${esc(NAVI[k].url(p))}" target="_blank" rel="noopener">${text}</a>`;
const naviPfeil = (p) => `<a class="hin" data-navi="${naviApp}" href="${esc(NAVI[naviApp].url(p))}" target="_blank" rel="noopener" aria-label="Navigation zu ${esc(titel(p))} mit ${NAVI[naviApp].name}">${icon("ort")}</a>`;
const mitStopp = (p) => `https://www.google.com/maps/dir/?api=1&origin=${fahrt.von.la},${fahrt.von.lo}&destination=${fahrt.nach.la},${fahrt.nach.lo}&waypoints=${p.la},${p.lo}&travelmode=driving`;
const istGemerkt = (p) => gemerkt.some((g) => finde(g.id, g.name) === p);

function oeffne(p, hin = true) {
  if (!p) return;
  if (!$("filter").hidden) filterOffen(false);
  if (offenerOrt !== p) { naviZiel = "lader"; alleSaeulen = false; anfahrtWeg(); }
  offenerOrt = p;
  if (handy() && tab !== "karte") wechsle("karte");
  zeichneBlatt();
  karte.waehle(p, hin);
  frageLive(blattLader());
  document.querySelectorAll(".eintrag").forEach((e) => e.classList.toggle("an", e.dataset.id === p.id));
  $("blatt").scrollTop = 0;
  $("blatt-titel").focus({ preventScroll: true });
  adresse();
}
function schliesse(fokus = true) {
  if (!offenerOrt) return;
  const id = offenerOrt.id;
  anfahrtWeg();
  offenerOrt = null; $("blatt").hidden = true; document.body.classList.remove("blatt-offen");
  karte.waehle(null);
  document.querySelectorAll(".eintrag.an").forEach((e) => e.classList.remove("an"));
  if (fokus) document.querySelector(`.panel [data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  adresse();
}
function zeichneBlatt() {
  const p = offenerOrt, el = $("blatt"), essen = p.typ === "essen", s = fahrt && stopps.find((x) => x.p === p);
  const wann = s ? wannDa(s) : new Date(), b = bezug();
  let lader = essen ? passendeLader(p, f) : [];
  const andere = essen && !lader.length ? p.nah.slice(0, 4) : []; // z. B. gemerkter Ort, der nicht zum Filter passt
  const laderZeile = ({ l, m }) => `<li><button class="saeule" data-id="${esc(l.id)}">${tafel(l.kw)}<span class="mitte"><b>${esc(titel(l))}</b>${live([l])}<small>${[l.n ? `${punkteHtml(l)}${l.hpc && l.hpc < l.n ? `, ${l.hpc} ab 150 kW` : ""}` : "", `${m} m, etwa ${gehzeit(m)} min zu Fuß`].filter(Boolean).join(" · ")}</small></span></button>${naviPfeil(l)}</li>`;
  const nebenan = !essen ? orte.essen.flatMap((r) => r.nah.filter((x) => x.l === p).map((x) => ({ r, m: x.m }))).sort((x, y) => x.m - y.m).slice(0, 4) : [];
  const bester = lader.length ? lader.reduce((x, y) => (y.l.kw > x.l.kw ? y : x)).l : null;
  const z = essen && statusText(p.h, wann), plan = essen && woche(p.h, wann);
  const zielOrt = naviZiel === "essen" || !bester ? p : bester;
  el.innerHTML = `<div class="schild">
      <span class="griff" aria-hidden="true"></span>
      ${marke(p.art)}
      <div class="schild-text"><h2 id="blatt-titel" tabindex="-1">${esc(titel(p))}</h2><p>${esc([p.z, p.s, p.o].filter(Boolean).join(", ")) || "Adresse unbekannt"}</p></div>
      <button class="rund" data-tu="zu" aria-label="Schließen">${icon("zu")}</button>
    </div>
    <div class="blatt-inhalt">
      ${s ? `<p class="unterwegs"><b>km ${zahl(Math.round(s.bei * fahrt.meter / 1000))}, Ankunft gegen ${uhr(wann)}</b><span id="umweg">Umweg wird berechnet …</span></p>` : ""}
      <p class="eckdaten">${essen ? `<span class="status ${z.art}">${esc(z.text)}${s && z.art !== "unbekannt" ? " (bei Ankunft)" : ""}</span>` : `${tafel(p.kw)} <span>${p.n ? `${punkteHtml(p)}${p.hpc && p.hpc < p.n ? `, ${p.hpc} ab 150 kW` : ""}` : "Zahl der Ladepunkte unbekannt"}</span>`}
        ${p.drive ? "<span>Drive-in</span>" : ""}${p.rolli ? "<span>Rollstuhlgerecht</span>" : ""}${b ? `<span>${mText(meter(b, p))} Luftlinie</span>` : ""}</p>
      ${essen ? "" : `<p class="belegung">${live([p])}</p>`}
      ${z && z.hinweis ? `<p class="hinweis">${esc(z.hinweis)}</p>` : ""}
      <div class="taten">
        ${bester ? `<div class="segmente" role="group" aria-label="Ziel der Navigation">${[["lader", `Zur Säule${titel(bester).length < 15 ? ` (${esc(titel(bester))})` : ""}`], ["essen", "Zum Restaurant"]].map(([k, t]) => `<button type="button" data-ziel="${k}" aria-pressed="${naviZiel === k}">${t}</button>`).join("")}</div>` : ""}
        ${Object.keys(NAVI).sort((x, y) => (y === naviApp) - (x === naviApp)).map((k) => naviLink(k, zielOrt, `knopf${k === naviApp && !s ? " haupt" : ""}`)).join("")}
        ${s ? `<a class="knopf haupt" href="${esc(mitStopp(zielOrt))}" target="_blank" rel="noopener">Ganze Route mit Stopp (Google)</a>` : `<button class="knopf" data-tu="anfahrt" id="anfahrt">${anfahrtText(zielOrt)}</button>`}
        <button class="knopf nur-i${istGemerkt(p) ? " an" : ""}" data-tu="merken" aria-pressed="${istGemerkt(p)}" aria-label="Merken">${icon("stern")}</button>
        <button class="knopf nur-i" data-tu="teilen" aria-label="Teilen">${icon("teilen")}</button>
      </div>
      ${lader.length ? `<h3>Laden in Laufnähe</h3><ul class="saeulen">${lader.slice(0, alleSaeulen ? 60 : 6).map(laderZeile).join("")}</ul>${lader.length > 6 && !alleSaeulen ? `<button class="knopf" data-tu="alle">Alle ${lader.length} Standorte zeigen</button>` : ""}` : ""}
      ${essen && !lader.length ? `<h3>${andere.length ? "Laden in der Nähe, außerhalb deiner Filter" : "Laden"}</h3>${andere.length ? `<ul class="saeulen">${andere.map(laderZeile).join("")}</ul>` : `<p class="leise">Im Umkreis von 1 km ist keine Säule dieser Anbieter bekannt.</p>`}` : ""}
      <p class="leise">${s ? "Die Belegung gilt für jetzt, nicht für deine Ankunft. " : ""}<span id="live-quelle">${liveQuelle()}</span></p>
      ${nebenan.length ? `<h3>Essen in Laufnähe</h3><ul class="saeulen">${nebenan.map(({ r, m }) => `<li><button class="saeule" data-id="${esc(r.id)}">${marke(r.art)}<span class="mitte"><b>${esc(titel(r))}</b><small>${m} m, etwa ${gehzeit(m)} min zu Fuß</small>${zustand(r, new Date())}</span></button>${naviPfeil(r)}</li>`).join("")}</ul>` : ""}
      ${plan ? `<h3>Öffnungszeiten</h3><table class="zeiten"><tbody>${plan.map((t) => `<tr${t.heute ? ' class="heute"' : ""}><th scope="row">${t.tage}</th><td>${t.zeiten}</td></tr>`).join("")}</tbody></table>` : essen && p.h ? `<h3>Öffnungszeiten</h3><p>${esc(p.h)}</p>` : ""}
      ${p.nurOsm ? `<p class="hinweis">Diese Säule steht nur in OpenStreetMap, nicht im amtlichen Register. Sie könnte abgebaut sein.</p>` : ""}
      <p class="leise"><a href="https://www.openstreetmap.org/note/new#map=19/${p.la}/${p.lo}" target="_blank" rel="noopener">Stimmt etwas nicht? In OpenStreetMap melden</a></p>
    </div>`;
  el.hidden = false; document.body.classList.add("blatt-offen");
  if (s) zeigeUmweg(zielOrt);
}
// Fahrzeit und Strecke vom eigenen Standort, erst auf Knopfdruck (dann geht der Standort an den Routendienst)
const anfahrtText = (p) => (anfahrt?.ort === p ? `${dauer(anfahrt.sekunden)}, ${mText(anfahrt.meter)} von hier` : "Fahrzeit von hier");
function anfahrtWeg() { if (!anfahrt) return; anfahrt = null; if (!fahrt) karte.zeigeRoute(null); }
async function zeigeAnfahrt() {
  const p = offenerOrt, ziel = naviZiel === "essen" || p.typ === "lader" ? p : passendeLader(p, f).reduce((x, y) => (!x || y.l.kw > x.l.kw ? y : x), null)?.l || p, wahl = naviZiel;
  if (anfahrt?.ort === ziel) return karte.rahme(anfahrt.linie);
  const k = $("anfahrt"); k.disabled = true; k.textContent = "Wird berechnet …";
  try {
    const r = await holeRoute(await standort(), ziel);
    if (offenerOrt !== p || naviZiel !== wahl || fahrt) return;
    anfahrt = { ...r, ort: ziel }; karte.zeigeRoute(r.linie); karte.rahme(r.linie);
  } catch (e) { melde(navigator.onLine ? e.message : "Dafür brauchst du Netz."); }
  if (offenerOrt === p) { zeichneBlatt(); $("anfahrt")?.focus({ preventScroll: true }); }
}
async function zeigeUmweg(wohin) {
  // Das Feld gehört zu genau dieser Anzeige; nach dem nächsten Zeichnen gibt es ein neues, späte Antworten landen im alten
  const r = fahrt, k = wohin.id, feld = $("umweg");
  try {
    if (!r.umwege.has(k)) r.umwege.set(k, umweg(r.von, wohin, r.nach, r.sekunden));
    const s = await r.umwege.get(k);
    feld.textContent = s < 60 ? "praktisch kein Umweg" : `${dauer(s)} Umweg`;
  } catch { r.umwege.delete(k); feld.textContent = "Umweg nicht berechenbar"; }
}

function merken(p) {
  const da = istGemerkt(p);
  if (!aendereGemerkt((alle) => { const rest = alle.filter((g) => finde(g.id, g.name) !== p); return da ? rest : [{ id: p.id, name: titel(p), ort: p.stadt }, ...rest]; })) return;
  zeichneGemerkt(); if (offenerOrt === p) zeichneBlatt();
  melde(da ? "Nicht mehr gemerkt" : "Gemerkt", da && (() => merken(p)));
}
function zeichneGemerkt(nachladen = true) {
  const da = gemerkt.map((g) => ({ g, p: finde(g.id, g.name) }));
  $("gemerkt-unter").textContent = da.length ? "Nur in diesem Browser gespeichert" : "";
  if (nachladen && tab === "gemerkt" && !orte.sonstDa && !sonstLaeuft && da.some(({ g, p }) => !p && g.id.startsWith("sonst:"))) holeSonst().then(() => zeichneGemerkt(false));
  $("gemerkt").innerHTML = da.length ? da.map(({ g, p }) => {
    if (!p && !orte.sonstDa && g.id.startsWith("sonst:")) return `<li class="fort"><span>${esc(g.name)} ${esc(g.ort)}<small>${sonstLaeuft ? "Wird geladen …" : "Gerade nicht geladen"}</small></span></li>`;
    if (!p) return `<li class="fort"><span>${esc(g.name)} ${esc(g.ort)}<small>Steht nicht mehr in den Daten</small></span><button class="knopf klein" data-weg="${esc(g.id)}">Entfernen</button></li>`;
    const lader = p.typ === "essen" ? passendeLader(p, f) : [];
    return eintrag({ p, lader, kw: lader.reduce((x, { l }) => Math.max(x, l.kw), 0) });
  }).join("") : `<li class="leer"><b>Noch nichts gemerkt.</b>Öffne einen Stopp und tippe auf den Stern. So findest du deine Lieblingsstopps wieder, auch ohne Netz.</li>`;
}
async function teilen(p) {
  const url = `${location.origin}${location.pathname}#s=${p.id}`;
  const text = `${titel(p)} ${p.stadt}`;
  try { if (navigator.share) await navigator.share({ title: text, url }); else { await navigator.clipboard.writeText(url); melde("Link kopiert"); } }
  catch (e) { if (e.name !== "AbortError") melde("Teilen hat nicht geklappt"); }
}

let meldeUhr;
function melde(text, rueck) {
  const el = $("meldung");
  el.innerHTML = `<span>${esc(text)}</span>${rueck ? "<button>Rückgängig</button>" : ""}`;
  el.classList.add("da");
  if (rueck) el.querySelector("button").onclick = () => { el.classList.remove("da"); rueck(); };
  clearTimeout(meldeUhr); meldeUhr = setTimeout(() => el.classList.remove("da"), rueck ? 6000 : 3500);
}

// ── Ortssuche mit Vorschlägen ───────────────────────────────────────────────
const gewaehlt = { von: null, nach: null };
function suchfeld(art, uebernimm) {
  const huelle = document.querySelector(`[data-suche="${art}"]`), feld = huelle.querySelector("input"), box = document.createElement("ul");
  let treffer = [], fuer = "", aktiv = -1, uhrwerk, lauf = 0; // fuer: Text, zu dem die Vorschläge gehören
  box.className = "vorschlaege"; box.id = `v-${art}`; box.hidden = true; box.setAttribute("role", "listbox"); box.setAttribute("aria-label", "Vorschläge");
  huelle.append(box);
  for (const [k, v] of Object.entries({ role: "combobox", "aria-expanded": "false", "aria-controls": box.id, "aria-autocomplete": "list", autocomplete: "off", spellcheck: "false", enterkeyhint: "search" })) feld.setAttribute(k, v);
  const zu = () => { box.hidden = true; aktiv = -1; feld.setAttribute("aria-expanded", "false"); feld.removeAttribute("aria-activedescendant"); };
  const zeige = (liste, hinweis = "") => {
    treffer = liste; fuer = feld.value.trim(); aktiv = -1;
    box.innerHTML = liste.map((o, i) => `<li role="option" id="v-${art}-${i}" data-i="${i}" aria-selected="false">${o.hier ? icon("ort") : ""}<span><b>${esc(o.name)}</b><small>${esc(o.wo || "")}</small></span></li>`).join("") + (hinweis ? `<li class="hinweis" role="presentation">${esc(hinweis)}</li>` : "");
    box.hidden = !box.innerHTML; feld.setAttribute("aria-expanded", String(!box.hidden));
  };
  const letzte = () => [...(art === "haupt" ? [] : [{ name: "Mein Standort", wo: "", hier: true }]), ...merke.lies("letzte", [])];
  const nimm = async (o) => {
    clearTimeout(uhrwerk); lauf++; // eine noch laufende Suche klappt die Vorschläge sonst wieder auf
    zu(); feld.blur();
    if (o.hier) { feld.value = "Standort wird gesucht …"; try { o = { name: "Mein Standort", ...(await standort()) }; } catch (e) { feld.value = ""; melde(e.message); return; } if (!feld.value) return; }
    else merke.schreib("letzte", [o, ...merke.lies("letzte", []).filter((x) => x.name !== o.name || x.wo !== o.wo)].slice(0, 5));
    feld.value = o.name; uebernimm(o);
  };
  const suche = async (sofort = false) => {
    const text = feld.value.trim(), nr = ++lauf;
    if (text.length < 2) return zeige(letzte());
    try {
      const t = await sucheOrt(text, karteMitte());
      if (nr !== lauf || (!sofort && document.activeElement !== feld)) return;
      if (sofort && t[0]) return nimm(t[0]);
      zeige(t, t.length ? "" : "Nichts gefunden. Prüfe die Schreibweise.");
    } catch {
      if (nr !== lauf || document.activeElement !== feld) return;
      const t = sucheEigene(text), grund = navigator.onLine ? "Die Adresssuche antwortet gerade nicht." : "Ohne Netz gibt es keine Adresssuche.";
      if (sofort && t[0]) return nimm(t[0]);
      zeige(t, `${grund} ${t.length ? "Das sind Orte aus den Daten der Karte." : "Suche nach einer Stadt oder Postleitzahl."}`);
    }
  };
  feld.addEventListener("input", () => { uebernimm(null); aktiv = -1; clearTimeout(uhrwerk); uhrwerk = setTimeout(suche, feld.value.trim().length < 2 ? 0 : 280); });
  feld.addEventListener("focus", () => { if (feld.value) feld.select(); if (feld.value.trim().length < 2) zeige(letzte()); });
  feld.addEventListener("blur", () => setTimeout(zu, 150));
  feld.addEventListener("keydown", (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && treffer.length) {
      e.preventDefault(); aktiv = (aktiv + (e.key === "ArrowDown" ? 1 : -1) + treffer.length) % treffer.length;
      box.querySelectorAll("[role=option]").forEach((li, i) => li.setAttribute("aria-selected", i === aktiv));
      feld.setAttribute("aria-activedescendant", `v-${art}-${aktiv}`);
    } else if (e.key === "Enter") { e.preventDefault(); clearTimeout(uhrwerk); const text = feld.value.trim(), o = treffer[aktiv] || (!box.hidden && text.length >= 2 && fuer === text && treffer[0]); o ? nimm(o) : suche(true); }
    else if (e.key === "Escape" && !box.hidden) { e.stopPropagation(); zu(); }
  });
  box.addEventListener("pointerdown", (e) => e.preventDefault());
  box.addEventListener("click", (e) => { const li = e.target.closest("[data-i]"); if (li) nimm(treffer[+li.dataset.i]); });
}

// ── Standort ────────────────────────────────────────────────────────────────
function standort() {
  return new Promise((ja, nein) => {
    if (!navigator.geolocation || !isSecureContext) return nein(new Error("Dieser Browser gibt hier keinen Standort heraus."));
    navigator.geolocation.getCurrentPosition(({ coords: c }) => {
      ich = { name: "Mein Standort", la: c.latitude, lo: c.longitude }; karte.zeigePosition(ich); ja(ich);
    }, (e) => nein(new Error(e.code === 1 ? "Standort ist gesperrt. Erlaube ihn in den Browser-Einstellungen für diese Seite." : "Standort gerade nicht verfügbar.")), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}
async function zuMir() {
  $("ort").classList.add("laeuft");
  try { const p = await standort(); $("suche").value = ""; setzeZiel(null); if (handy()) wechsle("karte"); karte.fahre(p, 12); zeichneListe(); }
  catch (e) { melde(e.message); }
  $("ort").classList.remove("laeuft");
}

// ── Route ───────────────────────────────────────────────────────────────────
function abfahrt() { const v = $("abfahrt").value; return v ? new Date(v) : new Date(); }
let planung = 0; // zählt mit, damit eine zurückgesetzte Route nicht nachträglich auftaucht
const zeigeLeeren = () => { $("route-leer").hidden = !(fahrt || $("von").value || $("nach").value || $("abfahrt").value); };
const planenBereit = () => { $("planen").disabled = false; $("planen").textContent = "Stopps suchen"; };
/** Route beenden und Start, Ziel und Abfahrt leeren; der Abstand zur Strecke bleibt als Vorliebe stehen */
function leereRoute() {
  planung++; gewaehlt.von = gewaehlt.nach = null;
  for (const id of ["von", "nach", "abfahrt"]) $(id).value = "";
  $("abfahrt-jetzt").hidden = $("route-fehler").hidden = true;
  if (fahrt) beendeRoute();
  planenBereit(); zeigeLeeren(); $("route-kopf").focus({ preventScroll: true }); $("panel").scrollTop = 0;
}
async function plane(rahmen = true) {
  const fehler = $("route-fehler"); fehler.hidden = true;
  const { von, nach } = gewaehlt;
  if (!von || !nach) { fehler.textContent = !von ? "Wähle einen Start aus den Vorschlägen." : "Wähle ein Ziel aus den Vorschlägen."; fehler.hidden = false; $(!von ? "von" : "nach").focus(); return; }
  const nr = ++planung, knopf = $("planen"); zeigeLeeren(); knopf.disabled = true; knopf.textContent = "Strecke wird berechnet …";
  try {
    const r = await holeRoute(von, nach);
    if (nr !== planung) return;
    schliesse(false); anfahrtWeg(); pause = 0;
    fahrt = { ...r, von, nach, umwege: new Map(), abstand: strecke(r.linie), start: abfahrt() };
    karte.zeigeRoute(r.linie); rechne();
    if (rahmen) try { karte.rahme(r.linie); } catch { /* ohne Karte */ }
    adresse();
    $("route-ergebnis").scrollIntoView({ block: "start", behavior: "smooth" });
  } catch (e) { if (nr !== planung) return; fehler.textContent = navigator.onLine ? e.message : "Für die Routenplanung brauchst du Netz."; fehler.hidden = false; }
  finally { if (nr === planung) planenBereit(); }
}
function beendeRoute() {
  fahrt = null; pause = 0; schliesse(false); karte.zeigeRoute(null); $("route-ergebnis").hidden = true; rechne(); adresse();
}
function zeichneRoute() {
  const el = $("route-ergebnis"), liste = fahrtSicht(), std = Math.floor((fahrt.sekunden - 1200) / 3600);
  el.hidden = false;
  const wahl = std >= 1 ? `<fieldset class="wahl"><legend>Pause nach etwa</legend><div class="segmente" id="pause">${[0, ...Array.from({ length: Math.min(std, 5) }, (_, i) => i + 1)].map((h) => `<button type="button" data-w="${h}" aria-pressed="${h === pause}">${h ? `${h} h` : "Egal"}</button>`).join("")}</div></fieldset>` : "";
  el.innerHTML = `<div class="wegweiser"><b>${esc(fahrt.nach.name)}</b><span>${zahl(Math.round(fahrt.meter / 1000))} km</span><small>ab ${esc(fahrt.von.name)} um ${uhr(fahrt.start)}, ${dauer(fahrt.sekunden)} ohne Verkehr und Pausen</small></div>${!$("abfahrt").value && Date.now() - fahrt.start > 15 * 6e4 ? `<p class="hinweis">Die Ankunftszeiten gelten für die Abfahrt um ${uhr(fahrt.start)}. <button class="knopf klein" data-tu="jetzt">Ab jetzt rechnen</button></p>` : ""}${wahl}
    <div class="ergebnis-zeile"><h3>${zahl(liste.length)} ${liste.length === 1 ? "Stopp" : "Stopps"} an der Strecke</h3>${handy() ? `<button class="knopf klein" data-tu="karte">Auf der Karte</button>` : ""}<button class="knopf klein" data-tu="ende">Beenden</button></div>
    ${liste.length ? `<ol class="weg">${liste.map((s) => { const e = eintrag(s, { rechts: "" }); return e.replace("<li>", `<li><span class="km"><b>${zahl(Math.round(s.bei * fahrt.meter / 1000))}</b><small>km</small><small>${uhr(wannDa(s))}</small></span>`); }).join("")}</ol>` : `<p class="leer"><b>Hier passt kein Stopp.</b>Erlaube mehr Abstand zur Strecke oder lockere die Filter.</p>`}`;
}

// ── Bereiche, Adresse, Darstellung ──────────────────────────────────────────
function wechsle(neu) {
  if (!handy() && neu === "karte") neu = "liste";
  tab = neu; document.body.dataset.tab = neu;
  document.querySelectorAll(".hs-tab").forEach((b) => (b.dataset.tab === neu ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  if (neu === "liste") zeichneListe();
  if (neu === "gemerkt") zeichneGemerkt();
}
let adresseUhr;
function adresse() {
  clearTimeout(adresseUhr);
  adresseUhr = setTimeout(() => {
    const m = karteMitte(), t = [], o = (p) => `${p.la.toFixed(5)},${p.lo.toFixed(5)},${encodeURIComponent(p.name)}`;
    if (m) t.push(`k=${m.z.toFixed(1)},${m.la.toFixed(4)},${m.lo.toFixed(4)}`);
    if (offenerOrt) t.push(`s=${offenerOrt.id}`);
    // Der eigene Standort gehört nicht in einen Link, den man weitergibt
    if (fahrt && fahrt.von.name !== "Mein Standort" && fahrt.nach.name !== "Mein Standort") t.push(`r=${o(fahrt.von)};${o(fahrt.nach)}`);
    history.replaceState(null, "", t.length ? "#" + t.join("&") : location.pathname);
  }, 300);
}
const klar = (t) => { try { return decodeURIComponent(t); } catch { return t; } }; // verstümmelte Links nicht übelnehmen
function ausAdresse() {
  const h = Object.fromEntries(location.hash.slice(1).split("&").filter(Boolean).map((x) => { const i = x.indexOf("="); return [x.slice(0, i), x.slice(i + 1)]; }));
  const k = (h.k || "").split(",").map(Number);
  const r = (h.r || "").split(";").map((x) => { const [la, lo, n] = x.split(","); return { la: +la, lo: +lo, name: klar(n || "") }; });
  return {
    blick: k.length === 3 && k.every(Number.isFinite) && Math.abs(k[1]) < 85 && Math.abs(k[2]) <= 180 ? { z: k[0], la: k[1], lo: k[2] } : null,
    stopp: h.s ? klar(h.s) : null,
    route: r.length === 2 && r.every((p) => p.name && Number.isFinite(p.la) && Number.isFinite(p.lo)) ? r : null,
  };
}
const dunkelSys = matchMedia("(prefers-color-scheme: dark)");
const themaWahl = () => { try { return localStorage.getItem("el-thema") || "auto"; } catch { return "auto"; } };
function setzeThema(w) {
  try { w === "auto" ? localStorage.removeItem("el-thema") : localStorage.setItem("el-thema", w); } catch { /* privater Modus */ }
  const d = w === "auto" ? dunkelSys.matches : w === "dunkel", alt = document.documentElement.dataset.thema;
  document.documentElement.dataset.thema = d ? "dunkel" : "hell";
  $("leiste").classList.toggle("hs-hell", !d);
  document.querySelector('meta[name="theme-color"]').content = d ? "#0b2f57" : "#0a56a5";
  segmente($("thema"), [["auto", "Automatisch"], ["hell", "Hell"], ["dunkel", "Dunkel"]], w, setzeThema);
  if (alt !== document.documentElement.dataset.thema) karte.thema(d);
}
// Platz, den Leisten und Blätter auf der Karte verdecken
function polster() {
  if (!handy()) return { top: 10, bottom: 10, left: offenerOrt && innerWidth > 1050 ? 390 : 10, right: 60 };
  const h = $("karte").clientHeight || 600;
  if (offenerOrt && matchMedia("(max-height: 500px) and (pointer: coarse)").matches) return { top: 50, bottom: 20, left: 10, right: 400 };
  return offenerOrt ? { top: 40, bottom: Math.min($("blatt").offsetHeight || h * 0.5, h * 0.66), left: 0, right: 0 } : { top: Math.min(116, h * 0.3), bottom: Math.min(110, h * 0.3), left: 0, right: 0 };
}

// ── Ereignisse ──────────────────────────────────────────────────────────────
function verdrahte() {
  document.querySelectorAll(".hs-tab").forEach((b) => b.addEventListener("click", () => { if (!$("filter").hidden) filterOffen(false); if (handy()) schliesse(false); wechsle(b.dataset.tab); }));
  $("filter-btn").onclick = () => filterOffen($("filter").hidden);
  $("filter-fertig").onclick = $("schleier").onclick = () => filterOffen(false);
  $("filter-weg").onclick = zuruecksetzen;
  $("m-skala").innerHTML = STUFEN.map((m) => `<button type="button" tabindex="-1" aria-hidden="true" data-m="${m}">${mText(m)}</button>`).join("");
  $("m-skala").onclick = (e) => { if (e.target.dataset.m) setze({ m: +e.target.dataset.m }); };
  $("m-regler").oninput = (e) => setze({ m: STUFEN[+e.target.value] });
  $("f-offen").onchange = (e) => setze({ offen: e.target.checked });
  $("f-drive").onchange = (e) => setze({ drive: e.target.checked });
  for (const id of ["f-essen", "f-lader"]) $(id).addEventListener("click", (e) => {
    const k = e.target.closest("[data-marke]")?.dataset.marke; if (!k) return;
    f.marken.has(k) ? f.marken.delete(k) : f.marken.add(k); setze({});
    if (k === "sonst" && f.marken.has(k)) holeSonst(); else liveUmgebung();
  });
  document.querySelector(".schnell").addEventListener("click", (e) => {
    const k = e.target.dataset.schnell; if (!k) return;
    setze(k === "kw" ? { kw: f.kw >= 150 ? 0 : 150 } : { [k]: !f[k] });
  });
  $("mehr").onclick = () => { const ab = gezeigt; gezeigt += 60; zeichneListe(); $("liste").children[ab]?.querySelector("button")?.focus(); };
  $("ort").onclick = zuMir;
  $("lage").onclick = () => fahrt && beendeRoute();
  $("panel").addEventListener("click", (e) => {
    const b = e.target.closest("[data-id], [data-tu], [data-weg], #pause [data-w]"); if (!b) return;
    if (b.dataset.id) oeffne(finde(b.dataset.id));
    else if (b.dataset.weg) { aendereGemerkt((alle) => alle.filter((g) => g.id !== b.dataset.weg)); zeichneGemerkt(); }
    else if (b.dataset.w != null) { pause = +b.dataset.w; rechne(); document.querySelector(`#pause [data-w="${pause}"]`)?.focus(); }
    else ({ zuruecksetzen, ende: beendeRoute, jetzt: () => { fahrt.start = new Date(); rechne(); }, karte: () => wechsle("karte") })[b.dataset.tu]?.();
  });
  $("blatt").addEventListener("click", (e) => {
    const b = e.target.closest("[data-id], [data-tu], [data-navi], [data-ziel]"); if (!b) return;
    if (b.dataset.navi) { naviApp = b.dataset.navi; merke.schreib("navi", naviApp); setTimeout(() => offenerOrt && zeichneBlatt(), 300); } // Lieblings-App steht künftig vorn
    else if (b.dataset.ziel) { naviZiel = b.dataset.ziel; anfahrtWeg(); zeichneBlatt(); document.querySelector(`#blatt [data-ziel="${naviZiel}"]`)?.focus({ preventScroll: true }); }
    else if (b.dataset.id) oeffne(finde(b.dataset.id));
    else ({ zu: schliesse, merken: () => merken(offenerOrt), teilen: () => teilen(offenerOrt), anfahrt: zeigeAnfahrt, alle: () => { alleSaeulen = true; zeichneBlatt(); frageLive(blattLader()); document.querySelectorAll("#blatt .saeule")[6]?.focus({ preventScroll: true }); } })[b.dataset.tu]();
  });
  wischen();
  document.addEventListener("keydown", (e) => { if (e.key !== "Escape" || $("info").open) return; if (!$("filter").hidden) filterOffen(false); else schliesse(); });

  suchfeld("haupt", (o) => { if (!o) { if (ziel) setzeZiel(null); return; } if (handy()) wechsle(tab === "liste" ? "liste" : "karte"); setzeZiel(o); });
  for (const k of ["von", "nach"]) suchfeld(k, (o) => { gewaehlt[k] = o; if (o) $("route-fehler").hidden = true; zeigeLeeren(); });
  $("tausch").onclick = () => { [gewaehlt.von, gewaehlt.nach] = [gewaehlt.nach, gewaehlt.von]; [$("von").value, $("nach").value] = [$("nach").value, $("von").value]; };
  $("route-leer").onclick = leereRoute;
  $("route-form").onsubmit = (e) => { e.preventDefault(); plane(); };
  const wege = () => segmente($("korridor"), [[1000, "1 km"], [2000, "2 km"], [5000, "5 km"], [10000, "10 km"]], korridor, (v) => { korridor = +v; merke.schreib("korridor", korridor); wege(); if (fahrt) rechne(); });
  wege();
  $("abfahrt").onchange = () => { $("abfahrt-jetzt").hidden = !$("abfahrt").value; zeigeLeeren(); if (fahrt) { fahrt.start = abfahrt(); rechne(); } };
  $("abfahrt-jetzt").onclick = () => { $("abfahrt").value = ""; $("abfahrt").onchange(); };

  $("info-btn").onclick = () => $("info").showModal();
  $("info-zu").onclick = () => $("info").close();
  $("info").onclick = (e) => { if (e.target === $("info")) $("info").close(); };
  dunkelSys.addEventListener("change", () => themaWahl() === "auto" && setzeThema("auto"));
  addEventListener("heim:modus", () => { wechsle(handy() ? "karte" : tab); karte.groesse(); });
  // Öffnungsstatus aktuell halten
  setInterval(auffrischen, 60000);
  document.addEventListener("visibilitychange", auffrischen);
  addEventListener("online", () => { if (geladen && f.marken.has("sonst") && !orte.sonstDa && !sonstLaeuft) holeSonst(); erneuereLive(); });
  addEventListener("storage", (e) => { if (e.key !== "el-gemerkt" || !geladen) return; gemerkt = liesGemerkt(); zeichneGemerkt(false); if (offenerOrt) mitFokus(zeichneBlatt); });
}
/** Neu zeichnen, ohne dass der Tastaturfokus verloren geht */
function mitFokus(tun) {
  const el = document.activeElement?.closest("#liste, #gemerkt, #route-ergebnis, #blatt"), alle = () => [...el.querySelectorAll("a, button, [tabindex]")];
  const i = el ? alle().indexOf(document.activeElement) : -1, id = document.activeElement?.dataset.id;
  tun();
  if (i >= 0) ((id && el.querySelector(`[data-id="${CSS.escape(id)}"]`)) || alle()[i])?.focus({ preventScroll: true });
}
/** Alles, was von der Uhrzeit abhängt, und die Belegung */
function auffrischen() {
  if (document.hidden || !geladen) return;
  mitFokus(() => {
    if (f.offen) rechne(); else { zeichneListe(); if (fahrt) zeichneRoute(); if (offenerOrt) zeichneBlatt(); }
    if (tab === "gemerkt") zeichneGemerkt(false);
  });
  erneuereLive();
}
function wischen() {
  const el = $("blatt"); let y0 = null, dy = 0;
  el.addEventListener("touchstart", (e) => { y0 = handy() && (e.target.closest(".schild") || el.scrollTop <= 0) ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  el.addEventListener("touchmove", (e) => { if (y0 == null) return; dy = e.touches[0].clientY - y0; if (dy > 0 && el.scrollTop <= 0) el.style.transform = `translateY(${dy}px)`; else el.style.transform = ""; }, { passive: true });
  const ende = () => { if (y0 != null) { el.style.transform = ""; if (dy > 90 && el.scrollTop <= 0) schliesse(false); } y0 = null; };
  el.addEventListener("touchend", ende); el.addEventListener("touchcancel", ende);
}

/** Route und Stopp aus einem Link öffnen */
async function folge(an) {
  if (an.route) { [gewaehlt.von, gewaehlt.nach] = an.route; $("von").value = an.route[0].name; $("nach").value = an.route[1].name; await plane(!an.blick); }
  const p = an.stopp && finde(an.stopp);
  if (p) oeffne(p, !an.blick);
  else if (an.stopp) melde("Dieser Stopp ist nicht mehr in den Daten");
}

// ── Start ───────────────────────────────────────────────────────────────────
async function los() {
  const an = ausAdresse();
  setzeThema(themaWahl()); verdrahte(); wechsle(handy() ? "karte" : "liste"); zeichneFilter();
  const kartenStart = karte.start({
    dunkel: document.documentElement.dataset.thema === "dunkel", blick: an.blick, polster,
    ortGewaehlt: (id) => oeffne(finde(id), false),
    leer: () => (handy() ? schliesse(false) : schliesse()),
    bewegt: () => { gezeigt = 40; if (tab === "liste") zeichneListe(); adresse(); liveUmgebung(); },
  }).catch((e) => { kartenFehler = true; console.error(e); $("karte").innerHTML = `<p class="kein-webgl"><b>Die Karte kann hier nicht gezeichnet werden.</b>Dein Browser stellt kein WebGL bereit. Liste, Suche und Route funktionieren trotzdem.</p>`; });
  try { await lade(); } catch (e) {
    console.error(e);
    $("liste").innerHTML = `<li class="leer"><b>Die Standorte konnten nicht geladen werden.</b><button class="knopf" onclick="location.reload()">Noch einmal versuchen</button></li>`;
    melde("Die Standorte konnten nicht geladen werden"); return;
  }
  geladen = true;
  const tag = (d) => new Date(d).toLocaleDateString("de-DE");
  $("stand").textContent = `Stand: OpenStreetMap ${tag(orte.stand.osm)}, Ladesäulenregister ${tag(orte.stand.register)}.`;
  rechne(); // erst zeigen, was da ist; Karte und die große Datei der übrigen Anbieter kommen nach
  await kartenStart;
  rechne();
  if (offenerOrt) karte.waehle(offenerOrt); // schon vor der Karte geöffnet
  const nachladen = f.marken.has("sonst") || an.stopp?.startsWith("sonst:") ? holeSonst() : null;
  if (an.stopp?.startsWith("sonst:")) await nachladen;
  zeichneGemerkt(); liveUmgebung();
  await folge(an);
  // Link in der schon offenen Seite (eingefügt oder angetippt); die eigene Adresspflege löst das nicht aus
  addEventListener("hashchange", async () => {
    const neu = ausAdresse();
    if (neu.blick) try { karte.fahre(neu.blick, neu.blick.z); } catch { /* ohne Karte */ }
    if (neu.stopp?.startsWith("sonst:")) await holeSonst();
    await folge(neu);
  });
  // Wer den Standort schon freigegeben hat, startet gleich in seiner Umgebung
  if (!an.blick && !an.stopp && !an.route) navigator.permissions?.query({ name: "geolocation" }).then((r) => r.state === "granted" && zuMir()).catch(() => {});
}
los();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  const neu = !navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js");
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!neu) melde("Neue Fassung geladen, beim nächsten Öffnen aktiv"); });
}
