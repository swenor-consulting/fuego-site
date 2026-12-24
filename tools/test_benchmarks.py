"""Regression checks against the actual registry and the compiled website."""
from copy import deepcopy
import json
import unittest
from unittest.mock import patch

import benchmarks as b
from release import public_content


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

    def test_tuning_with_complete_evidence_stays_private(self):
        self.report["status"]["muse4"] = "tuning"
        catalog = b.compile_catalog(self.report, self.catalog)
        self.assertNotIn("muse4", catalog["benchmarks"])
        self.assertEqual(catalog["inProgress"]["muse4"], b.profile("muse4"))
        public = json.loads(public_content("data/catalog.json", json.dumps(catalog)))
        self.assertNotIn("muse4", public["install"])
        pick = next(p for p in public["tiers"][2]["picks"] if p["model"] == "muse")
        self.assertEqual(set(pick), {"model", "result"})
        report = json.loads(public_content("benchmarks/v1.json", json.dumps(self.report)))
        for section in ("speed", "quality", "status"):
            self.assertNotIn("muse4", report[section])
            self.assertEqual(set(report[section]), set(catalog["benchmarks"]))

    def test_no_releases(self):
        self.report["status"] = dict.fromkeys(b.RUNS, "tuning")
        catalog = b.compile_catalog(self.report, self.catalog)
        self.assertFalse(catalog["benchmarks"])
        public = json.loads(public_content("benchmarks/v1.json", json.dumps(self.report)))
        self.assertFalse(public["references"])
        self.assertFalse(public["speed"])

    def test_muse_streaming_and_eval_identity(self):
        # Exercise the parser with a test fixture only, never write it to the registry.
        for count, connection in [(1, "local"), (2, "switch"), (4, "switch")]:
            mode = f"tp{count}-dflash2"
            sample = {"timings": {"mode": mode}, "completion_tokens": 1, "decode_tps": 1}
            speed = {"model": "muse-glimmer-1.5-30b-nvfp4", "topology": connection,
                     "workloads": dict.fromkeys(b.WORKLOADS, sample),
                     "prefill": {str(n): {"prompt_tokens": n, "prefill_tps": 1} for n in (512, 1024, 2048, 4096)},
                     "concurrency": {str(n): {"users": n, "agg_tps": 1, "avg_ttft_ms": 1, "total_tokens": 1}
                                     for n in (1, 4)},
                     "prefix_cache": {"turn2_cached_tokens": 1, "turn2_ttft_ms": 1, "speedup_x": 1}}
            quality = {"mode": mode, "topology": connection, "gsm8k_correct": 1, "gsm8k_total": 1,
                       "humaneval_pass": 1, "humaneval_total": 1, "exact_match_ar": True}
            key = f"muse{count}"
            report = deepcopy(self.report)
            for parser, raw, section in [(b.speed_json, speed, "speed"), (b.eval_log, quality, "quality")]:
                parsed, run = parser(json.dumps(raw).encode())
                self.assertEqual(parsed, key)
                report[section][key] = run
                for wrong in ("ring", None):
                    with self.assertRaises(ValueError):
                        parser(json.dumps({**raw, "topology": wrong}).encode())
            report["status"][key] = "ready"
            result = b.compile_catalog(report, deepcopy(self.catalog))["benchmarks"][key]
            self.assertEqual((result["topology"], result["firstTokenMs"], result["workload"]),
                             (connection, 1, "Rust code"))
            self.assertTrue(result["exact"])

    def test_bad_checksum(self):
        with patch.object(b, "engine_file", return_value=b"unexpected content"):
            with self.assertRaisesRegex(ValueError, "checksum"):
                b.verify_artifacts(self.report, self.catalog["engineReport"])


if __name__ == "__main__":
    unittest.main()
