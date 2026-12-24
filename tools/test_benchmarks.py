"""Regression checks against the actual registry and the compiled website."""
from copy import deepcopy
import hashlib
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
            if "rust_request" in run:
                request = run["rust_request"]
                self.assertEqual(result["firstTokenMs"], request["ttft_ms"])
                self.assertEqual(result["promptTokens"], request["tokens"])
                self.assertEqual(float(result["decode"]), run["decode"]["code_rust"])
            else:
                self.assertIsNone(result["firstTokenMs"])

    def test_context_sweep(self):
        trials = [dict(prompt_id=str(i), prompt_tokens=8192, completion_tokens=256, cached_prefix_tokens=0,
                       ttft_ms=i, decode_tps=10-i, total_ms=50000) for i in (1, 8, 2)]
        data = {"context_sweep": {"8192": {"fresh": trials}, "output_budget": 256,
                                  "engine_revision": "a"*40, "reasoning_effort": "none",
                                  "setup": "muse1", "topology": "local"}}
        groups = b.context_sweep(data, "muse1")["sizes"]
        self.assertEqual(b.sweep_summary(groups)["8192"]["fresh"],
                         {"firstTokenMs": 2, "replyMs": 50000, "decode": "8", "promptTokens": 8192, "cachedTokens": 0})
        self.assertNotIn("prompt_id", str(groups))
        nested = deepcopy(data)
        nested["model"] = "muse-glimmer-1.5-30b-nvfp4"
        raw = nested["context_sweep"]
        raw["model"] = nested["model"]
        raw["sizes"] = {"8192": raw.pop("8192")}
        self.assertEqual(b.context_sweep(nested, "muse1")["sizes"], groups)
        for change in ({"model": "other"}, {"8192": trials}, {"sizes": {"123": {}}}):
            with self.assertRaises(ValueError):
                b.context_sweep({**nested, "context_sweep": {**raw, **change}}, "muse1")
        groups["8192"]["fresh"][0]["output"] = 240
        self.assertIsNone(b.sweep_summary(groups)["8192"]["fresh"]["replyMs"])
        for change in (dict(prompt_tokens=1024), dict(cached_prefix_tokens=1), dict(ttft_ms=0),
                       dict(decode_tps=-1), dict(prompt_id="8"), dict(total_ms=1)):
            invalid = deepcopy(data)
            invalid["context_sweep"]["8192"]["fresh"][0].update(change)
            with self.assertRaises(ValueError):
                b.context_sweep(invalid, "muse1")

    def test_context_results_follow_real_turns(self):
        for key, run in self.catalog["benchmarks"].items():
            if "inputSizes" not in run:
                continue
            sweep = deepcopy(self.report["speed"][key]["context_sweep"])
            self.assertEqual(run["inputSizes"], b.sweep_summary(sweep["sizes"]))
            for turns in sweep["sizes"].values():
                if "followup" in turns:
                    turns["followup"][0]["cached"] = 0
                    with self.assertRaises(ValueError):
                        b.check_sweep(sweep)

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
        self.report["status"] = dict.fromkeys(self.report["speed"], "tuning")
        catalog = b.compile_catalog(self.report, self.catalog)
        self.assertFalse(catalog["benchmarks"])
        public = json.loads(public_content("benchmarks/v1.json", json.dumps(self.report)))
        self.assertFalse(public["references"])
        self.assertFalse(public["speed"])

    def test_muse_streaming_and_eval_identity(self):
        # Exercise the parser with a test fixture only, never write it to the registry.
        for count, connection in [(1, "local"), (2, "switch"), (2, "ring"), (4, "switch")]:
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
            key = "muse2-ring" if connection == "ring" else f"muse{count}"
            report = deepcopy(self.report)
            for parser, raw, section in [(b.speed_json, speed, "speed"), (b.eval_log, quality, "quality")]:
                parsed, run = parser(json.dumps(raw).encode())
                self.assertEqual(parsed, key)
                report[section][key] = run
                for wrong in (("local" if count == 2 else "ring"), None):
                    with self.assertRaises(ValueError):
                        parser(json.dumps({**raw, "topology": wrong}).encode())
            report["status"][key] = "ready"
            with self.assertRaisesRegex(ValueError, "speed.json"):
                b.compile_catalog(report, deepcopy(self.catalog))
            report["status"][key] = "tuning"
            self.assertNotIn(key, b.compile_catalog(report, deepcopy(self.catalog))["benchmarks"])

    def test_publication_template(self):
        for path, value, message in [
            ("quality.index_v1.protocol_sha256", "a"*64, "protocol"),
            ("quality.scores.gpqa", [10, 59], "60 gpqa"),
            ("quality.scores.gsm8k", [1, 1], "40 gsm8k"),
            ("quality.source.revision", "b"*40, "builds differ"),
            ("speed.context_sweep.revision", "c"*40, "engine build"),
            ("speed.rust_request.output", 255, "Rust request"),
            ("speed.context_sweep.sizes.8192", None, "8192 fresh"),
            ("speed.context_sweep.sizes.1024.followup", None, "1024 followup"),
            ("speed.context_sweep.sizes.32768.followup.1.output", 255, "trial 2"),
            ("speed.context_sweep.sizes.8192.fresh.0.decode_tps", 1, "elapsed time")
        ]:
            with self.subTest(field=path):
                report = deepcopy(self.report)
                section, *steps, field = path.split(".")
                target = report[section]["muse2"]
                for step in steps:
                    target = target[int(step) if step.isdigit() and isinstance(target, list) else step]
                if value is None:
                    del target[field]
                else:
                    target[field] = value
                with self.assertRaisesRegex(ValueError, "muse2: .*" + message):
                    b.compile_catalog(report, deepcopy(self.catalog), self.catalog["engineReport"])

    def test_parity_flag_alone_is_insufficient(self):
        data = dict(model="muse-glimmer-1.5-30b-nvfp4", mode="tp2-dflash2", topology="switch",
                    exact_match_ar=True, parity_matched=5, parity_total=5)
        b.check_eval_identity("muse2", data)
        for change in (dict(model="wrong"), dict(mode="tp1-dflash2"), dict(topology="ring"),
                       dict(parity_matched=4), dict(parity_total=6), dict(parity_matched=None)):
            with self.assertRaisesRegex(ValueError, "muse2:"):
                b.check_eval_identity("muse2", {**data, **change})

    def test_direct_link_cannot_borrow_switch_results(self):
        for section in ("speed", "quality"):
            self.report[section]["muse2-ring"] = deepcopy(self.report[section]["muse2"])
        self.report["status"]["muse2-ring"] = "tuning"
        with self.assertRaisesRegex(ValueError, "Mismatched hardware"):
            b.validate(self.report)
        for section in ("speed", "quality"):
            self.report[section]["muse2-ring"]["topology"] = "ring"
        with self.assertRaisesRegex(ValueError, "Wrong profile artifact"):
            b.validate(self.report)

    def test_index_protocol_and_weights(self):
        meta = {"protocol_sha256": "a"*64, "weights_revision": "b"*40, "quantization": "NVFP4"}
        scores = {"mmlu_pro": [50, 100], "gpqa": [1, 4], "livecodebench": [0, 3], "ifeval": [5, 5]}
        fixture = {"mode": "tp1-dflash2", "topology": "local", "exact_match_ar": True,
                   "scores": scores, "index_v1": meta, "gsm8k_total": 100, "gsm8k_correct": 100}
        raw = ("SUMMARY_JSON:" + json.dumps(fixture)).encode()
        _, quality = b.eval_log(raw, "c"*40)
        speed = {"source": {"kind": "sse", "revision": "c"*40}}
        sizes = {k: v[1] for k, v in scores.items()}
        with patch.object(b, "PROTOCOL_SHA256", "a"*64), patch.object(b, "PROTOCOL_TOTALS", sizes):
            result = b.quality_index(quality, speed)
            self.assertEqual(result["score"], 43.8)
            self.assertEqual(len(result["categories"]), 4)
            self.assertLess(result["range"][0], result["score"])
            self.assertGreater(result["range"][1], result["score"])
            for change in ({"index_v1": None}, {"exact_match_ar": False},
                           {"index_v1": dict(meta, protocol_sha256="e"*64)},
                           {"scores": dict(scores, gpqa=[1, 2])}):
                self.assertIsNone(b.quality_index({**quality, **change}, speed))
            for key in b.QUALITY_V1:
                partial = deepcopy(quality)
                del partial["scores"][key]
                self.assertIsNone(b.quality_index(partial, speed))
            speed["source"]["revision"] = "d"*40
            self.assertIsNone(b.quality_index(quality, speed))

    def test_artifact_rejects_invalid_or_conflicting_counts(self):
        base = {"mode": "tp1-dflash2", "topology": "local", "gsm8k_correct": 1, "gsm8k_total": 1}
        for scores in ({"gsm8k": [0, 1]}, {"gpqa": [1, 0]}, {"unknown": [1, 1]}, {"ifeval": [True, 1]}):
            with self.assertRaises(ValueError):
                b.eval_log(json.dumps({**base, "scores": scores}).encode())

    def test_fire_questions_and_grader_must_match(self):
        harness = b"pinned grader"
        ids = {suite: hashlib.sha256(suite.encode()).hexdigest() for suite in b.QUALITY_V1}
        protocol = {"suites": {s: {"total": 60, "task_ids_sha256": ids[s]} for s in ids},
                    "scoring": {"weights": dict.fromkeys(ids, .25)},
                    "harness_sha256": hashlib.sha256(harness).hexdigest()}
        artifact = {"task_ids_sha256": ids}
        b.verify_fire_inputs(protocol, artifact, harness)
        for invalid in ({}, {"task_ids_sha256": dict(ids, gpqa=ids["ifeval"])}):
            with self.assertRaisesRegex(ValueError, "question set"):
                b.verify_fire_inputs(protocol, invalid, harness)
        with self.assertRaisesRegex(ValueError, "grader"):
            b.verify_fire_inputs(protocol, artifact, b"other grader")

    def test_bad_checksum(self):
        with patch.object(b, "engine_file", return_value=b"unexpected content"):
            with self.assertRaisesRegex(ValueError, "checksum"):
                b.verify_artifacts(self.report, self.catalog["engineReport"])


if __name__ == "__main__":
    unittest.main()
