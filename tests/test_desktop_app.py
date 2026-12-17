import base64
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from desktop_app import create_server


ROOT = Path(__file__).resolve().parents[1]
LOGO_DATA_URL = "data:image/png;base64," + base64.b64encode(
    (ROOT / "images" / "aeriallog-logo.png").read_bytes()
).decode("ascii")


class OfflineDesktopServerTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.static_root = Path(self.temp_dir.name)
        dashboard = self.static_root / "AeralPilot"
        dashboard.mkdir()
        (dashboard / "index.html").write_text(
            "<title>Offline Aerial Log</title>", encoding="utf-8"
        )
        self.server = create_server(self.static_root)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_address[1]}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.temp_dir.cleanup()

    def test_root_opens_local_dashboard_and_health_reports_offline(self):
        with urllib.request.urlopen(self.base_url + "/") as response:
            self.assertEqual(response.geturl(), self.base_url + "/AeralPilot/")
            self.assertIn(b"Offline Aerial Log", response.read())

        with urllib.request.urlopen(self.base_url + "/api/health") as response:
            health = json.load(response)
        self.assertEqual(health["mode"], "offline")
        self.assertEqual(health["application"], "aerial-log-desktop")

    def test_report_endpoint_generates_pdf_locally(self):
        payload = {
            "module": "hardware",
            "fileName": "flight-log.bin",
            "profileName": "Test",
            "sections": [{"title": "Résumé", "text": "Analyse locale"}],
            "charts": [],
            "logoDataUrl": LOGO_DATA_URL,
        }
        request = urllib.request.Request(
            self.base_url + "/api/report",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )

        with urllib.request.urlopen(request) as response:
            pdf = response.read()
            self.assertEqual(response.headers.get_content_type(), "application/pdf")
            self.assertIn("flight-log.bin_hardware_rapport.pdf", response.headers["Content-Disposition"])
        self.assertTrue(pdf.startswith(b"%PDF-"))

    def test_report_endpoint_rejects_cross_origin_requests(self):
        request = urllib.request.Request(
            self.base_url + "/api/report",
            data=b"{}",
            headers={
                "Content-Type": "application/json",
                "Origin": "https://example.test",
            },
            method="POST",
        )

        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 403)
        error.exception.close()

    def test_static_paths_cannot_escape_the_asset_directory(self):
        request = urllib.request.Request(self.base_url + "/%2e%2e%2fREADME.md")
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 404)
        error.exception.close()


if __name__ == "__main__":
    unittest.main()
