// Offline-Betrieb: Die Seite samt Standorten liegt vollständig im Gerät, Kartenbilder nur für bereits besuchte Gegenden.
// VERSION setzt der Workflow bei jeder Veröffentlichung neu; so passen Programm und Daten immer zusammen.
const VERSION = "lokal";
const SEITE = `seite-${VERSION}`, KARTE = "karte-1", HOECHSTENS = 600;
const DATEIEN = ["./", "heim.css", "heim.js", "karte.css", "lib/maplibre-gl.css", "lib/maplibre-gl.js",
  "js/app.js", "js/daten.js", "js/zeiten.js", "js/dienste.js", "js/karte.js", "js/belegung.js", "daten/karte.json",
  "schrift/barlow-semi-condensed-latin-500-normal.woff2", "schrift/barlow-semi-condensed-latin-600-normal.woff2", "schrift/barlow-semi-condensed-latin-700-normal.woff2",
  "manifest.webmanifest", "symbol/icon.svg", "symbol/icon-192.png"];
const SONST = "daten/sonst.json";

self.addEventListener("install", (e) => e.waitUntil((async () => {
  const c = await caches.open(SEITE);
  await c.addAll(DATEIEN.map((d) => new Request(d, { cache: "reload" })));
  // die große Datei der übrigen Anbieter nur, wer sie schon benutzt; klappt es nicht, kommt sie beim nächsten Bedarf
  if (await caches.match(SONST)) await c.add(new Request(SONST, { cache: "reload" })).catch(() => {});
  await self.skipWaiting();
})()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  // nur eigene, abgelöste Fassungen entfernen (dagoon84.github.io kann weitere Seiten beherbergen)
  for (const k of await caches.keys()) if (k.startsWith("seite-") && k !== SEITE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener("fetch", (e) => {
  const { request: r } = e, u = new URL(r.url);
  if (r.method !== "GET") return;
  if (u.origin === location.origin) e.respondWith(seite(r));
  else if (u.hostname === "tiles.openfreemap.org") e.respondWith(/\.(pbf|png|json|webp)$/.test(u.pathname) ? ausSpeicher(e, r) : netzZuerst(e, r));
});

async function seite(r) {
  const c = await caches.open(SEITE);
  const da = await c.match(r.mode === "navigate" ? "./" : r, { ignoreSearch: true });
  if (da) return da;
  const a = await fetch(r);
  if (a.ok && r.url.endsWith(SONST)) await c.put(r, a.clone()).catch(() => {});
  return a;
}
// Kacheln, Schriften und Symbole ändern sich unter ihrer Adresse nicht
async function ausSpeicher(e, r) {
  const c = await caches.open(KARTE), da = await c.match(r);
  if (da) return da;
  const a = await fetch(r);
  if (a.ok) e.waitUntil(ablegen(c, r, a.clone()));
  return a;
}
// Kartenstil und Kachelverzeichnis: frisch, wenn es geht; hängt das Netz, nach 3 s der gespeicherte Stand
async function netzZuerst(e, r) {
  const c = await caches.open(KARTE), alt = await c.match(r);
  try {
    const a = await fetch(r, alt && { signal: AbortSignal.timeout(3000) });
    if (a.ok) e.waitUntil(ablegen(c, r, a.clone()));
    return a;
  } catch (f) { if (alt) return alt; throw f; }
}
async function ablegen(c, r, a) {
  try {
    await c.put(r, a);
    if (Math.random() < 0.05) { const k = await c.keys(); for (const alt of k.filter((x) => /\.pbf$/.test(new URL(x.url).pathname)).slice(0, Math.max(0, k.length - HOECHSTENS))) await c.delete(alt); }
  } catch { /* Speicher voll: dann eben ohne */ }
}
