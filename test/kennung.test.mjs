import test from "node:test";
import assert from "node:assert/strict";
import { orte, lade, ladeSonst, finde } from "../web/js/daten.js";

const dateien = {
  "daten/karte.json": { stand: {}, sonst: 3, lader: { enbw: [[51, 10, 300, 8, 8, "", "34117 Kassel", "", 0]] }, essen: {} },
  "daten/sonst.json": { anbieter: ["Alpha Strom", "Beta Netz"], orte: ["34117 Kassel"], l: [[51.3, 9.5, 22, 2, 0, "", 0, 0], [51.3, 9.5, 150, 4, 4, "", 0, 1], [51.4, 9.5, 50, 1, 0, "", 0, 1]] },
};
globalThis.fetch = async (u) => ({ ok: true, json: async () => dateien[u] });
await lade(); await ladeSonst();
const [alpha, beta, einzeln] = orte.lader.filter((l) => l.art === "sonst");

test("zwei Anbieter am selben Punkt bleiben getrennt", () => {
  assert.notEqual(alpha.id, beta.id);
  assert.equal(finde(alpha.id), alpha); assert.equal(finde(beta.id), beta);
  assert.doesNotMatch(alpha.id, /[\s&;]/); // steht in Links und in data-live
});
test("alte Kennung ohne Anbieter: Merkliste über den Namen, Link über die Lage", () => {
  assert.equal(finde("sonst:51.30000,9.50000", "Alpha Strom"), alpha);
  assert.equal(finde("sonst:51.30000,9.50000", "Beta Netz"), beta);
  assert.equal(finde("sonst:51.40010,9.50000"), einzeln);
  assert.equal(finde("enbw:51.00010,10.00000", "EnBW").art, "enbw");
});
test("verschwundene Säule wird nicht durch einen anderen Anbieter ersetzt", () => {
  assert.equal(finde("sonst:51.40000,9.50000", "Alpha Strom"), null);
  assert.equal(finde("sonst:51.40000,9.50000,alpha-strom"), null);
});
