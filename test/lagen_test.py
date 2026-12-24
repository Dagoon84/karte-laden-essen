# python3 test/lagen_test.py – Berichtigung falscher Koordinaten aus dem Register (ohne Netz)
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import abruf


def zeile(b, la, lo, s="Hauptstr. 1", plz="71032", ort="Böblingen", kreis="Böblingen"):
    return {"b": b, "la": la, "lo": lo, "s": s, "plz": plz, "ort": ort, "o": f"{plz} {ort}", "kreis": kreis}


class Lagen(unittest.TestCase):
    def setUp(self):
        self.gut = [zeile("A", 48.68, 9.01), zeile("B", 48.69, 9.02)]
        self.see = zeile("C", 54.32, 7.36, "Seestr. 5")
        for ziel in ("time.sleep", "melde"):
            p = mock.patch(f"abruf.{ziel}")
            p.start()
            self.addCleanup(p.stop)

    def lauf(self, **antwort):
        with mock.patch("abruf.suche_adresse", **antwort) as suche:
            zeilen, bekannt = abruf.berichtige([*self.gut, self.see], {})
        return zeilen, bekannt, suche

    def test_nur_der_ausreisser_faellt_auf(self):
        self.assertEqual([p for p, _ in abruf.fragwuerdig([*self.gut, self.see])], [self.see])

    def test_verschoben(self):
        zeilen, bekannt, suche = self.lauf(return_value=[[48.67, 9.0, "71032"]])
        self.assertEqual((len(zeilen), self.see["la"], self.see["lo"]), (3, 48.67, 9.0))
        self.assertEqual(suche.call_count, 1)
        self.assertEqual(len(bekannt), 1)

    def test_bestaetigt_trotz_falscher_postleitzahl(self):
        zeilen, *_ = self.lauf(return_value=[[54.3201, 7.3601, "25999"]])
        self.assertEqual((len(zeilen), self.see["la"]), (3, 54.32))

    def test_unauffindbar_entfaellt(self):
        self.assertEqual(self.lauf(return_value=[])[0], self.gut)

    def test_ausfall_der_adresssuche_entfernt_nichts(self):
        zeilen, bekannt, _ = self.lauf(side_effect=OSError("weg"))
        self.assertEqual((len(zeilen), bekannt), (3, {}))


if __name__ == "__main__":
    unittest.main()
