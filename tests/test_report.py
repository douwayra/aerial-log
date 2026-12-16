import base64
import unittest
from pathlib import Path

from api.report import ReportInputError, build_pdf


ROOT = Path(__file__).resolve().parents[1]
LOGO_DATA_URL = "data:image/png;base64," + base64.b64encode(
    (ROOT / "images" / "aeriallog-logo.png").read_bytes()
).decode("ascii")


class ReportGenerationTests(unittest.TestCase):
    def valid_payload(self):
        return {
            "module": "hardware",
            "fileName": "flight-log.bin",
            "profileName": "S330 Companion",
            "logoDataUrl": LOGO_DATA_URL,
            "sections": [{"title": "Résumé", "text": "Firmware : ArduCopter\nCapteurs : 4"}],
            "charts": [],
        }

    def test_build_pdf_returns_pdf_bytes(self):
        result = build_pdf(self.valid_payload())
        self.assertTrue(result.startswith(b"%PDF-"))
        self.assertGreater(len(result), 1000)

    def test_build_pdf_with_tables_and_more_than_four_charts(self):
        payload = self.valid_payload()
        payload["sections"][0]["tables"] = [{
            "title": "Paramètres contrôlés",
            "headers": ["Paramètre", "Valeur", "Statut"],
            "rows": [["GPS_TYPE", "1", "Conforme"]],
        }]
        payload["charts"] = [
            {"title": f"Graphique {index}", "dataUrl": LOGO_DATA_URL}
            for index in range(5)
        ]
        result = build_pdf(payload)
        self.assertTrue(result.startswith(b"%PDF-"))

    def test_rejects_unknown_module(self):
        payload = self.valid_payload()
        payload["module"] = "unknown"
        with self.assertRaises(ReportInputError):
            build_pdf(payload)

    def test_rejects_empty_report(self):
        payload = self.valid_payload()
        payload["sections"] = []
        with self.assertRaises(ReportInputError):
            build_pdf(payload)


if __name__ == "__main__":
    unittest.main()
