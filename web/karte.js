// Karte: Ladesäulen (EnBW, Lidl > 23 kW bzw. ohne Angabe, Aral pulse, Tesla, Ionity, E.ON) + Restaurants (McDonald's, KFC, Burger King) in Deutschland
// Daten: OpenStreetMap, via abruf.py → daten/<art>.json
// Kombi-Entfernung: Restaurant und Ladesäule max. so weit auseinander (per Regler wählbar, gemerkt)
const STUFEN = [50, 100, 200, 300, 500, 1000];
let KOMBI_M = STUFEN.includes(+localStorage.getItem("karte-kombi-m")) ? +localStorage.getItem("karte-kombi-m") : 300;
const mText = (m) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);

const EBENEN = {
  enbw:      { typ: "lader", name: "EnBW",       symbol: "⚡", klasse: "enbw" },
  lidl:      { typ: "lader", name: "Lidl",       symbol: "⚡", klasse: "lidl", ohneKwMarkieren: true }, // > 23 kW + ohne Angabe
  aral:      { typ: "lader", name: "Aral pulse", symbol: "⚡", klasse: "aral" },
  tesla:     { typ: "lader", name: "Tesla",      symbol: "T",  klasse: "tesla" },
  ionity:    { typ: "lader", name: "Ionity",     symbol: "I",  klasse: "ionity" },
  eon:       { typ: "lader", name: "E.ON",       symbol: "E",  klasse: "eon" },
  mcdonalds: { typ: "essen", name: "McDonald's", symbol: "M",  klasse: "mcd",  emoji: "🍔" },
  kfc:       { typ: "essen", name: "KFC",        symbol: "🍗", klasse: "kfc",  emoji: "🍗" },
  burgerking: { typ: "essen", name: "Burger King", symbol: "BK", klasse: "bk", emoji: "🍔" },
};

const karte = L.map("karte", { zoomControl: true }).fitBounds([[47.3, 5.9], [55.0, 15.0]]);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19, className: "dunkel",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende',
}).addTo(karte);

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const route = (p) => `<a href="https://www.google.com/maps/dir/?api=1&destination=${p.la},${p.lo}" target="_blank" rel="noopener">Route ↗</a>`;
const zahl = (n) => n.toLocaleString("de-DE");

function gruppe(klasse) {
  return L.markerClusterGroup({
    chunkedLoading: true, showCoverageOnHover: false, maxClusterRadius: 50, disableClusteringAtZoom: 15,
    iconCreateFunction: (c) => {
      const n = c.getChildCount(), d = n < 10 ? 32 : n < 100 ? 38 : n < 1000 ? 44 : 50;
      return L.divIcon({ html: n, className: `cl cl-${klasse}`, iconSize: [d, d] });
    },
  });
}

const daten = {}, an = {};
for (const [art, e] of Object.entries(EBENEN)) {
  daten[art] = [];
  an[art] = true;
  e.gruppe = gruppe(e.klasse);
  e.icon = L.divIcon({ className: `m m-${e.klasse}`, html: e.symbol, iconSize: [24, 24] });
  if (e.typ === "lader") e.iconHpc = L.divIcon({ className: `m m-${e.klasse} schnell`, html: e.symbol, iconSize: [26, 26] });
  if (e.ohneKwMarkieren) e.iconUnbekannt = L.divIcon({ className: `m m-${e.klasse} unbekannt`, html: "?", iconSize: [24, 24] });
}
let kombiAn = false;
const radien = L.layerGroup().addTo(karte), malen = L.canvas({ padding: 0.3 });
function zeichneRadien() {
  radien.clearLayers();
  const info = document.getElementById("radius-info");
  info.hidden = !kombiAn; info.textContent = `⚡+🍴 Kombi-Radius ${mText(KOMBI_M)}`;
  if (!kombiAn || karte.getZoom() < 13) return;
  const b = karte.getBounds().pad(0.3);
  for (const [art, e] of Object.entries(EBENEN)) {
    if (e.typ !== "lader" || !an[art]) continue;
    for (const p of daten[art]) if (p.treffer && b.contains([p.la, p.lo]))
      radien.addLayer(L.circle([p.la, p.lo], { radius: KOMBI_M, renderer: malen, interactive: false,
        color: "#ffbc0d", weight: 1.5, dashArray: "5 5", fillColor: "#ffbc0d", fillOpacity: 0.06 }));
  }
}
karte.on("moveend", zeichneRadien);

function popupLader(p, e) {
  const info = [p.kw ? `bis ${p.kw} kW${p.kw >= 150 ? " · Schnelllader" : ""}` : e.ohneKwMarkieren ? "❔ Leistung unbekannt (keine Angabe in OSM)" : "",
    p.anz ? `${p.anz} Säulen` : "", p.n ? `${p.n} Ladepunkte` : ""].filter(Boolean).join(" · ");
  return `<b>⚡ ${esc(p.t)}</b><br><span class="klein">${e.name}</span><br>${esc(p.a) || "<span class='klein'>keine Adresse</span>"}` +
    (info ? `<br><span class="klein">${info}</span>` : "") + `<br>${route(p)}`;
}
function popupEssen(p, e) {
  const nah = p.nah ? `<br>⚡ ${p.nah.name} in ${p.nah.m} m${p.nah.kw ? ` (${p.nah.kw} kW)` : " (Leistung unbekannt)"}` : "";
  return `<b>${e.emoji} ${esc(p.t)}</b><br>${esc(p.a) || "<span class='klein'>keine Adresse</span>"}` +
    (p.dr ? `<br><span class="klein">🚗 Drive-in</span>` : "") +
    (p.h ? `<br><span class="klein">🕒 ${esc(p.h)}</span>` : "") + nah + `<br>${route(p)}`;
}

// Entfernung in Metern (für kurze Strecken reicht die Näherung)
function meter(a, b) {
  const x = (b.lo - a.lo) * Math.cos(((a.la + b.la) / 2) * Math.PI / 180), y = b.la - a.la;
  return Math.sqrt(x * x + y * y) * 111320;
}

// Kombi-Paare: zu jedem Restaurant die nächste Ladesäule der eingeschalteten Anbieter,
// und umgekehrt jede Ladesäule markieren, die bei einem eingeschalteten Restaurant liegt (Raster 0,01° ≈ 1 km)
function naechsteLader() {
  const raster = new Map(), k = (la, lo) => `${la},${lo}`;
  for (const [art, e] of Object.entries(EBENEN)) {
    if (e.typ !== "lader") continue;
    for (const p of daten[art]) p.treffer = false;
    if (!an[art]) continue;
    for (const p of daten[art]) {
      const s = k(Math.floor(p.la * 100), Math.floor(p.lo * 100));
      (raster.get(s) || raster.set(s, []).get(s)).push({ p, name: e.name });
    }
  }
  for (const [art, e] of Object.entries(EBENEN)) {
    if (e.typ !== "essen") continue;
    for (const r of daten[art]) {
      let best = null; const la = Math.floor(r.la * 100), lo = Math.floor(r.lo * 100);
      const w = Math.ceil(KOMBI_M / 640);
      for (let i = -w; i <= w; i++) for (let j = -w; j <= w; j++)
        for (const l of raster.get(k(la + i, lo + j)) || []) {
          const m = meter(r, l.p);
          if (m > KOMBI_M) continue;
          if (an[art]) l.p.treffer = true; // Säule gehört zu einem sichtbaren Restaurant
          if (!best || m < best.m) best = { m: Math.round(m), name: l.name, kw: l.p.kw };
        }
      r.nah = best;
    }
  }
}

function marker(p, e) {
  const icon = e.typ !== "lader" ? e.icon : p.kw >= 150 ? e.iconHpc : (!p.kw && e.iconUnbekannt) || e.icon;
  return L.marker([p.la, p.lo], { icon }).bindPopup(() => (e.typ === "lader" ? popupLader : popupEssen)(p, e));
}

// Ebenen neu befüllen: im Kombi-Modus nur Restaurants mit Ladesäule in der Nähe
// und nur Ladesäulen, die bei einem eingeschalteten Restaurant liegen
function fuelle() {
  naechsteLader();
  let kombi = 0;
  for (const [art, e] of Object.entries(EBENEN)) {
    const passt = e.typ === "essen" ? (p) => p.nah : (p) => p.treffer;
    if (e.typ === "essen" && an[art]) kombi += daten[art].filter(passt).length;
    // neue Gruppe statt clearLayers(): markercluster leert ausgeblendete Gruppen nicht zuverlässig
    karte.removeLayer(e.gruppe);
    e.gruppe = gruppe(e.klasse);
    e.gruppe.addLayers(daten[art].filter((p) => !kombiAn || passt(p)).map((p) => marker(p, e)));
  }
  document.getElementById("z-kombi").textContent = zahl(kombi);
  zeichneRadien();
}

function sichtbar() {
  for (const [art, e] of Object.entries(EBENEN)) an[art] ? karte.addLayer(e.gruppe) : karte.removeLayer(e.gruppe);
}

document.querySelectorAll(".chip[data-art]").forEach((b) => b.addEventListener("click", () => {
  const art = b.dataset.art;
  an[art] = !an[art];
  b.classList.toggle("an", an[art]); b.setAttribute("aria-pressed", an[art]);
  fuelle(); // Kombi-Zahl und -Auswahl hängen von den eingeschalteten Ebenen ab
  sichtbar();
}));
// Entfernungs-Regler am rechten Kartenrand (nur sichtbar, wenn Kombi an ist)
const Regler = L.Control.extend({
  options: { position: "topright" },
  onAdd() {
    const box = L.DomUtil.create("div", "entfernung");
    box.innerHTML = `<div class="ent-wert" id="ent-wert">${mText(KOMBI_M)}</div>
      <div class="ent-skala"><input type="range" id="ent-regler" min="0" max="${STUFEN.length - 1}" step="1"
        value="${STUFEN.indexOf(KOMBI_M)}" aria-label="Entfernung Restaurant – Ladesäule" aria-valuetext="${mText(KOMBI_M)}">
        <div class="ent-marken">${STUFEN.slice().reverse().map((m) => `<button type="button" data-m="${m}">${mText(m)}</button>`).join("")}</div></div>`;
    L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box);
    return box;
  },
});
const regler = new Regler();
function setzeEntfernung(m) {
  KOMBI_M = m; localStorage.setItem("karte-kombi-m", m);
  const r = document.getElementById("ent-regler");
  r.value = STUFEN.indexOf(m); r.setAttribute("aria-valuetext", mText(m));
  document.getElementById("ent-wert").textContent = mText(m);
  document.querySelectorAll(".ent-marken button").forEach((b) => b.classList.toggle("an", +b.dataset.m === m));
  document.getElementById("kombi").title = `Kombi: nur Restaurants mit Ladesäule in max. ${mText(m)} – und nur diese Ladesäulen`;
  fuelle(); sichtbar();
}
document.getElementById("kombi").addEventListener("click", (ev) => {
  kombiAn = !kombiAn;
  ev.currentTarget.classList.toggle("an", kombiAn); ev.currentTarget.setAttribute("aria-pressed", kombiAn);
  if (kombiAn) {
    regler.addTo(karte);
    document.getElementById("ent-regler").addEventListener("input", (e) => setzeEntfernung(STUFEN[+e.target.value]));
    document.querySelectorAll(".ent-marken button").forEach((b) => b.addEventListener("click", () => setzeEntfernung(+b.dataset.m)));
    setzeEntfernung(KOMBI_M);
  } else {
    regler.remove();
    fuelle(); sichtbar();
  }
});

let ich, kreis;
// Standort: Browser-GPS geht nur über https → sonst Position aus Home Assistant (Companion-App)
function zeigeIch(la, lo, gen, text) {
  const ll = [la, lo];
  ich ? ich.setLatLng(ll) : (ich = L.marker(ll, { icon: L.divIcon({ className: "ich", iconSize: [18, 18] }), zIndexOffset: 1000 }).addTo(karte));
  if (gen) { kreis ? kreis.setLatLng(ll).setRadius(gen) : (kreis = L.circle(ll, { radius: gen, color: "#338ced", weight: 1, fillOpacity: .12, interactive: false }).addTo(karte)); }
  ich.bindPopup(text);
  karte.setView(ll, Math.max(karte.getZoom(), 13));
}
const ortBtn = document.getElementById("ort");
ortBtn.addEventListener("click", () => {
  if (!window.isSecureContext || !navigator.geolocation) return alert("Standort braucht https und einen Browser mit GPS-Freigabe.");
  karte.locate({ setView: true, maxZoom: 13, enableHighAccuracy: true });
});
karte.on("locationfound", (e) => zeigeIch(e.latlng.lat, e.latlng.lng, e.accuracy, "<b>📍 Mein Standort</b>"));
karte.on("locationerror", (e) => alert("Standort nicht verfügbar: " + e.message + "\nBitte Standortfreigabe für diese Seite erlauben."));

(async () => {
  const laden = (n) => fetch(`daten/${n}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const arten = Object.keys(EBENEN);
  const [meta, ...listen] = await Promise.all([laden("meta"), ...arten.map(laden)]);
  arten.forEach((art, i) => {
    const el = document.getElementById("z-" + art);
    if (!listen[i]) { el.textContent = "–"; return; }
    daten[art] = listen[i];
    const ohne = EBENEN[art].ohneKwMarkieren ? listen[i].filter((p) => !p.kw).length : 0;
    el.textContent = ohne ? `${zahl(listen[i].length - ohne)} + ${zahl(ohne)} ?` : zahl(listen[i].length);
  });
  document.getElementById("stand").textContent = meta
    ? "Stand OSM: " + new Date(meta.stand).toLocaleDateString("de-DE")
    : "⚠ Noch keine Daten";
  fuelle(); sichtbar();
})();
