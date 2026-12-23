// node --test test/
import test from "node:test";
import assert from "node:assert/strict";
import { lies, status, statusText, woche, feiertag } from "../web/js/zeiten.js";

const am = (tag, std, min = 0) => new Date(2027, 0, 10 + tag, std, min); // 1 = Montag, 11.1.2027
const offen = (h, t) => status(h, t).offen;

test("einfache Zeiten", () => {
  assert.equal(offen("Mo-Su 10:00-22:00", am(1, 9, 59)), false);
  assert.equal(offen("Mo-Su 10:00-22:00", am(1, 10)), true);
  assert.equal(offen("Mo-Su 10:00-22:00", am(1, 22)), false);
});
test("nach Mitternacht gilt noch die Nacht des Vortags", () => {
  const h = "Mo-Th 07:00-01:00; Fr-Sa 07:00-05:00; Su 09:00-01:00";
  assert.equal(offen(h, am(5, 0, 30)), true);   // Do → Fr
  assert.equal(offen(h, am(6, 4, 30)), true);   // Fr → Sa
  assert.equal(offen(h, am(5, 4, 30)), false);
  assert.equal(offen(h, am(8, 0, 30)), true);   // So → Mo
});
test("Kommas, Leerzeichen, spätere Regel ersetzt frühere", () => {
  assert.equal(offen("Mo-Su 08:00-20:00; We off", am(3, 12)), false);
  assert.equal(offen("Mo-Th 08:00-20:00, Fr, Sa 08:00-23:00", am(5, 22)), true);
});
test("Rund um die Uhr und Unbekanntes", () => {
  assert.equal(statusText("24/7", am(1, 3)).text, "Rund um die Uhr offen");
  assert.equal(lies("Mo-Fr 00:00-18:00+"), null);
  assert.equal(statusText("", am(1, 3)).art, "unbekannt");
});
test("Feiertage", () => {
  assert.equal(feiertag(new Date(2027, 2, 29)), "Ostermontag");
  assert.equal(feiertag(new Date(2027, 4, 6)), "Christi Himmelfahrt");
  assert.equal(offen("Mo-Su 10:00-22:00; PH off", new Date(2026, 11, 25, 12)), false);
  assert.match(statusText("Mo-Su 10:00-22:00", new Date(2026, 11, 25, 12)).hinweis, /Weihnachtstag/);
});
test("Wochenübersicht fasst Nächte zusammen", () => {
  assert.deepEqual(woche("Mo-Su 00:00-02:00,07:00-24:00", am(1, 12)).map((z) => [z.tage, z.zeiten]), [["Mo–So", "07:00–02:00"]]);
});
