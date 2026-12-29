// node --test test/
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
test("Heiligabend und Silvester: Hinweis, Zeiten bleiben", () => {
  const s = status("Mo-Su,PH 10:00-23:00", new Date(2026, 11, 31, 18));
  assert.equal(s.offen, true); assert.match(s.hinweis, /^Silvester/);
  assert.match(status("24/7", new Date(2026, 11, 24, 12)).hinweis, /^Heiligabend/);
  assert.equal(status("24/7", new Date(2026, 11, 30, 12)).hinweis, "");
});
test("Zusätze ohne Einfluss auf die normalen Zeiten", () => {
  for (const h of ["Mo-Su 09:00-23:00; PH open", "Mo-Su 09:00-23:00; PH unknown", "Mo-Su 09:00-23:00; PH 13:00+", "Mo-Su 09:00-23:00, PH", 'Mo-Su 09:00-23:00; "Lobby bis 22 Uhr"', "Mo-Su 09:00-23:00, PH -1 day 07:00-05:00"]) {
    assert.equal(offen(h, am(1, 12)), true, h); assert.equal(offen(h, am(1, 23, 30)), false, h);
  }
  assert.equal(lies("Mo-Su 09:00-23:00; PH 10:00-20:00").ph.length, 1);
  assert.equal(lies('Mo-Su,PH 10:00-24:00, 00:00-01:00 open "nur McDrive"'), null);
});
test("Bereich bis Feiertag hängt nicht, sondern gilt als unbekannt", () => {
  // eigener Prozess: Mit dem Fehler kehrt der Aufruf nie zurück
  const modul = new URL("../web/js/zeiten.js", import.meta.url).href;
  for (const t of ["Mo-PH 10:00-22:00", "PH-Mo 10:00-22:00"]) {
    const r = spawnSync(process.execPath, ["--max-old-space-size=200", "--input-type=module", "-e", `import { lies } from "${modul}"; process.stdout.write(String(lies("${t}")))`], { timeout: 10000 });
    assert.equal(String(r.stdout), "null", t);
  }
});
