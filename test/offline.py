"""Offline-Betrieb (sw.js) im echten Browser: hängendes und fehlendes Netz, nur mit erfundenen Daten.
Braucht Playwright mit Chromium und openssl:  python test/offline.py     (KARTE_WEB wie in oberflaeche.py)"""
import functools
import json
import shutil
import ssl
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

from oberflaeche import KARTE, LISTE, SONST, STIL, WEB, Still


class Dienst(Still):
    """Die Seite unter localhost; jeder andere Name ist ein fremder Dienst."""
    haengt, rufe = threading.Event(), []

    def do_GET(self):
        name = self.headers.get("Host", "")
        if name.startswith("localhost"):
            return super().do_GET()
        Dienst.rufe.append(name)
        if Dienst.haengt.is_set():
            return time.sleep(20)
        roh = json.dumps(STIL).encode()
        self.send_response(200 if "openfreemap" in name else 404)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(roh)))
        self.end_headers()
        self.wfile.write(roh)


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, *a):  # abgebrochene Verbindungen gehören hier dazu
        pass


class Offline(unittest.TestCase):
    def test_haengendes_und_fehlendes_netz(self):
        ordner = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, ordner, True)
        web = ordner / "web"
        shutil.copytree(WEB, web)
        (web / "daten").mkdir(exist_ok=True)
        (web / "daten/karte.json").write_text(json.dumps(KARTE))
        (web / "daten/sonst.json").write_text(json.dumps(SONST))
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", ordner / "k.pem", "-out", ordner / "c.pem",
                        "-days", "2", "-subj", "/CN=localhost"], check=True, capture_output=True)
        server = Server(("127.0.0.1", 0), functools.partial(Dienst, directory=str(web)))
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(ordner / "c.pem", ordner / "k.pem")
        server.socket = tls.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        port = server.server_port
        with sync_playwright() as pw:
            browser = pw.chromium.launch(args=["--use-angle=swiftshader", "--ignore-certificate-errors", f"--host-resolver-rules=MAP *:443 127.0.0.1:{port}"])
            s = browser.new_context(ignore_https_errors=True, viewport={"width": 1200, "height": 800}).new_page()
            s.goto(f"https://localhost:{port}/#k=12,51.31,9.51")
            s.wait_for_selector(LISTE)
            s.evaluate("navigator.serviceWorker.ready.then(() => 1)")
            s.wait_for_timeout(500)
            s.reload()  # jetzt läuft alles über den Offline-Speicher und füllt ihn
            s.wait_for_selector("#karte canvas")
            s.wait_for_timeout(500)
            Dienst.haengt.set()
            Dienst.rufe.clear()
            s.reload()
            s.wait_for_selector(LISTE, timeout=2000)
            s.wait_for_selector("#karte canvas", timeout=6000)
            s.wait_for_timeout(500)
            self.assertFalse([n for n in Dienst.rufe if "tile.openstreetmap" in n], "Notfallkarte statt der gespeicherten")
            server.shutdown()
            server.server_close()
            s.reload()
            s.wait_for_selector(LISTE, timeout=5000)
            s.wait_for_selector("#karte canvas", timeout=6000)
            browser.close()


if __name__ == "__main__":
    unittest.main()
