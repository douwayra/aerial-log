import base64
import unittest
from pathlib import Path

from api.report import ReportInputError, _clean_text, build_pdf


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

    def test_fastlog_v2_unicode_normalization_and_status_badges(self):
        cleaned = _clean_text("1\u202f250 m/s  Δ=2.5  ≥ 10 → OK ✓ −5", "text", 200)
        self.assertNotIn("?", cleaned)
        self.assertEqual(cleaned, "1 250 m/s  Delta =2.5  >= 10 -> OK OK -5")

        payload = {
            "module": "fastlog",
            "fileName": "vol_v2.bin",
            "profileName": "VTOL Octa coaxial CAN",
            "logoDataUrl": LOGO_DATA_URL,
            "sections": [
                {
                    "title": "Synthèse du vol — FastLog v2",
                    "text": "Durée : 17 min 42 s",
                    "tables": [{
                        "title": "Anomalies & points d’attention",
                        "headers": ["Section", "Métrique", "Valeur", "Seuil", "Statut"],
                        "rows": [
                            ["Vibrations", "Vibe Z", "32,5 m/s²", "≤ 25 m/s²", "ALERT"],
                            ["Vol", "Tension min", "44,0 V", "≥ 45,0 V", "WARN"],
                            ["Paramètres", "Q_A_RAT_P", "0.25", "0.25", "OK"],
                        ],
                    }],
                },
                {
                    "title": "Bilan par phase de vol",
                    "text": "",
                    "tables": [{
                        "title": "Phases",
                        "headers": ["Phase", "Fenêtre", "Intervalle", "OK", "WARN", "ALERT"],
                        "rows": [["Transition", "OK", "12.0s → 24.5s", "4", "0", "0"]],
                    }],
                },
            ],
            "charts": [{"title": "Vibe Z", "dataUrl": LOGO_DATA_URL}],
        }
        result = build_pdf(payload)
        self.assertTrue(result.startswith(b"%PDF-"))
        self.assertGreater(len(result), 1500)


if __name__ == "__main__":
    unittest.main()
