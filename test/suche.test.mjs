import test from "node:test";
import assert from "node:assert/strict";
import { sucheEigene } from "../web/js/daten.js";

const p = (o, la, lo) => ({ o, la, lo });
const liste = [p("34117 Kassel", 51.31, 9.49), p("34119 Kassel", 51.32, 9.47), p("34121 Kassel", 51.3, 9.48), p("56288 Kastellaun", 50.07, 7.44),
  p("60311 Frankfurt am Main", 50.11, 8.68), p("15230 Frankfurt (Oder)", 52.34, 14.55), p("97070 Würzburg", 49.79, 9.93), p("ohne Ort", 1, 1)];
const namen = (t) => sucheEigene(t, liste).map((o) => o.name);

test("genauer Ort zuerst, Lage in der Mitte", () => {
  assert.deepEqual(namen("kas"), ["Kassel", "Kastellaun"]);
  assert.equal(sucheEigene("Kassel", liste)[0].la, 51.31);
});
test("Umlaute, zweites Wort, Postleitzahl", () => {
  assert.deepEqual(namen("wurzb"), ["Würzburg"]);
  assert.deepEqual(namen("oder"), ["Frankfurt (Oder)"]);
  assert.deepEqual(namen("60311"), ["Frankfurt am Main"]);
  assert.deepEqual(namen("34119 Kassel"), ["Kassel"]);
});
test("nichts Passendes", () => assert.deepEqual([namen("Atlantis"), namen("x"), namen("99999")], [[], [], []]));
