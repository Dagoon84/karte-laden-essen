# python3 test/overpass_test.py – Umgang mit schlechten Overpass-Antworten (ohne Netz)
import io
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import abruf


class Overpass(unittest.TestCase):
    def setUp(self):
        self.uhr = 0.0
        for ziel, ersatz in (("time.sleep", self.warte), ("time.monotonic", lambda: self.uhr), ("melde", lambda *a: None)):
            p = mock.patch(f"abruf.{ziel}", ersatz)
            p.start()
            self.addCleanup(p.stop)

    def warte(self, s):
        self.uhr += s

    def frage(self, *antworten):
        rohe = [io.BytesIO(json.dumps(a).encode()) for a in antworten]
        with mock.patch("abruf.urllib.request.urlopen", side_effect=rohe):
            return abruf.overpass("x", 2)

    def test_abgebrochene_antwort_wird_verworfen(self):
        halb = {"elements": [1, 2, 3], "remark": 'runtime error: Query timed out in "print"'}
        self.assertEqual(self.frage(halb, {"elements": [1, 2, 3, 4]}), [1, 2, 3, 4])

    def test_harmloser_hinweis_stoert_nicht(self):
        self.assertEqual(self.frage({"elements": [1, 2], "remark": "considered"}), [1, 2])

    def test_haengender_dienst_haelt_die_frist_ein(self):
        def haengt(*_, timeout, **__):
            self.uhr += timeout
            raise TimeoutError
        with mock.patch("abruf.urllib.request.urlopen", haengt), self.assertRaises(RuntimeError):
            abruf.overpass("x", 2)
        self.assertLessEqual(self.uhr, 16 * 60)


if __name__ == "__main__":
    unittest.main()
