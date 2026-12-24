import test from "node:test";
import assert from "node:assert/strict";
import { ordneZu, belegungText } from "../web/js/belegung.js";

const jetzt = Date.parse("2027-01-11T12:00:00Z"), vor = (h) => new Date(jetzt - h * 3600e3).toISOString();
const saeule = (art, la, lo, von) => ({ id: `${art}:${la}`, art, la, lo, von });
const ort = (name, la, lo, ...punkte) => ({ operator: { name }, coordinates: { latitude: la, longitude: lo }, evses: punkte.map(([id, status, h = 1, kw = 300]) => ({ evse_id: id, status, last_updated: vor(h), connectors: [{ max_electric_power: kw * 1000 }] })) });
const text = (s, n) => { const t = belegungText([s], n); return t && [t.text, t.rest].filter(Boolean).join(", "); };

test("zählt frei, belegt, gestört; unbekannte Zustände bleiben außen vor", () => {
  const l = saeule("enbw", 51, 10);
  const s = ordneZu([ort("EnBW mobility+", 51.0005, 10, ["A1", "AVAILABLE"], ["A2", "CHARGING"], ["A3", "OUTOFORDER"], ["A4", "UNKNOWN"])], [l], jetzt).get(l);
  assert.deepEqual([s.frei, s.belegt, s.defekt, s.gesamt, s.alt], [1, 1, 1, 3, false]);
  assert.equal(text(s, 4), "1 von 3 frei, 1 gestört, 1 ohne Meldung");
});
test("derselbe Ladepunkt aus zwei Quellen zählt einmal, die neuere Meldung gilt", () => {
  const l = saeule("aral", 51, 10), a = ort("Aral pulse", 51, 10, ["DE*ARP*1", "AVAILABLE", 5]), b = ort("Aral pulse", 51, 10, ["DEARP1", "CHARGING", 1]);
  for (const liste of [[a, b], [b, a]]) assert.equal(text(ordneZu(liste, [l], jetzt).get(l)), "belegt");
});
test("nur dieselbe Marke, nur in der Nähe, die nächste Säule", () => {
  const l = saeule("enbw", 51, 10), t = saeule("tesla", 51, 10), fern = saeule("enbw", 51.01, 10);
  const s = ordneZu([ort("Tesla", 51, 10, ["T1", "AVAILABLE"]), ort("EnBW", 51, 10, ["E1", "CHARGING"])], [l, t, fern], jetzt);
  assert.equal(text(s.get(t)), "frei"); assert.equal(text(s.get(l)), "belegt"); assert.equal(s.has(fern), false);
});
test("eingefrorene Meldungen gelten nicht als live", () => {
  const l = saeule("eon", 51, 10), s = ordneZu([ort("E.ON Drive", 51, 10, ["1", "AVAILABLE", 200])], [l], jetzt).get(l);
  assert.equal(s.alt, true); assert.equal(belegungText([s]), null); assert.equal(belegungText([null, undefined]), null);
});
test("sonstige Anbieter: gleicher Name vor kürzester Entfernung", () => {
  const a = saeule("sonst", 51, 10, "Stadtwerke Kassel"), b = saeule("sonst", 51.0006, 10, "Allego");
  const s = ordneZu([ort("Allego GmbH", 51.0001, 10, ["1", "AVAILABLE"])], [a, b], jetzt);
  assert.equal(s.has(a), false); assert.equal(text(s.get(b)), "frei");
  assert.equal(ordneZu([ort("Stadtwerke Fulda", 51.0008, 10, ["1", "AVAILABLE"])], [a], jetzt).size, 0);
});
test("Texte", () => {
  const s = (frei, belegt, defekt, schnell = 0, schnellFrei = 0) => ({ frei, belegt, defekt, gesamt: frei + belegt + defekt, schnell, schnellFrei });
  assert.equal(text(s(5, 3, 0, 8, 5)), "5 von 8 frei");
  assert.equal(text(s(5, 3, 0, 4, 1)), "5 von 8 frei, 1 davon ab 150 kW");
  assert.equal(text(s(0, 8, 0)), "alle 8 belegt");
  assert.equal(text(s(0, 6, 2)), "nichts frei, 6 belegt, 2 gestört");
  assert.equal(text(s(0, 0, 2)), "außer Betrieb");
});
