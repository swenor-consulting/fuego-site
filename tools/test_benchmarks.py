"""Regression checks against the actual registry and the compiled website."""
from copy import deepcopy
import json
import unittest
from unittest.mock import patch

import benchmarks as b


class OfficialResults(unittest.TestCase):
    def setUp(self):
        self.report = json.loads(b.REPORT.read_text())
        self.catalog = json.loads(b.CATALOG.read_text())

    def test_published_snapshot(self):
        compiled = b.compile_catalog(self.report, deepcopy(self.catalog), self.catalog["engineReport"])
        self.assertEqual(compiled, self.catalog)
        self.assertFalse(next(t for t in compiled["tiers"] if t["count"] == 8)["picks"])
        for key, item in compiled["benchmarks"].items():
            self.assertNotIn("baseline", item)
            self.assertEqual(item["topology"], self.report["speed"][key]["topology"])
            if key not in self.report["quality"]:
                self.assertFalse(item["quality"])

    def test_score_counts_problems_and_excludes_reference_scores(self):
        quality = {"scores": {"gsm8k": [39, 40], "humaneval": [20, 20]},
                   "reference_scores": {"gsm8k": [40, 40]}, "exact_match_ar": True}
        summary = b.test_summary(quality)
        self.assertEqual((summary["passed"], summary["total"], summary["percent"]), (59, 60, "98.3"))
        self.assertEqual(summary["suites"], {"GSM8K": [39, 40], "HumanEval": [20, 20]})
        self.assertEqual(b.test_summary({"scores": {"gpqa": [0, 10]}})["percent"], "0.0")
        self.assertIsNone(b.test_summary(None))

    def test_summary_stays_with_measured_setup(self):
        for key, result in self.catalog["benchmarks"].items():
            self.assertEqual(result["testSummary"], b.test_summary(self.report["quality"].get(key)))

    def test_chart_covers_published_profiles_once(self):
        profiles = []
        for tier in self.catalog["tiers"]:
            for pick in tier["picks"]:
                result = pick["result"]
                keys = [result] if isinstance(result, str) else result.values()
                profiles.extend(key for key in keys if key in self.catalog["benchmarks"])
        self.assertCountEqual(profiles, self.catalog["benchmarks"].keys())

    def test_model_card_and_first_reply(self):
        compiled = b.compile_catalog(self.report, self.catalog)["benchmarks"]
        for key, result in compiled.items():
            run = self.report["speed"][key]
            card = self.report["references"][run["model"]]["model_card"]
            self.assertEqual(result["modelCard"], card["url"])
            if "1" in run.get("concurrency", {}):
                self.assertEqual(result["firstTokenMs"], run["concurrency"]["1"]["ttft_ms"])
            else:
                self.assertIsNone(result["firstTokenMs"])

    def test_ready_needs_all_evidence(self):
        for field in ("quality", "speed", "references", "parity"):
            with self.subTest(field=field):
                report = deepcopy(self.report)
                report["status"]["muse4"] = "ready"
                if field == "parity":
                    report["quality"]["muse4"]["exact_match_ar"] = False
                else:
                    report[field].pop("muse" if field == "references" else "muse4")
                with self.assertRaises(ValueError):
                    b.validate(report)

    def test_bad_source_or_number(self):
        for change in ({"topology": "ring"}, {"url": "untrusted"}, {"decode": {"coding": float("nan")}}):
            report = deepcopy(self.report)
            report["speed"]["muse1"].update(change)
            with self.assertRaises(ValueError):
                b.validate(report)

    def test_invalid_score(self):
        self.report["quality"]["muse4"]["scores"]["gsm8k"] = [2, 1]
        with self.assertRaises(ValueError):
            b.validate(self.report)

    def test_planned_profile_has_no_results(self):
        self.report["status"]["muse4"] = "planned"
        self.assertNotIn("muse4", b.compile_catalog(self.report, self.catalog)["benchmarks"])

    def test_misassigned_measurement(self):
        tier = next(t for t in self.catalog["tiers"] if t["count"] == 4)
        pick = next(p for p in tier["picks"] if p["model"] == "deep")
        for mismatch in ("muse4", "deep4-ring", "muse1"):
            pick["result"]["switch"] = mismatch
            with self.assertRaisesRegex(ValueError, "Wrong benchmark profile"):
                b.compile_catalog(self.report, self.catalog)

    def test_missing_model_metadata(self):
        for key in ("maker", "family", "title"):
            catalog = deepcopy(self.catalog)
            catalog["models"]["muse"][key] = ""
            with self.assertRaises(ValueError):
                b.validate_catalog(catalog)

    def test_bad_checksum(self):
        with patch.object(b, "engine_file", return_value=b"unexpected content"):
            with self.assertRaisesRegex(ValueError, "checksum"):
                b.verify_artifacts(self.report, self.catalog["engineReport"])


if __name__ == "__main__":
    unittest.main()
