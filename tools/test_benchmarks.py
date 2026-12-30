"""Regression checks against the actual registry and the compiled website."""
from copy import deepcopy
import hashlib
import json
import unittest
from unittest.mock import patch

import benchmarks as b
import cloud
from release import cloud_update, public_content


def solve_times(mean=10000, clock="http_submit_to_body"):
    return dict(requests=240, reported=240, clock=clock, mean_ms=mean, total_ms=240*mean,
                median_ms=mean, p90_ms=mean, by_suite_mean_ms=dict.fromkeys(b.QUALITY_V1, mean))


class SolveSpeed(unittest.TestCase):
    def test_fixed_reference_and_real_precision(self):
        for ms in (100, 3560, 6430.123, 10000, 20000):
            data = solve_times(ms)
            self.assertAlmostEqual(b.solve_summary(data)["score"], 1000 / (ms / 1000 + 10))
            self.assertNotIn("score", data)
        timing = solve_times(6430)
        timing.update(median_ms=5120, p90_ms=12450, by_suite_mean_ms=dict(
            gpqa=8200, mmlu_pro=5100, ifeval=3200, livecodebench=9220))
        self.assertAlmostEqual(b.solve_summary(timing)["score"], 1000/18.785)

    def test_typical_and_slow_replies_have_equal_weight(self):
        def score(median, p90, mean=8000):
            timing = dict(solve_times(mean), median_ms=median, p90_ms=p90)
            return b.solve_summary(timing)["score"]

        self.assertEqual(score(5000, 15000), 50)
        self.assertEqual(score(5000, 15000, mean=24000), 50)
        self.assertEqual(score(6000, 15000), score(5000, 16000))
        self.assertLess(score(5000, 16000), 50)
        self.assertAlmostEqual(score(5000.121, 15000.346), 1000000 / 20000.2335)

    def test_invalid_aggregates_are_rejected(self):
        for bad in (None, {}, dict(solve_times(), extra=1), dict(solve_times(), requests=240.0),
                    dict(solve_times(), reported=239), dict(solve_times(), clock="engine"),
                    dict(solve_times(), total_ms=2400100), dict(solve_times(), mean_ms=float("nan")),
                    dict(solve_times(), median_ms=0), dict(solve_times(), p90_ms=float("inf")),
                    dict(solve_times(), median_ms=10001), dict(solve_times(), p90_ms=100000),
                    dict(solve_times(), by_suite_mean_ms={"gpqa": 10000})):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                b.solve_summary(bad)
        for invalid in (-1, True, float("nan"), 10001):
            timing = solve_times()
            timing["by_suite_mean_ms"]["gpqa"] = invalid
            with self.assertRaises(ValueError):
                b.solve_summary(timing)


class MuseOffUsage(unittest.TestCase):
    def setUp(self):
        digest = b.effort.V14_DIGESTS["none"]
        self.data = dict(model=b.SERVER_MODELS["muse"], mode="tp2-dflash2", topology="switch",
            reasoning_effort="none", protocol_sha256=digest, solve_time=solve_times(),
            index_v1=dict(protocol_sha256=digest, weights_revision="a"*40, quantization="NVFP4"),
            scores={key: [30, 60] for key in b.QUALITY_V1}, truncated_count=dict.fromkeys(b.QUALITY_V1, 0),
            token_usage=dict(requests=240, reported=240, input_tokens=72000, output_tokens=96000,
                             max_input_tokens=1200),
            reasoning_usage=dict(requests=240, reported=240, nonzero=1, total_tokens=263, max_tokens=263))

    def parse(self):
        return b.eval_log(json.dumps(self.data).encode())[1]

    def test_counts_and_durations_survive_at_the_limit(self):
        for active in (1, 5):
            self.data["reasoning_usage"].update(nonzero=active, total_tokens=active * 263)
            result = self.parse()
            self.assertEqual(result["reasoning_usage"], self.data["reasoning_usage"])
            self.assertEqual(result["solve_time"], self.data["solve_time"])
        self.data["reasoning_usage"].update(nonzero=6, total_tokens=6 * 263)
        with self.assertRaisesRegex(ValueError, "6 of 240"):
            self.parse()

    def test_requires_verified_muse_off_and_complete_telemetry(self):
        for change in [dict(model=b.SERVER_MODELS["deep"]), dict(reasoning_effort="low"),
                       dict(mode="ds1214-tp4-switch-dspark", model=b.SERVER_MODELS["deep"]),
                       dict(protocol_sha256=b.effort.V14_DIGESTS["low"])]:
            with self.subTest(change=change), patch.dict(self.data, change), self.assertRaises(ValueError):
                self.parse()
        for change in [dict(reported=239), dict(nonzero=True), dict(total_tokens=264),
                       dict(max_tokens=4097, total_tokens=4097)]:
            with self.subTest(change=change), patch.dict(self.data["reasoning_usage"], change), self.assertRaises(ValueError):
                self.parse()
        with self.assertRaises(ValueError):
            b.effort.usage(self.data, "none")
        with self.assertRaises(ValueError):
            b.effort.trial(dict(reasoning_tokens=1), "none")
        old = b.effort.V13_DIGESTS["none"]
        self.data["index_v1"]["protocol_sha256"] = self.data["protocol_sha256"] = old
        with self.assertRaises(ValueError):
            self.parse()


class SpeedScore(unittest.TestCase):
    def setUp(self):
        self.points = [dict(users=c, responsive=3*c, total=25*c) for c in (1, 2, 4, 8)]
        self.shared = dict(stop="safety_limit", points=self.points, slots=4, rejected=[])

    def test_fixed_half_credit_and_queue_exclusion(self):
        self.assertEqual(b.solo_score(50), 50)
        self.assertEqual(b.team_index("1024", self.shared),
                         dict(score=50, users=4, goodput=100, waitBudgetMs=2000))

    def test_largest_all_pass_group_and_its_own_throughput(self):
        self.points[2]["responsive"] -= 1
        self.points[0]["total"] = 150
        self.assertEqual(b.team_index("8192", self.shared),
                         dict(score=33.3, users=2, goodput=50, waitBudgetMs=5000))
        for point in self.points:
            point["responsive"] -= 1
        self.assertEqual(b.team_index("32768", self.shared),
                         dict(score=0, users=0, goodput=0, waitBudgetMs=15000))

    def test_coverage_or_explicit_capacity(self):
        self.assertIsNone(b.team_index("1024", None))
        self.points.pop()
        self.assertIsNone(b.team_index("1024", self.shared))
        self.shared.update(stop="capacity_exceeded", rejected=[8])
        self.assertEqual(b.team_index("1024", self.shared)["score"], 50)

    def test_useful_stop_checks_both_bests_over_consecutive_doublings(self):
        points = [dict(users=c, usableTotal=u, effectiveAgents=a)
                  for c,u,a in [(1, 100, 1), (2, 98, 2), (3, 150, 3), (4, 95, 2.06), (8, 95, 2.06)]]
        self.assertEqual(b.useful_stop(points), 8)
        for change in (dict(usableTotal=95.01), dict(effectiveAgents=2.061)):
            with patch.dict(points[-2], change):
                self.assertIsNone(b.useful_stop(points))
        self.assertIsNone(b.useful_stop(points[:4]))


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

    def test_retained_cloud_timings_are_rescored_with_local_results(self):
        for entry in self.catalog["cloud"]["models"]:
            if "solveTime" in entry:
                entry["solveTime"]["score"] = -1
        compiled = b.compile_catalog(self.report, self.catalog, self.catalog["engineReport"])
        for run in [*compiled["benchmarks"].values(), *compiled["cloud"]["models"]]:
            if "solveTime" in run:
                time = run["solveTime"]
                seconds = (time["median_ms"] + time["p90_ms"]) / 2000
                self.assertAlmostEqual(time["score"], 1000 / (seconds + 10))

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

    def test_all_released_efforts_map_to_verified_runs(self):
        expected = {slug for slug, record in self.report.get("variants", {}).items() if record["status"] == "ready"}
        self.assertEqual(expected, set(self.catalog.get("variants", {})))
        for slug in expected:
            source = self.report["variants"][slug]
            run = self.catalog["variants"][slug]
            self.assertEqual(run["profile"], source["profile"])
            self.assertEqual(run["reasoningEffort"], source["reasoning_effort"])
            self.assertEqual(run["reasoningUsage"], source["quality"]["reasoning_usage"])
            self.assertEqual(run["inputSizes"], b.sweep_summary(source["speed"]["context_sweep"]["sizes"]))
            self.assertEqual(run.get("shared"), source.get("concurrency_sweep", {}).get("measurements"))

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
                         {"firstTokenMs": 2, "replyMs": 50000, "decode": "8", "promptTokens": 8192, "cachedTokens": 0,
                          "actualMs": 50000, "effectiveTps": 5.12, "completionTokens": 256,
                          "reasoningTokens": None, "soloScore": 9.3})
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

    def test_empty_sweep_rejected_with_profile(self):
        model = "muse-glimmer-1.5-30b-nvfp4"
        sweep = dict(model=model, setup="muse4", topology="switch", output_budget=256,
                     reasoning_effort="none", engine_revision="a"*40, sizes={})
        with self.assertRaisesRegex(ValueError, "muse4: empty context sweep in speed.json"):
            b.context_sweep({"model": model, "context_sweep": sweep}, "muse4")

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
                        b.check_sweep(sweep, self.report["speed"][key]["model"])

    def test_deepseek_prompt_snapshot_and_followup(self):
        fresh = dict(tokens=8175, cached=0, output=256, ttft_ms=1490, decode_tps=90, total_ms=4323)
        followup = dict(fresh, tokens=8470, cached=8174)
        sweep = dict(revision="a"*40, sizes={"8192": dict(fresh=[fresh]*3, followup=[followup]*3)})
        b.check_sweep(sweep, "deep")
        with self.assertRaises(ValueError):
            b.check_sweep(sweep, "muse")
        for change in (dict(cached=8175), dict(cached=8172), dict(cached=8176),
                       dict(cached=8431), dict(tokens=8431), dict(tokens=8560)):
            with self.subTest(change=change), patch.dict(followup, change), self.assertRaises(ValueError):
                b.check_sweep(sweep, "deep")
        fresh["tokens"] = 8176
        b.check_sweep(sweep, "deep")
        fresh["cached"] = 68
        with self.assertRaises(ValueError):
            b.check_sweep(sweep, "deep")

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
        self.report.pop("variants", None)
        self.report["status"]["muse4"] = "tuning"
        catalog = b.compile_catalog(self.report, self.catalog)
        self.assertNotIn("muse4", catalog["benchmarks"])
        self.assertEqual(catalog["inProgress"]["muse4"], b.profile("muse4"))
        public = json.loads(public_content("data/catalog.json", json.dumps(catalog)))
        self.assertNotIn("muse4", public["install"])
        self.assertNotIn("inProgress", public)
        self.assertFalse(any(p["model"] == "muse" for p in public["tiers"][2]["picks"]))
        report = json.loads(public_content("benchmarks/v1.json", json.dumps(self.report)))
        self.assertNotIn("muse4", report.get("concurrency_sweep", {}))
        for section in ("speed", "quality", "status"):
            self.assertNotIn("muse4", report[section])
            self.assertEqual(set(report[section]), set(catalog["benchmarks"]))

    def test_public_shared_results_match_approved_runs(self):
        for key, src in self.report.get("concurrency_sweep", {}).items():
            if self.report["status"][key] != "ready":
                continue
            run = self.catalog["benchmarks"][key]
            self.assertEqual(run["shared"], src["measurements"])
            self.assertNotIn("speedV1", run)
            self.assertEqual(run["hashes"]["speed"], self.report["speed"][key]["source"]["sha256"])
            self.assertEqual(run["hashes"]["eval"], self.report["quality"][key]["source"]["sha256"])
            self.assertEqual(run["hashes"]["protocol"], self.report["quality"][key]["index_v1"]["protocol_sha256"])
            self.assertEqual(b.effort.version("none", run["hashes"]["protocol"]), run["qualityV1"].get("version", "1"))
            self.assertEqual(run.get("sharedAt"), src["measured_at"] if run.get("teamV2") else None)
            self.assertEqual(run["hashes"].get("shared"), src["sha256"] if run.get("teamV2") else None)
            for size in run["inputSizes"]:
                shared = run["shared"].get(size)
                self.assertEqual(run.get("teamV2", {}).get(size), b.team_index(size, shared))
            for size, shared in run["shared"].items():
                budget = {"1024": 2000, "8192": 5000, "32768": 15000}[size]
                self.assertEqual(shared["productiveV1"], b.productive_v1(shared["points"], budget, shared["stop"]))
                for point in shared["points"]:
                    self.assertEqual(point["requests"], point["users"] * 3)
                    self.assertTrue(0 < point["meanWeight"] <= 1)
                    self.assertTrue(0 < point["capacityWeight"] <= point["meanWeight"])
                    self.assertTrue(0 <= point["responsive"] <= point["requests"])
                    self.assertEqual(point["effectiveAgents"], point["users"] * point["capacityWeight"])
                    self.assertEqual(point["usableTotal"], point["total"] * point["meanWeight"])
            broken = deepcopy(self.report)
            del broken["speed"][key]["source"]["revision"]
            with self.assertRaisesRegex(ValueError, "invalid shared-use evidence"):
                b.validate(broken)

    def test_public_filters_group_results_independently_of_solo_and_effort(self):
        for confirmed in (None, "decline", "safety_limit", "capacity_exceeded", "useful_decline"):
            with self.subTest(confirmed=confirmed):
                points = [dict(users=n) for n in (1, 2, 4, 8)]
                shared = {"8192": dict(stop="safety_limit", points=points[:2])}
                if confirmed:
                    shared["1024"] = dict(stop=confirmed, points=points)
                sweep = dict(measurements=shared, artifact="runs/test/concurrency_sweep.json")
                self.report["concurrency_sweep"] = {"muse1": sweep}
                self.report["variants"] = {"muse1-low": dict(profile="muse1", status="ready",
                    speed={"model": "muse"}, concurrency_sweep=sweep)}
                run = self.catalog["benchmarks"]["muse1"]
                refs = [dict(url="runs/test/speed.json"), dict(url=sweep["artifact"])]
                run.update(shared=shared, teamV2={size: {"score": 50} for size in shared}, references=refs,
                           hashes={"shared": "e" * 64}, sharedAt="2026-12-24T00:00:00Z")
                self.catalog["variants"] = {"muse1-low": dict(run, profile="muse1")}
                public = json.loads(public_content("data/catalog.json", json.dumps(self.catalog)))
                report = json.loads(public_content("benchmarks/v1.json", json.dumps(self.report)))
                expected = {"1024": shared["1024"]} if confirmed else {}
                for item in (public["benchmarks"]["muse1"], public["variants"]["muse1-low"]):
                    self.assertEqual(item.get("shared", {}), expected)
                    self.assertEqual(set(item.get("teamV2", {})), set(expected))
                    self.assertEqual("shared" in item["hashes"], bool(confirmed))
                    self.assertEqual("sharedAt" in item, bool(confirmed))
                    self.assertEqual(item["references"], refs if confirmed else refs[:1])
                    self.assertEqual(item["inputSizes"], run["inputSizes"])
                self.assertEqual("muse1" in report["concurrency_sweep"], bool(confirmed))
                variant = report["variants"]["muse1-low"]
                self.assertEqual("concurrency_sweep" in variant, bool(confirmed))
                if confirmed:
                    for source in (report["concurrency_sweep"]["muse1"], variant["concurrency_sweep"]):
                        self.assertEqual(source, dict(sweep, measurements=expected))

    def test_no_releases(self):
        self.report.pop("variants", None)
        self.report["status"] = dict.fromkeys(self.report["speed"], "tuning")
        catalog = b.compile_catalog(self.report, self.catalog)
        self.assertFalse(catalog["benchmarks"])
        public = json.loads(public_content("benchmarks/v1.json", json.dumps(self.report)))
        self.assertFalse(public["references"])
        self.assertFalse(public["speed"])
        published = json.loads(public_content("data/catalog.json", json.dumps(catalog)))
        self.assertEqual([t["count"] for t in published["tiers"]], [t["count"] for t in catalog["tiers"]])
        self.assertFalse(any(t["picks"] for t in published["tiers"]))
        self.assertFalse(published["models"])
        self.assertNotIn("inProgress", published)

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
            # A replacement solo run cannot inherit the official build's shared measurements.
            report.get("concurrency_sweep", {}).pop(key, None)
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

    def test_ready_checks_every_streaming_workload(self):
        sample = dict(timings={"mode": "tp2-dflash2"}, completion_tokens=256, prompt_tokens=100,
                      decode_tps=100, ttft_ms=100, total_ms=2650)
        data = dict(model="muse-glimmer-1.5-30b-nvfp4", topology="switch",
                    workloads={name: dict(sample) for name in b.WORKLOADS}, prefill={}, concurrency={},
                    prefix_cache=dict(turn2_cached_tokens=1, turn2_ttft_ms=1, speedup_x=1))
        b.speed_json(json.dumps(data).encode(), ready=True)
        for name, workload in data["workloads"].items():
            for change in (dict(completion_tokens=255), dict(decode_tps=90), dict(total_ms=100)):
                with self.subTest(workload=name, change=change), patch.dict(workload, change):
                    with self.assertRaisesRegex(ValueError, "muse2: " + name):
                        b.speed_json(json.dumps(data).encode(), ready=True)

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
        with patch.dict(b.effort.DIGESTS, none="a"*64), patch.object(b, "PROTOCOL_TOTALS", sizes):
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


class SharedUse(unittest.TestCase):
    def setUp(self):
        self.speed = json.loads(b.REPORT.read_text())["speed"]["muse2"]
        self.levels = {"1": {"status": "ok", "source": "context_sweep_anchor"}}
        for users in (2, 4, 8, 12, 16, 20, 24, 32):
            repeats = []
            for repeat in (1, 2, 3):
                requests = [dict(slot=i, prompt_id=f"{users}-{repeat}-{i}", prompt_tokens=8192, cached_prefix_tokens=0,
                                 completion_tokens=256, ok=True, ttft_ms=100+i, total_ms=2650+i, decode_tps=100)
                            for i in range(users)]
                wall = 5000 if users <= 24 else 11000
                repeats.append(dict(repeat=repeat, wall_ms=wall+repeat-2, requests=requests))
            self.levels[str(users)] = dict(status="ok", repeats=repeats)
        self.recheck("32", 12000)
        self.sweep = dict(levels=self.levels, peak_confirmed=True, peak_concurrency=24, stop_reason="decline")
        self.data = dict(version=1, setup="muse2", topology="switch", model="muse-glimmer-1.5-30b-nvfp4",
                         engine_revision=self.speed["source"]["revision"], max_seq=36864,
                         max_concurrent_slots=8, output_budget=256, reasoning_effort="none", sizes={"8192": self.sweep})

    def recheck(self, level, initial_wall):
        record = self.levels[level]
        record["rechecked"] = True
        record["recheck_initial_repeats"] = deepcopy(record["repeats"])
        for repeat in record["recheck_initial_repeats"]:
            repeat["wall_ms"] = initial_wall
            for request in repeat["requests"]:
                request["prompt_id"] += "-initial"

    def measure(self):
        return b.shared_measurements("muse2", json.dumps(self.data).encode(), self.speed)["8192"]

    def test_peak_beyond_sixteen_and_queue_time(self):
        result = self.measure()
        best = result["points"][-2]
        self.assertEqual(result["bestUsers"], 24)
        self.assertEqual(best, dict(users=24, total=24*256/5, typicalMs=2661.5, slowestMs=2673,
                                    meanFirstMs=111.5, typicalFirstMs=111.5, slowestFirstMs=123,
                                    meanDecode=100, requests=72, meanWeight=1.0,
                                    capacityWeight=1, responsive=72, effectiveAgents=24, usableTotal=24*256/5))
        score = result["productiveV1"]
        self.assertEqual(score["agents"], 32)
        self.assertEqual(score["capacityScore"], 90)
        self.assertEqual(score["bestUsers"], 24)
        self.assertEqual(score["total"], best["total"])
        self.assertEqual(score["meanFirstMs"], best["meanFirstMs"])
        self.assertEqual(result["points"][-1]["total"], 32*256/11)
        self.assertNotIn("prompt_id", str(result))

    def test_capacity_curve(self):
        for agents, points in [(0, 0), (.8, 0), (1, 0), (2, 20), (4, 40), (8, 60), (16, 80), (32, 90),
                               (64, 95), (128, 97.5), (256, 98.75)]:
            self.assertEqual(b.capacity_score(agents), points)
        self.assertAlmostEqual(b.capacity_score(3), 31.6992500144)
        self.assertAlmostEqual(b.capacity_score(24), 86.6666666667)
        self.assertAlmostEqual(b.capacity_score(1.5), 11.6992500144)
        self.assertAlmostEqual(b.capacity_score(16.5), 100 - 320 / 16.5)
        for n in (-1, True, float("nan"), float("inf")):
            with self.assertRaises(ValueError):
                b.capacity_score(n)

    def test_smooth_request_credit(self):
        self.assertEqual(b.WAIT_BUDGET_MS, {"1024": 2000, "8192": 5000, "32768": 15000})
        for budget in b.WAIT_BUDGET_MS.values():
            self.assertEqual(b.responsiveness([budget], [10], budget), 1)
            self.assertEqual(b.responsiveness([budget / 2], [100], budget), 1)
            self.assertAlmostEqual(b.responsiveness([budget + 70], [10], budget), budget / (budget + 70))
            self.assertEqual(b.responsiveness([budget * 2], [5], budget), .25)
            self.assertEqual(b.responsiveness([budget, budget * 2], [5, 10], budget), .5)
            self.assertEqual(b.responsiveness([budget, budget * 2], [10, 5], budget), .625)
        with self.assertRaises(ValueError):
            b.responsiveness([1000], [], 5000)

    def test_solo_speed_does_not_change_shared_credit(self):
        original = self.measure()
        for trial in self.speed["context_sweep"]["sizes"]["8192"]["fresh"]:
            trial["ttft_ms"] = 1
        result = self.measure()
        self.assertEqual(result["productiveV1"]["waitBudgetMs"], 5000)
        self.assertEqual(result["points"][1:], original["points"][1:])
        self.assertEqual(result["productiveV1"], original["productiveV1"])

    def test_solo_requests_get_individual_credit(self):
        anchor = self.speed["context_sweep"]["sizes"]["8192"]["fresh"]
        for trial, wait, rate in zip(anchor, (5000, 10000, 10000), (10, 10, 5)):
            trial.update(ttft_ms=wait, decode_tps=rate, total_ms=wait + 255000 / rate)
        solo = self.measure()["points"][0]
        self.assertAlmostEqual(solo["meanWeight"], (1 + .5 + .25) / 3)
        self.assertAlmostEqual(solo["effectiveAgents"], (1 + .25 + .125) / 3)
        self.assertEqual(solo["responsive"], 1)

    def test_adjusted_peak_and_capacity_are_independent(self):
        # Preserve the peak at 24, but make the two largest groups slower to start.
        for level, record in self.levels.items():
            for repeat in record.get("repeats", []) + record.get("recheck_initial_repeats", []):
                repeat["wall_ms"] *= 2
                if level in ("24", "32"):
                    wait = 8000 if level == "24" else 7500
                    for req in repeat["requests"]:
                        req.update(ttft_ms=wait, total_ms=wait + 1275, decode_tps=200)
        result = self.measure()
        score = result["productiveV1"]
        self.assertEqual(result["bestUsers"], 24)
        self.assertEqual(score["bestUsers"], 20)
        self.assertEqual(score["meanFirstMs"], 109.5)
        self.assertEqual(score["total"], 20 * 256 / 10)
        self.assertEqual(result["points"][-2]["effectiveAgents"], 24 * (.625 ** 2))
        self.assertEqual(score["capacityUsers"], 20)
        self.assertEqual(score["agents"], 20)

    def test_fractional_capacity_and_usable_tie(self):
        points = [dict(users=4, usableTotal=40, meanFirstMs=5000, effectiveAgents=3.25),
                  dict(users=2, usableTotal=40, meanFirstMs=3000, effectiveAgents=2)]
        result = b.productive_v1(points, 5000, "decline")
        self.assertEqual(result["bestUsers"], 2)
        self.assertEqual(result["meanFirstMs"], 3000)
        self.assertEqual(result["capacityUsers"], 4)
        self.assertEqual(result["agents"], 3.25)
        self.assertEqual(result["capacityScore"], b.capacity_score(3.25))

    def test_no_estimate_for_rejected_level(self):
        self.levels["32"] = {"status": "capacity_exceeded", "reason": "server_capacity", "confirmed": True}
        self.sweep["stop_reason"] = "capacity_exceeded"
        result = self.measure()
        self.assertEqual(result["rejected"], [32])
        self.assertEqual(result["productiveV1"]["agents"], 24)
        self.assertEqual(result["points"][-1]["users"], 24)

    def test_incomplete_or_ambiguous_capacity_rejected(self):
        self.sweep["stop_reason"] = "capacity_exceeded"
        for reason, confirmed in [("network timeout", True), ("server_capacity", False)]:
            self.levels["32"] = dict(status="capacity_exceeded", reason=reason, confirmed=confirmed)
            with self.assertRaisesRegex(ValueError, "repeated server rejection"):
                self.measure()

    def test_recheck_requires_two_independent_drops(self):
        record = self.levels["32"]
        for change in (dict(rechecked=False), dict(recheck_initial_repeats=record["repeats"]),
                       dict(recheck_initial_repeats=[])):
            with patch.dict(record, change), self.assertRaises(ValueError):
                self.measure()
        for repeat in record["recheck_initial_repeats"]:
            repeat["wall_ms"] = 9000
        with self.assertRaisesRegex(ValueError, "initial drop"):
            self.measure()
        del record["rechecked"], record["recheck_initial_repeats"]
        with self.assertRaisesRegex(ValueError, "no confirmed"):
            self.measure()

    def keep_through(self, agents):
        for level in list(self.levels):
            if int(level) > agents:
                del self.levels[level]

    def confirmed_dip(self, agents, wall_ms):
        self.recheck(str(agents), wall_ms + 100)
        for repeat in self.levels[str(agents)]["repeats"]:
            repeat["wall_ms"] = wall_ms

    def test_early_dips_cannot_end_a_sweep(self):
        for agents in (2, 4):
            with self.subTest(agents=agents), patch.dict(self.levels, deepcopy(self.levels)):
                self.keep_through(agents)
                self.confirmed_dip(agents, 20000)
                self.sweep["peak_concurrency"] = agents // 2
                with self.assertRaisesRegex(ValueError, "before 8 agents"):
                    self.measure()

    def test_early_dips_can_recover(self):
        self.confirmed_dip(2, 20000)
        self.confirmed_dip(4, 40000)
        self.assertEqual(self.measure()["bestUsers"], 24)
        del self.levels["2"]["recheck_initial_repeats"], self.levels["2"]["rechecked"]
        with self.assertRaisesRegex(ValueError, "no confirmed"):
            self.measure()

    def test_keep_best_doubling_and_refine_nearest_gap(self):
        self.keep_through(8)
        self.confirmed_dip(4, 15000)
        self.confirmed_dip(8, 25000)
        self.sweep["peak_concurrency"] = 2
        with self.assertRaisesRegex(ValueError, "midpoint between 2 and 4"):
            self.measure()
        middle = self.levels["3"] = deepcopy(self.levels["2"])
        for repeat in middle["repeats"]:
            repeat["wall_ms"] = 9000
            requests = repeat["requests"]
            requests.append(dict(requests[-1], slot=2))
            for r in requests:
                r["prompt_id"] = f"mid-{repeat['repeat']}-{r['slot']}"
        self.assertEqual(self.measure()["bestUsers"], 2)

    def test_early_capacity_or_safety_stop(self):
        self.keep_through(2)
        self.sweep.update(peak_concurrency=2, stop_reason="safety_limit", peak_confirmed=False)
        self.assertIsNone(self.measure()["productiveV1"]["capacityScore"])
        self.levels["2"] = dict(status="capacity_exceeded", reason="server_capacity", confirmed=True)
        self.sweep.update(peak_concurrency=1, stop_reason="capacity_exceeded", peak_confirmed=True)
        self.assertEqual(self.measure()["rejected"], [2])

    def test_cannot_skip_a_confirmed_decline_at_eight(self):
        self.confirmed_dip(8, 12000)
        with self.assertRaisesRegex(ValueError, "continued after"):
            self.measure()

    def test_no_missing_doubling_or_midpoint(self):
        for level in ("8", "12"):
            with patch.dict(self.levels), self.assertRaisesRegex(ValueError, "missing"):
                del self.levels[level]
                self.measure()

    def test_recovery_then_confirmed_tie(self):
        self.recheck("8", 12000)
        for level, wall in (("20", 7000), ("24", 8000), ("32", 10000)):
            for repeat in self.levels[level]["repeats"]:
                repeat["wall_ms"] = wall
        self.sweep["peak_concurrency"] = 16
        result = self.measure()
        self.assertEqual(result["bestUsers"], 16)
        self.assertEqual(result["productiveV1"]["bestUsers"], 16)
        self.assertEqual(result["points"][-1]["requests"], 96)
        self.sweep["peak_concurrency"] = 32
        with self.assertRaisesRegex(ValueError, "reported peak"):
            self.measure()

    def test_safety_stop_is_only_a_best_observation(self):
        for level in ("20", "24", "32"):
            del self.levels[level]
        self.sweep.update(stop_reason="safety_limit", peak_confirmed=False, peak_concurrency=16)
        observed = self.measure()
        self.assertEqual(observed["stop"], "safety_limit")
        self.assertEqual(observed["productiveV1"]["agents"], 16)
        self.assertIsNone(observed["productiveV1"]["capacityScore"])

    def test_natural_stops_use_actual_visible_tokens(self):
        for repeat in self.levels["8"]["repeats"]:
            req = repeat["requests"][0]
            req.update(completion_tokens=64, finish_reason="stop", total_ms=req["ttft_ms"] + 630)
        point = self.measure()["points"][3]
        self.assertEqual(point["total"], (7*256 + 64) / 5)
        self.assertEqual(point["responsive"], 24)
        for change in (dict(completion_tokens=63, total_ms=req["ttft_ms"] + 620),
                       dict(completion_tokens=257, total_ms=req["ttft_ms"] + 2560),
                       dict(finish_reason="length"), dict(finish_reason="error"), dict(decode_tps=99)):
            with patch.dict(req, change), self.assertRaises(ValueError):
                self.measure()

    def test_useful_stop_no_raw_recheck_or_midpoint(self):
        self.keep_through(8)
        self.sweep.update(stop_rule="useful_v1.1", stop_reason="useful_decline", peak_concurrency=2)
        for level in ("4", "8"):
            for repeat in self.levels[level]["repeats"]:
                repeat["wall_ms"] = 30000
                for req in repeat["requests"]:
                    req.update(ttft_ms=15000, total_ms=17550)
        group = self.measure()
        self.assertEqual(group["stopRule"], "useful_v1.1")
        self.assertEqual(b.team_index("8192", group)["users"], 2)
        for change in (dict(stop_rule="unknown"), dict(stop_reason="decline"),
                       dict(stop_reason="safety_limit", peak_confirmed=False)):
            with patch.dict(self.sweep, change), self.assertRaises(ValueError):
                self.measure()
        del self.levels["4"]
        with self.assertRaisesRegex(ValueError, "missing completed"):
            self.measure()

    def test_useful_stop_requires_two_real_drops(self):
        self.keep_through(8)
        self.sweep.update(stop_rule="useful_v1.1", stop_reason="useful_decline", peak_concurrency=8)
        with self.assertRaisesRegex(ValueError, "inconsistent useful"):
            self.measure()
        self.sweep.update(stop_reason="safety_limit", peak_confirmed=False)
        self.assertEqual(b.team_index("8192", self.measure())["users"], 8)
        self.levels["8"] = dict(status="capacity_exceeded", confirmed=True, reason="server_capacity")
        self.sweep.update(stop_reason="capacity_exceeded", peak_confirmed=True, peak_concurrency=4)
        self.assertEqual(b.team_index("8192", self.measure())["users"], 4)

    def test_reject_bad_sweeps(self):
        repeat = self.levels["2"]["repeats"][0]
        for item, change in [(self.data, {"engine_revision": "f"*40}), (self.data, {"setup": "muse1"}),
                             (self.sweep, {"peak_concurrency": 16}), (self.sweep, {"peak_confirmed": False}),
                             (self.sweep, {"stop_reason": "safety_limit"}),
                             (repeat, {"wall_ms": 1}), (repeat, {"requests": []}),
                             (repeat["requests"][0], {"prompt_id": "2-1-1"}),
                             (repeat["requests"][0], {"completion_tokens": 250}),
                             (self.levels["4"], {"repeats": []}), (self.levels["8"], {"status": "pending"})]:
            with self.subTest(field=list(change)), patch.dict(item, change):
                with self.assertRaises(ValueError):
                    self.measure()


class EffortVariants(unittest.TestCase):
    """Offline artifacts exercise verification, projection and privacy without publishing any fixtures."""
    def setUp(self):
        self.catalog = json.loads(b.CATALOG.read_text())
        self.build = "e" * 40
        self.grader = b"fixture"
        self.ids = {k: hashlib.sha256(k.encode()).hexdigest() for k in b.QUALITY_V1}
        self.protocol = json.dumps(dict(decoding=dict(reasoning_effort="low"),
            harness_sha256=hashlib.sha256(self.grader).hexdigest(), scoring=dict(weights=dict.fromkeys(self.ids, .25)),
            suites={k: dict(total=60, task_ids_sha256=v) for k, v in self.ids.items()})).encode()
        self.digest = hashlib.sha256(self.protocol).hexdigest()
        self.report = dict(version=1, status=dict.fromkeys(b.RUNS, "planned"), quality={}, speed={},
                           references={"muse": json.loads(b.REPORT.read_text())["references"]["muse"]})
        self.variant = dict(profile="muse2", reasoning_effort="low", status="ready")
        self.report["variants"] = {"muse2-low": self.variant,
                                   "muse2-high": dict(profile="muse2", reasoning_effort="high", status="tuning")}
        settings = dict(model=b.SERVER_MODELS["muse"], topology="switch", reasoning_effort="low")
        mode = "tp2-dflash2"
        self.evaluation = dict(**settings, mode=mode, scores={k: [30, 60] for k in b.QUALITY_V1},
            index_v1=dict(protocol_sha256=self.digest, weights_revision="b"*40, quantization="NVFP4"),
            gsm8k_total=40, gsm8k_correct=20, humaneval_total=20, humaneval_pass=10, task_ids_sha256=self.ids,
            exact_match_ar=True, parity_matched=5, parity_total=5,
            reasoning_usage=dict(requests=240, reported=240, nonzero=0, total_tokens=0, max_tokens=0))
        sample = dict(completion_tokens=256, decode_tps=100, ttft_ms=200, total_ms=2750, reasoning_tokens=0)
        sizes = {s: {turn: [dict(sample, prompt_id=f"{s}-{turn}-{i}", prompt_tokens=int(s)+(300 if j else 0),
                                  cached_prefix_tokens=int(s)+256 if j else 0) for i in range(3)]
                     for j, turn in enumerate(("fresh", "followup"))} for s in b.CONTEXT_SIZES}
        self.speed = dict(**settings, context_sweep=dict(**settings, setup="muse2", engine_revision=self.build,
            output_budget=256, sizes=sizes), workloads={k: dict(sample, timings=dict(mode=mode), prompt_tokens=100)
                                                      for k in b.WORKLOADS},
            prefill={str(n): dict(prompt_tokens=n, prefill_tps=100) for n in (512, 1024, 2048, 4096)},
            concurrency={str(n): dict(users=n, total_tokens=256*n, agg_tps=100, avg_ttft_ms=100) for n in (1, 4)},
            prefix_cache=dict(turn2_cached_tokens=30, turn2_ttft_ms=50, speedup_x=2))
        self.files = {b.effort.path("low"): self.protocol, "scripts/eval_broad.py": self.grader}
        for filename, field in (("speed", "speed"), ("eval", "quality")):
            path = "bench/results/runs/muse2-low/" + filename + ".json"
            raw = json.dumps(self.speed if field == "speed" else self.evaluation).encode()
            self.files[path] = raw
            _, record = (b.speed_json(raw, self.build, ready=True, effort_level="low", telemetry=True)
                         if field == "speed" else b.eval_log(raw, self.build))
            record["source"]["artifact"] = path
            self.variant[field] = record
        del self.variant["speed"]["context_sweep"], self.variant["speed"]["rust_request"]

    def load(self):
        with patch.dict(b.effort.DIGESTS, low=self.digest), patch.object(
                b, "engine_file", lambda path, rev: self.files.get(path, b"harness")):
            b.validate(self.report)
            b.verify_artifacts(self.report, self.build)
            return b.compile_catalog(self.report, self.catalog, self.build)

    def test_local_solve_time_must_match_hashed_eval(self):
        self.variant["quality"]["solve_time"] = solve_times()
        with self.assertRaisesRegex(ValueError, "Unverified solve_time"):
            self.load()
        del self.variant["quality"]["solve_time"]
        self.evaluation["solve_time"] = solve_times(5000)
        source = self.variant["quality"]["source"]
        raw = json.dumps(self.evaluation).encode()
        self.files[source["artifact"]] = raw
        source["sha256"] = hashlib.sha256(raw).hexdigest()
        result = self.load()["variants"]["muse2-low"]
        self.assertAlmostEqual(result["solveTime"]["score"], 100 / 1.5)
        self.variant["quality"]["solve_time"] = solve_times()
        with self.assertRaisesRegex(ValueError, "solve_time"):
            self.load()

    def test_v12_requires_live_measurements(self):
        self.check_timed_protocol("1.2", b.effort.V12_DIGESTS, b.effort.V12_REVISION, "V12_HARNESS_SHA256", .6)

    def test_v13_pins_corrected_grader_and_requires_live_measurements(self):
        self.assertNotEqual(b.effort.V13_REVISION, b.effort.V12_REVISION)
        self.assertNotEqual(b.effort.V13_HARNESS_SHA256, b.effort.V12_HARNESS_SHA256)
        self.check_timed_protocol("1.3", b.effort.V13_DIGESTS, b.effort.V13_REVISION, "V13_HARNESS_SHA256", 1.0)

    def test_v14_pins_math_guard_and_requires_live_measurements(self):
        self.assertNotEqual(b.effort.V14_HARNESS_SHA256, b.effort.V13_HARNESS_SHA256)
        self.check_timed_protocol("1.4", b.effort.V14_DIGESTS, b.effort.V14_REVISION, "V14_HARNESS_SHA256", 1.0)

    def test_v15_pins_and_requires_live_measurements(self):
        self.assertNotEqual(b.effort.V15_HARNESS_SHA256, b.effort.V14_HARNESS_SHA256)
        self.check_timed_protocol("1.5", b.effort.V15_DIGESTS, b.effort.V15_REVISION, "V15_HARNESS_SHA256", 1.0)

    def test_v16_pins_and_requires_live_measurements(self):
        self.assertNotEqual(b.effort.V16_HARNESS_SHA256, b.effort.V15_HARNESS_SHA256)
        self.check_timed_protocol("1.6", b.effort.V16_DIGESTS, b.effort.V16_REVISION, "V16_HARNESS_SHA256", 1.0)

    def test_deep4_ring_reference_override_allowed_and_stripped_when_tuning(self):
        self.report["references"]["deep4-ring"] = self.report["references"]["muse"]
        b.validate(self.report)
        published = json.loads(public_content("benchmarks/v1.json", json.dumps(self.report)))
        self.assertNotIn("deep4-ring", published["references"])
        with patch.dict(self.report["references"], unknown=self.report["references"]["muse"]), \
                self.assertRaisesRegex(ValueError, "Unknown model reference"):
            b.validate(self.report)

    def check_timed_protocol(self, release, pins, revision, harness_field, temperature):
        self.assertEqual(set(pins), set(b.effort.DIGESTS))
        prefix = "quality_v" + release.replace(".", "_") + "_protocol"
        for level, digest in pins.items():
            self.assertEqual(b.effort.version(level, digest), release)
            self.assertEqual(b.grader_revision(level, digest), revision)
            suffix = "" if level == "none" else "_" + level
            self.assertEqual(b.effort.path(level, release), f"bench/results/{prefix}{suffix}.json")
            self.assertIsNone(b.effort.version("low" if level == "none" else "none", digest))
        # The first two timed releases share an internal protocol label.
        label = {"1.2": "quality_v1_2", "1.3": "quality_v1_2", "1.4": "quality_v1_4",
                 "1.5": "quality_v1_5", "1.6": "quality_v1_6"}[release]
        ver = "1.6" if release == "1.6" else "1.1"
        manifest = dict(json.loads(self.protocol), version=ver, protocol=label)
        manifest["decoding"].update(temperature=temperature, top_p=.95, max_tokens=dict.fromkeys(self.ids, 16384))
        protocol = json.dumps(manifest).encode()
        digest = hashlib.sha256(protocol).hexdigest()
        path = b.effort.path("low", release)
        self.files[path] = protocol
        self.evaluation["index_v1"]["protocol_sha256"] = digest
        self.variant["quality"]["index_v1"]["protocol_sha256"] = digest
        self.evaluation.update(protocol_sha256=digest, truncated_count=dict.fromkeys(self.ids, 0),
            token_usage=dict(requests=240, reported=240, input_tokens=42000,
                             output_tokens=500000, max_input_tokens=900))
        with patch.dict(pins, low=digest), patch.object(
                b.effort, harness_field, hashlib.sha256(self.grader).hexdigest()):
            with self.assertRaisesRegex(ValueError, "requires solve_time"):
                b.eval_log(json.dumps(self.evaluation).encode())
            self.evaluation["solve_time"] = solve_times()
            for field in ("truncated_count", "token_usage", "reasoning_usage", "protocol_sha256"):
                with self.subTest(field=field), patch.dict(self.evaluation, {field: None}), self.assertRaises(ValueError):
                    b.eval_log(json.dumps(self.evaluation).encode())
            source = self.variant["quality"]["source"]
            raw = json.dumps(self.evaluation).encode()
            source["sha256"] = hashlib.sha256(raw).hexdigest()
            self.files[source["artifact"]] = raw
            result = self.load()["variants"]["muse2-low"]
            self.assertEqual(result["solveTime"]["score"], 50)
            self.assertEqual(result["truncatedCount"], dict.fromkeys(self.ids, 0))
            self.assertEqual(result["qualityV1"]["version"], release)
            refs = {r["label"]: r["url"] for r in result["references"]}
            self.assertIn(revision, refs["FIRE grader"])
            self.assertTrue(refs["Quality protocol"].endswith(path))
            with patch.dict(self.variant["quality"]), self.assertRaisesRegex(ValueError, "requires solve_time"):
                del self.variant["quality"]["solve_time"]
                b.compile_catalog(self.report, self.catalog, self.build)
            with patch.object(b.effort, harness_field, "0"*64), self.assertRaisesRegex(ValueError, "grader"):
                self.load()
            self.files[path] += b" "
            with self.assertRaisesRegex(ValueError, "checksum"):
                self.load()

    def test_v11_requires_verified_telemetry_and_separate_grader(self):
        protocol = json.dumps(dict(json.loads(self.protocol), version="1.1")).encode()
        digest = hashlib.sha256(protocol).hexdigest()
        self.files[b.effort.path("low", "1.1")] = protocol
        self.evaluation["index_v1"]["protocol_sha256"] = digest
        self.evaluation.update(protocol_sha256=digest, truncated_count=dict.fromkeys(self.ids, 2),
            token_usage=dict(requests=240, reported=240, input_tokens=42000,
                             output_tokens=500000, max_input_tokens=900))
        self.variant["quality"]["index_v1"]["protocol_sha256"] = digest
        def load():
            source = self.variant["quality"]["source"]
            raw = json.dumps(self.evaluation).encode()
            source["sha256"] = hashlib.sha256(raw).hexdigest()
            self.files[source["artifact"]] = raw
            with patch.dict(b.effort.V11_DIGESTS, low=digest), patch.object(
                    b.effort, "V11_HARNESS_SHA256", hashlib.sha256(self.grader).hexdigest()):
                return self.load()["variants"]["muse2-low"]
        run = load()
        self.assertEqual(run["qualityV1"]["version"], "1.1")
        self.assertEqual(run["truncatedCount"], dict.fromkeys(self.ids, 2))
        refs = {r["label"]:r["url"] for r in run["references"]}
        self.assertIn(b.effort.V11_REVISION, refs["FIRE grader"])
        self.assertTrue(refs["Quality protocol"].endswith("quality_v1_1_protocol_low.json"))
        with patch.dict(self.variant["quality"]["truncated_count"], gpqa=5), self.assertRaisesRegex(
                ValueError, "truncated_count"):
            load()
        for change in (dict(protocol_sha256=self.digest), dict(reasoning_effort="none"),
                       dict(truncated_count=None), dict(token_usage=None), dict(reasoning_usage=None)):
            with patch.dict(self.evaluation, change), self.assertRaises(ValueError):
                load()
        for field, change in (("truncated_count", dict(gpqa=61)), ("truncated_count", dict(gpqa=True)),
                              ("truncated_count", dict(extra=0)), ("token_usage", dict(reported=239)),
                              ("token_usage", dict(output_tokens=240*16384+1))):
            with patch.dict(self.evaluation[field], change), self.assertRaises(ValueError):
                load()
        self.files[b.effort.path("low", "1.1")] += b" "
        with self.assertRaisesRegex(ValueError, "checksum"):
            load()

    def test_v11_off_combined_limit_and_effort_pins(self):
        for level, digest in b.effort.V11_DIGESTS.items():
            self.assertEqual(b.effort.version(level, digest), "1.1")
            self.assertEqual(b.effort.version(level, b.effort.DIGESTS[level]), "1")
            self.assertIsNone(b.effort.version("low" if level == "none" else "none", digest))
        digest = b.effort.V11_DIGESTS["none"]
        self.evaluation["index_v1"]["protocol_sha256"] = digest
        self.evaluation.update(protocol_sha256=digest, reasoning_effort="none",
            truncated_count=dict.fromkeys(self.ids, 0), token_usage=dict(requests=240, reported=240,
            input_tokens=24000, output_tokens=4096*240, max_input_tokens=100))
        b.eval_log(json.dumps(self.evaluation).encode())
        self.evaluation["token_usage"]["output_tokens"] += 1
        with self.assertRaisesRegex(ValueError, "token totals"):
            b.eval_log(json.dumps(self.evaluation).encode())

    def test_independent_profile_with_zero_observed_thinking(self):
        catalog = self.load()
        self.assertFalse(catalog["benchmarks"])
        run = catalog["variants"]["muse2-low"]
        self.assertEqual((run["profile"], run["reasoningEffort"]), ("muse2", "low"))
        self.assertEqual(run["reasoningUsage"]["total_tokens"], 0)
        self.assertNotIn("teamV2", run)
        self.assertEqual(run["inputSizes"]["8192"]["fresh"]["reasoningTokens"], 0)
        published = json.loads(public_content("data/catalog.json", json.dumps(catalog)))
        self.assertIn("peer", published["install"])
        self.assertEqual(set(published["models"]), {"muse"})
        picks = [pick for tier in published["tiers"] for pick in tier["picks"]]
        self.assertEqual([pick["result"] for pick in picks], [{"switch": "muse2"}])
        report = json.loads(public_content("benchmarks/v1.json", json.dumps(self.report)))
        self.assertEqual(list(report["variants"]), ["muse2-low"])
        self.assertIn("muse", report["references"])

    def test_explicit_defaults_unique_per_profile(self):
        self.variant["is_default"] = True
        self.assertTrue(self.load()["variants"]["muse2-low"]["isDefault"])
        with patch.dict(self.report["variants"]["muse2-high"], is_default=True), self.assertRaisesRegex(
                ValueError, "Multiple default"):
            self.load()
        with patch.dict(self.variant, is_default=1), self.assertRaisesRegex(ValueError, "is_default"):
            self.load()

    def test_no_cross_effort_or_duplicate_evidence(self):
        for change in (dict(reasoning_effort="none"), dict(reasoning_effort="medium"),
                       dict(reasoning_effort="automatic"), dict(profile="muse4")):
            with patch.dict(self.variant, change), self.assertRaises(ValueError):
                self.load()
        with patch.dict(self.report["variants"], duplicate=self.variant), self.assertRaises(ValueError):
            self.load()
        with patch.dict(self.variant["quality"]["source"], artifact="bench/results/runs/muse2/eval.json"):
            with self.assertRaisesRegex(ValueError, "Wrong profile artifact"):
                self.load()

    def test_reports_exact_trial_missing_telemetry(self):
        del self.speed["context_sweep"]["sizes"]["8192"]["followup"][2]["reasoning_tokens"]
        with self.assertRaisesRegex(ValueError, "muse2: 8192 followup trial 3: .*reasoning tokens"):
            b.speed_json(json.dumps(self.speed).encode(), ready=True, effort_level="low", telemetry=True)

    def test_nested_timing_and_digest_mismatch(self):
        for obj, change in ((self.speed, dict(reasoning_effort="none")),
                            (self.speed["context_sweep"], dict(reasoning_effort="medium")),
                            (self.speed["workloads"]["code_rust"], dict(reasoning_tokens=None)),
                            (self.speed["context_sweep"]["sizes"]["8192"]["fresh"][1], dict(reasoning_tokens=-1))):
            with patch.dict(obj, change), self.assertRaises(ValueError):
                b.speed_json(json.dumps(self.speed).encode(), ready=True, effort_level="low", telemetry=True)
        self.files[b.effort.path("low")] += b" "
        with self.assertRaisesRegex(ValueError, "checksum"):
            self.load()

    def test_usage_bounds(self):
        for change in [dict(requests=241), dict(reported=239), dict(max_tokens=1), dict(nonzero=1),
                       dict(total_tokens=True), dict(nonzero=2, max_tokens=6, total_tokens=6),
                       dict(nonzero=2, max_tokens=6, total_tokens=13)]:
            with patch.dict(self.evaluation["reasoning_usage"], change), self.assertRaises(ValueError):
                b.effort.usage(self.evaluation, "low")

    def test_variant_max_seq_recipe_and_bounds(self):
        # Variant with larger max_seq passes above 36,864 without changing base model args.
        self.speed["max_seq"] = 69632
        self.speed["context_sweep"]["max_seq"] = 69632
        long_trial = self.speed["context_sweep"]["sizes"]["32768"]["followup"][0]
        long_trial.update(prompt_tokens=34825, completion_tokens=2902, reasoning_tokens=8619,
                          ttft_ms=5000, total_ms=34010, decode_tps=100.0)
        raw = json.dumps(self.speed).encode()
        path = self.variant["speed"]["source"]["artifact"]
        self.files[path] = raw
        _, record = b.speed_json(raw, self.build, ready=True, effort_level="low", telemetry=True)
        record["source"]["artifact"] = path
        del record["context_sweep"], record["rust_request"], record["max_seq"]
        self.variant["speed"] = record
        compiled = self.load()
        self.assertEqual(compiled["variants"]["muse2-low"]["maxSeq"], 69632)
        self.assertIn("--max-seq 36864", compiled["models"]["muse"]["args"])
        self.assertIn("--max-seq 36864", compiled["models"]["deep"]["args"])
        # Exceeding variant max_seq still fails.
        long_trial["reasoning_tokens"] = 69633 - 34825 - 2902
        raw_over = json.dumps(self.speed).encode()
        self.files[path] = raw_over
        self.variant["speed"]["source"]["sha256"] = hashlib.sha256(raw_over).hexdigest()
        del self.variant["speed"]["context_sweep"], self.variant["speed"]["rust_request"], self.variant["speed"]["max_seq"]
        with self.assertRaisesRegex(ValueError, "exceeds recipe context"):
            self.load()
        # Mismatched speed vs context_sweep max_seq is rejected.
        long_trial["reasoning_tokens"] = 8619
        self.speed["context_sweep"]["max_seq"] = 49152
        with self.assertRaisesRegex(ValueError, "max_seq differ"):
            b.speed_json(json.dumps(self.speed).encode(), self.build, ready=True, effort_level="low", telemetry=True)
        # Same max_seq as model default (36864) omits redundant maxSeq.
        self.speed["max_seq"] = self.speed["context_sweep"]["max_seq"] = 36864
        long_trial.update(prompt_tokens=33068, completion_tokens=256, reasoning_tokens=0,
                          ttft_ms=200, total_ms=2750, decode_tps=100.0)
        raw_default = json.dumps(self.speed).encode()
        self.files[path] = raw_default
        self.variant["speed"]["source"]["sha256"] = hashlib.sha256(raw_default).hexdigest()
        for f in ("context_sweep", "rust_request", "max_seq"):
            self.variant["speed"].pop(f, None)
        self.assertNotIn("maxSeq", self.load()["variants"]["muse2-low"])


class Stage3ShortAndCut(unittest.TestCase):
    """Exercise Stage 3 short-answer and cut rules against all four normative cases."""

    def make_trial(self, prompt_tokens, visible, eff_tps, *, ttft_ms=500.0, reasoning=100,
                   cached=0, finish_reason="stop", cut=False, seed=1101, pid="t1"):
        if visible == 0:
            return dict(prompt_id=pid, prompt_tokens=prompt_tokens, cached_prefix_tokens=cached,
                        completion_tokens=0, reasoning_tokens=reasoning, ttft_ms=None,
                        decode_tps=None, total_ms=4000.0, finish_reason=finish_reason, cut=cut, seed=seed)
        total_ms = round(1000.0 * visible / eff_tps, 4)
        decode_tps = round((visible - 1) * 1000.0 / (total_ms - ttft_ms), 2) if visible > 1 else None
        return dict(prompt_id=pid, prompt_tokens=prompt_tokens, cached_prefix_tokens=cached,
                    completion_tokens=visible, reasoning_tokens=reasoning, ttft_ms=ttft_ms,
                    decode_tps=decode_tps, total_ms=total_ms, finish_reason=finish_reason, cut=cut, seed=seed)

    def make_speed(self, fresh_8k, *, followup_8k=None, rust_override=None, short_3a=None, short_3b=None,
                   avg_decode_tps=80.0, prefix_cut=False):
        mode = "ds1214-tp4-switch-dspark"
        settings = dict(model=b.SERVER_MODELS["deep"], topology="switch", reasoning_effort="enabled")
        base_w = dict(prompt_tokens=100, completion_tokens=200, reasoning_tokens=100, ttft_ms=200.0,
                      total_ms=2190.0, decode_tps=100.0, finish_reason="stop", cut=False, seed=101,
                      timings=dict(mode=mode))
        workloads = {k: dict(base_w, seed=100 + i) for i, k in enumerate(b.WORKLOADS)}
        if rust_override:
            workloads["code_rust"].update(rust_override)
        ok_fresh = lambda s: [self.make_trial(int(s), 200, 40.0 + i * 5, seed=1000 + i, pid=f"{s}-f-{i}") for i in range(3)]
        ok_follow = lambda s: [self.make_trial(int(s) + 300, 200, 40.0 + i * 5, cached=int(s),
                                               seed=2000 + i, pid=f"{s}-u-{i}") for i in range(3)]
        sizes = {s: {"fresh": ok_fresh(s), "followup": ok_follow(s)} for s in b.CONTEXT_SIZES}
        sizes["8192"]["fresh"] = fresh_8k
        if followup_8k is not None:
            sizes["8192"]["followup"] = followup_8k
        cs = dict(**settings, setup="deep4-switch", engine_revision="e"*40, output_budget=256,
                  max_seq=69632, sizes=sizes)
        if short_3b is not None:
            cs["short_answer_count"] = short_3b
        prefix = dict(turn2_cached_tokens=1000, turn2_ttft_ms=None if prefix_cut else 50.0,
                      speedup_x=None if prefix_cut else 2.0, turn2_cut=prefix_cut)
        data = dict(**settings, max_seq=69632, avg_decode_tps=avg_decode_tps, workloads=workloads,
                    prefill={str(n): dict(prompt_tokens=n, prefill_tps=100.0) for n in (512, 1024, 2048, 4096)},
                    concurrency={str(n): dict(users=n, total_tokens=256*n, agg_tps=100.0, avg_ttft_ms=100.0) for n in (1, 4)},
                    prefix_cache=prefix, context_sweep=cs)
        if short_3a is not None:
            data["short_answer_count"] = short_3a
        return data

    def test_example1_three_complete_rows_and_80_token_boundary(self):
        # Example 1: three complete rows at 80+ visible tokens (rates 30/40/50), count absent.
        fresh = [
            self.make_trial(8192, 80, 30.0, seed=1101, pid="r1"),
            self.make_trial(8192, 200, 40.0, seed=1102, pid="r2"),
            self.make_trial(8192, 256, 50.0, seed=1103, pid="r3"),
        ]
        data = self.make_speed(fresh)
        _, parsed = b.speed_json(json.dumps(data).encode(), "e"*40, ready=True, effort_level="enabled", telemetry=True)
        arm = b.sweep_summary(parsed["context_sweep"]["sizes"], "enabled")["8192"]["fresh"]
        self.assertAlmostEqual(arm["effectiveTps"], 40.0, places=4)
        self.assertEqual(arm["soloScore"], b.solo_score(40.0))
        self.assertNotIn("cuts", arm)
        self.assertNotIn("shorts", arm)
        self.assertNotIn("trials", arm)

    def test_example2_one_79_token_short_in_context_and_stage3a(self):
        # Example 2: one 79-token natural stop (even with fast partial rate 90 tok/s) + two complete at 40/50 tok/s,
        # and the same 79-token short stop in a Stage 3a workload.
        fresh = [
            self.make_trial(8192, 79, 90.0, ttft_ms=100.0, reasoning=101, seed=1101, pid="r1"),
            self.make_trial(8192, 200, 40.0, ttft_ms=800.0, seed=1102, pid="r2"),
            self.make_trial(8192, 250, 50.0, ttft_ms=400.0, seed=1103, pid="r3"),
        ]
        short_rust = dict(completion_tokens=79, reasoning_tokens=101, ttft_ms=100.0, total_ms=900.0,
                          decode_tps=97.5, finish_reason="stop", cut=False, seed=102)
        data = self.make_speed(fresh, rust_override=short_rust, short_3a=1, short_3b=1, avg_decode_tps=None)
        _, parsed = b.speed_json(json.dumps(data).encode(), "e"*40, ready=True, effort_level="enabled", telemetry=True)
        arm = b.sweep_summary(parsed["context_sweep"]["sizes"], "enabled")["8192"]["fresh"]
        self.assertEqual((arm["cuts"], arm["shorts"]), (0, 1))
        self.assertAlmostEqual(arm["effectiveTps"], 40.0, places=4)
        self.assertEqual(arm["soloScore"], b.solo_score(40.0))
        self.assertEqual(arm["firstTokenMs"], 800.0)
        self.assertEqual(arm["actualMs"], 5000.0)
        self.assertEqual([t["status"] for t in arm["trials"]], ["short", "complete", "complete"])
        self.assertIsNone(arm["trials"][0]["effectiveTps"])
        self.assertIn("code_rust", parsed["workload_issues"])
        self.assertEqual(parsed["workload_issues"]["code_rust"]["status"], "short")
        # Missing or wrong short_answer_count is rejected, as is non-null avg_decode_tps.
        for bad in (dict(short_answer_count=0), dict(avg_decode_tps=80.0)):
            with patch.dict(data, bad), self.assertRaises(ValueError):
                b.speed_json(json.dumps(data).encode(), "e"*40, ready=True, effort_level="enabled", telemetry=True)

    def test_example3_zero_visible_short_plus_cut_is_unmeasurable(self):
        # Example 3: one zero-visible natural stop, one cut, and one complete row -> unmeasurable.
        fresh = [
            self.make_trial(8192, 0, 0.0, reasoning=200, seed=1101, pid="r1"),
            self.make_trial(8192, 50, 20.0, finish_reason="length", cut=True, seed=1102, pid="r2"),
            self.make_trial(8192, 200, 40.0, seed=1103, pid="r3"),
        ]
        data = self.make_speed(fresh, short_3b=1)
        _, parsed = b.speed_json(json.dumps(data).encode(), "e"*40, ready=True, effort_level="enabled", telemetry=True)
        summary = b.sweep_summary(parsed["context_sweep"]["sizes"], "enabled")
        arm = summary["8192"]["fresh"]
        self.assertEqual((arm["cuts"], arm["shorts"], arm["measurable"]), (1, 1, False))
        self.assertIsNone(arm["effectiveTps"])
        self.assertIsNone(arm["soloScore"])
        self.assertIsNone(arm["actualMs"])
        self.assertIsNone(arm["firstTokenMs"])
        self.assertIsNone(arm["decode"])
        self.assertEqual([t["status"] for t in arm["trials"]], ["short", "cut", "complete"])
        self.assertIsNone(arm["trials"][0]["firstTokenMs"])
        self.assertIsNone(arm["trials"][0]["decode"])
        # Other fresh sizes remain measurable.
        self.assertIsNotNone(summary["1024"]["fresh"]["soloScore"])
        self.assertIsNotNone(summary["32768"]["fresh"]["soloScore"])

    def test_example4_single_cut_without_short_takes_worse_complete(self):
        # Remark 1: single cut (even with <80 visible tokens, remains cut) + two complete rows -> worse complete counts.
        fresh = [
            self.make_trial(8192, 40, 120.0, ttft_ms=100.0, finish_reason="length", cut=True, seed=1101, pid="r1"),
            self.make_trial(8192, 200, 40.0, ttft_ms=900.0, seed=1102, pid="r2"),
            self.make_trial(8192, 250, 50.0, ttft_ms=400.0, seed=1103, pid="r3"),
        ]
        # Unmeasurable follow-up arm must not suppress the fresh score.
        followup = [
            self.make_trial(8500, 40, 20.0, cached=8192, finish_reason="length", cut=True, seed=2101, pid="u1"),
            self.make_trial(8500, 0, 0.0, cached=8192, finish_reason="stop", cut=False, seed=2102, pid="u2"),
            self.make_trial(8500, 200, 45.0, cached=8192, seed=2103, pid="u3"),
        ]
        data = self.make_speed(fresh, followup_8k=followup, short_3b=1, prefix_cut=True)
        _, parsed = b.speed_json(json.dumps(data).encode(), "e"*40, ready=True, effort_level="enabled", telemetry=True)
        summary = b.sweep_summary(parsed["context_sweep"]["sizes"], "enabled")["8192"]
        self.assertEqual((summary["fresh"]["cuts"], summary["fresh"]["shorts"]), (1, 0))
        self.assertAlmostEqual(summary["fresh"]["effectiveTps"], 40.0, places=4)
        self.assertEqual(summary["fresh"]["soloScore"], b.solo_score(40.0))
        self.assertEqual(summary["fresh"]["firstTokenMs"], 900.0)
        self.assertEqual(summary["followup"]["measurable"], False)
        self.assertIsNone(summary["followup"]["soloScore"])
        self.assertIsNone(parsed["prefix_gain"])

    def test_thinking_off_rejects_short_answer_count(self):
        report = json.loads(b.REPORT.read_text())
        raw = dict(model=b.SERVER_MODELS["muse"], topology="local", reasoning_effort="none", short_answer_count=0,
                   workloads={k: dict(timings=dict(mode="tp1-dflash2"), completion_tokens=256, decode_tps=10) for k in b.WORKLOADS},
                   prefill={}, concurrency={}, prefix_cache=dict(turn2_cached_tokens=1, turn2_ttft_ms=1, speedup_x=1))
        with self.assertRaisesRegex(ValueError, "Thinking Off"):
            b.speed_json(json.dumps(raw).encode(), effort_level="none")


class CloudPricing(unittest.TestCase):
    def setUp(self):
        self.haiku = "claude-haiku-5-5"
        self.usage = dict(requests=240, reported=240, input_tokens=90979, output_tokens=134797,
                          max_input_tokens=1599)
        self.evaluation = dict(token_usage=self.usage, reasoning_usage=dict(
            requests=240, reported=240, nonzero=0, total_tokens=0, max_tokens=0))

    def test_standard_rates_by_exact_model(self):
        rates = {
            "claude-haiku-5-5": (.10, .50), "claude-sonnet-5-6": (2, 10),
            "claude-opus-5-6": (4, 20), "claude-fable-5-2": (8, 40),
            "gpt-6-luna": (.10, .50), "gpt-6.1-terra": (1, 5),
            "gpt-6.2-sol": (2, 10), "gpt-6.3-astra": (8, 40),
            "gemini-4-neon": (3, 15), "gemini-4-carbon": (4, 20),
        }
        for model, pair in rates.items():
            with self.subTest(model=model):
                price = cloud.api_pricing(model, self.evaluation)
                self.assertEqual((price["inputPerMillion"], price["outputPerMillion"]), pair)
                self.assertEqual(price["checkedAt"], "2026-12-25")
                self.assertTrue(price["source"].startswith("https://"))
        self.assertIsNone(cloud.api_pricing("claude-haiku-5-5-other", self.evaluation))

    def test_fixed_reply_size_and_measured_fire_usage(self):
        price = cloud.api_pricing(self.haiku, self.evaluation)
        for size, cost in (("short", .1383), ("1024", .2304), ("8192", .9472), ("32768", 3.4048)):
            self.assertAlmostEqual(price["perThousand"][size], cost)
        self.assertAlmostEqual(price["fireUsd"], .0764964)
        self.evaluation["reasoning_usage"].update(nonzero=2, total_tokens=1000, max_tokens=600)
        thinking = cloud.api_pricing(self.haiku, self.evaluation)
        self.assertAlmostEqual(thinking["fireUsd"], .0769964)
        self.assertEqual(price["perThousand"], thinking["perThousand"])

    def test_incomplete_usage_omits_only_fire_price(self):
        for usage in (None, {}, dict(self.usage, reported=239), dict(self.usage, requests=241),
                      dict(self.usage, output_tokens=True), dict(self.usage, input_tokens=-1),
                      dict(self.usage, max_input_tokens=100), dict(self.usage, max_input_tokens=92000)):
            with self.subTest(usage=usage):
                price = cloud.api_pricing(self.haiku, dict(self.evaluation, token_usage=usage))
                self.assertNotIn("fireUsd", price)
                self.assertAlmostEqual(price["perThousand"]["1024"], .2304)

    def test_fire_requires_one_known_pricing_tier(self):
        for model, limit in ((self.haiku, 100000), ("gemini-4-carbon", 1000000)):
            with self.subTest(model=model):
                self.usage.update(input_tokens=limit + 400000, max_input_tokens=limit)
                self.assertIn("fireUsd", cloud.api_pricing(model, self.evaluation))
                self.usage["max_input_tokens"] += 1
                self.assertNotIn("fireUsd", cloud.api_pricing(model, self.evaluation))

    def test_codex_instructions_excluded_from_fire_estimates(self):
        self.usage.update(input_tokens=1690000, max_input_tokens=8599)
        for model in cloud.MODELS["OpenAI"]:
            with self.subTest(model=model):
                price = cloud.api_pricing(model, self.evaluation)
                self.assertFalse({"fireUsd", "fireInput", "fireVisible"} & price.keys())
                self.assertGreater(price["perThousand"]["8192"], 0)


class CloudReferences(unittest.TestCase):
    def setUp(self):
        # Offline synthetic artifacts. No external model requests or hosted test data.
        self.client = dict(reasoning_effort="none", model_id="gemini-4-carbon", access_path="subscription-cli",
                           tools_enabled=False, web_search_enabled=False, measured_at="2026-12-24T19:00:00Z")
        self.entry = dict(self.client, status="ready", provider="Google", display_name="Carbon")
        self.grader = b"fixture"
        self.ids = {key: hashlib.sha256(key.encode()).hexdigest() for key in b.QUALITY_V1}
        self.protocol = json.dumps({"decoding": {"reasoning_effort": "none"}, "harness_sha256": hashlib.sha256(self.grader).hexdigest(),
                                    "scoring": {"weights": dict.fromkeys(self.ids, .25)},
                                    "suites": {k: dict(total=60, task_ids_sha256=v) for k, v in self.ids.items()}}).encode()
        self.digest = hashlib.sha256(self.protocol).hexdigest()
        self.entry["protocol_sha256"] = self.digest
        self.evaluation = dict(self.client, scores={k: [30, 60] for k in self.ids},
                               measured_at="2026-12-23T12:00:00Z", task_ids_sha256=self.ids,
                               protocol_sha256=self.digest, reasoning_usage=dict(
                                   requests=240, reported=240, nonzero=0, total_tokens=0, max_tokens=0))
        trials = [dict(prompt_id=str(i), prompt_tokens=8192, completion_tokens=256, ttft_ms=i,
                       delivery="streamed", token_source="provider", reasoning_tokens=0,
                       decode_tps=50, total_ms=5100+i) for i in (300, 100, 200)]
        self.speed = dict(self.client, output_budget=256, sizes={"8192": {"fresh": trials}})

    def read(self, path, revision):
        if path == cloud.REGISTRY:
            entry = dict(self.entry)
            for name, obj in (("eval", self.evaluation), ("speed", self.speed)):
                entry.setdefault(name + "_sha256", hashlib.sha256(json.dumps(obj).encode()).hexdigest())
            return json.dumps(dict(version=1, protocol_sha256=self.digest,
                                   models={"carbon": entry, "other": {"status": "tuning"}})).encode()
        return {b.PROTOCOL_PATH: self.protocol, "scripts/eval_broad.py": self.grader,
                "bench/results/runs/cloud/carbon/eval.json": json.dumps(self.evaluation).encode(),
                "bench/results/runs/cloud/carbon/speed.json": json.dumps(self.speed).encode()}[path]

    def load(self, previous=None):
        with patch.dict(b.effort.DIGESTS, none=self.digest), patch.object(cloud, "engine_file", self.read):
            return cloud_update("a"*40, previous)

    def test_cloud_solve_time_pins_clock_to_provider(self):
        for provider, model, clock in (("Anthropic", "claude-haiku-5-5", "claude_launch_to_exit"),
                                       ("OpenAI", "gpt-6-luna", "codex_turn_to_exit")):
            self.entry["provider"] = provider
            for item in (self.entry, self.evaluation, self.speed):
                item["model_id"] = model
            self.evaluation["solve_time"] = dict(solve_times(3560, clock), median_ms=2400, p90_ms=6700)
            snapshot, error = self.load()
            self.assertIsNone(error)
            self.assertAlmostEqual(snapshot["models"][0]["solveTime"]["score"], 1000 / 14.55)
            self.evaluation["solve_time"] = solve_times()
            self.assertIn("clock", self.load()[1])
            self.evaluation["solve_time"] = None
            self.assertIn("solve_time", self.load()[1])

    def test_cloud_scores_and_dates(self):
        self.evaluation["private_text"] = "never export this"
        self.speed["sizes"]["8192"]["fresh"][0]["private_text"] = "never export this"
        snapshot, error = self.load()
        self.assertIsNone(error)
        item, = snapshot["models"]
        self.assertEqual(item["qualityV1"]["score"], 50)
        self.assertEqual(item["testSummary"]["total"], 240)
        self.assertEqual(item["speedAt"], self.speed["measured_at"])
        self.assertEqual(item["qualityAt"], self.evaluation["measured_at"])
        self.assertIs(item["isDefault"], False)
        self.assertIsNone(item["contextLimit"])
        self.assertIsNone(item["contextSource"])
        self.assertEqual(item["hashes"], {
            "eval": hashlib.sha256(json.dumps(self.evaluation).encode()).hexdigest(),
            "speed": hashlib.sha256(json.dumps(self.speed).encode()).hexdigest(),
            "protocol": self.digest})
        trials = [dict(firstTokenMs=i, replyMs=5100+i, actualMs=5100+i, decode=50, promptTokens=8192,
                       completionTokens=256, reasoningTokens=0, effectiveTps=256000/(5100+i)) for i in (300, 100, 200)]
        self.assertEqual(item["timings"], {"8192": dict(trials[2], trials=trials, delivery="streamed", soloScore=49.1)})
        self.assertAlmostEqual(item["apiPricing"]["perThousand"]["8192"], 37.888)
        self.assertNotIn("fireUsd", item["apiPricing"])
        self.assertNotIn("private_text", str(snapshot))
        self.assertNotIn("launch", item)

    def test_cloud_default_and_context_provenance(self):
        source = "https://ai.google.dev/gemini-api/docs/models#context"
        self.entry.update(is_default=True, context_limit=1000000, context_source_url=source)
        snapshot, error = self.load()
        self.assertIsNone(error)
        item, = snapshot["models"]
        self.assertIs(item["isDefault"], True)
        self.assertEqual(item["contextLimit"], 1000000)
        self.assertEqual(item["contextSource"], source)
        for field in ("context_limit", "context_source_url"):
            with self.subTest(missing=field), patch.dict(self.entry):
                del self.entry[field]
                self.assertIn("Cloud update rejected", self.load()[1])
        for field, invalid in (
                ("is_default", [None, 1, "true"]), ("context_limit", [None, True, 0, 8192.5]),
                ("context_source_url", [None, "http://ai.google.dev/docs", "https://ai.google.dev.evil.test/docs",
                                        "https://ai.google.dev@evil.test/docs", 'https://ai.google.dev/docs" onclick="',
                                        "https://platform.claude.com/docs"])):
            for value in invalid:
                with self.subTest(field=field, value=value), patch.dict(self.entry, {field: value}):
                    self.assertIn("Cloud update rejected", self.load()[1])

    def test_buffered_and_streamed_score_the_same_end_to_end_rates(self):
        trials = self.speed["sizes"]["8192"]["fresh"]
        for trial, visible, ms in zip(trials, (80, 300, 256), (1000, 1600, 1551)):
            trial.update(completion_tokens=visible, total_ms=ms,
                         decode_tps=(visible - 1) * 1000 / (ms - trial["ttft_ms"]))
        streamed = cloud.timings(self.speed)["8192"]
        self.entry.update(provider="OpenAI", display_name="Luna")
        for obj in (self.entry, self.speed, self.evaluation):
            obj["model_id"] = "gpt-6-luna"
        for trial in trials:
            trial["delivery"] = "buffered"
            del trial["ttft_ms"], trial["decode_tps"]
        snapshot, error = self.load()
        self.assertIsNone(error)
        timing = snapshot["models"][0]["timings"]["8192"]
        self.assertEqual(timing["delivery"], "buffered")
        self.assertEqual(timing["actualMs"], 1551)
        self.assertEqual([t["effectiveTps"] for t in timing["trials"]], [80, 187.5, 256000/1551])
        self.assertEqual(timing["effectiveTps"], 256000/1551)
        self.assertEqual(timing["soloScore"], 76.8)  # Prematurely rounding the rate gives 76.7.
        self.assertEqual(timing["soloScore"], streamed["soloScore"])
        for row in [timing, *timing["trials"]]:
            self.assertFalse({"firstTokenMs", "decode", "replyMs"} & row.keys())
        for field, value in (("ttft_ms", None), ("decode_tps", None), ("ttft_ms", 100), ("decode_tps", 50),
                             ("delivery", "streamed"), ("token_source", "estimated"), ("reasoning_tokens", 1),
                             ("total_ms", 0), ("total_ms", float("inf")), ("completion_tokens", 79)):
            with self.subTest(field=field, value=value), patch.dict(trials[1], {field: value}):
                with self.assertRaises(ValueError):
                    cloud.timings(self.speed)
        for trial in trials:
            trial["prompt_tokens"] = 1024
        self.speed["sizes"] = {"1024": {"fresh": trials}}
        with self.assertRaisesRegex(ValueError, "Codex client overhead"):
            cloud.timings(self.speed)

    def test_diagnostics_never_become_chart_points(self):
        self.entry.update(status="tuning", observations_sha256="c"*64)
        self.speed.clear()
        snapshot, error = self.load()
        self.assertIsNone(error)
        self.assertEqual(snapshot["models"], [])

    def test_cloud_standardizes_each_stream_before_taking_median(self):
        self.speed["max_tokens"] = 512
        trials = self.speed["sizes"]["8192"]["fresh"]
        for trial, visible, rate, reason in zip(trials, (80, 300, 256), (100, 50, 25), ("stop", "end_turn", "length")):
            trial.update(completion_tokens=visible, decode_tps=rate, finish_reason=reason,
                         total_ms=trial["ttft_ms"] + (visible - 1) * 1000 / rate)
        snapshot, error = self.load()
        self.assertIsNone(error)
        timing = snapshot["models"][0]["timings"]["8192"]
        self.assertEqual([t["replyMs"] for t in timing["trials"]], [2850, 5200, 10400])
        self.assertEqual([t["actualMs"] for t in timing["trials"]], [1090, 6080, 10400])
        self.assertEqual(timing["actualMs"], 6080)
        self.assertEqual(timing["effectiveTps"], 300000/6080)  # Median of trial rates, not median length/time.
        self.assertEqual(timing["replyMs"], 5200)
        self.assertNotEqual(timing["replyMs"], timing["firstTokenMs"] + 255000 / timing["decode"])
        self.assertEqual(timing["completionTokens"], 256)
        del self.speed["max_tokens"]
        self.assertEqual(cloud.timings(self.speed)["8192"], timing)

    def test_cloud_uses_unrounded_stream_time_and_excludes_thinking_from_length(self):
        self.speed["reasoning_effort"] = "low"
        for trial, thinking in zip(self.speed["sizes"]["8192"]["fresh"], (7, 0, 111)):
            trial.update(completion_tokens=110, reasoning_tokens=thinking, finish_reason="max_tokens",
                         total_ms=trial["ttft_ms"] + 1234, decode_tps=round(109000 / 1234, 2))
        timing = cloud.timings(self.speed, "low")["8192"]
        self.assertAlmostEqual(timing["replyMs"], 200 + 1234 * 255 / 109)
        self.assertEqual(timing["reasoningTokens"], 7)
        self.assertEqual(timing["completionTokens"], 110)
        self.assertEqual([t["reasoningTokens"] for t in timing["trials"]], [7, 0, 111])

    def test_cloud_natural_length_boundaries_and_finish_reason(self):
        trial = self.speed["sizes"]["8192"]["fresh"][0]
        trial.update(completion_tokens=79, total_ms=trial["ttft_ms"] + 78 * 20)
        with self.assertRaisesRegex(ValueError, "at least 80 visible tokens"):
            cloud.timings(self.speed)
        trial.update(completion_tokens=80, total_ms=trial["ttft_ms"] + 79 * 20)
        for limit in (0, 79, True, 256.0, None):
            with self.subTest(limit=limit), patch.dict(self.speed, max_tokens=limit), self.assertRaises(ValueError):
                cloud.timings(self.speed)
        for reason in ("error", "tool_use", "content_filter", None):
            with self.subTest(reason=reason), patch.dict(trial, finish_reason=reason), self.assertRaises(ValueError):
                cloud.timings(self.speed)
        with patch.dict(self.speed, output_budget=512), self.assertRaisesRegex(ValueError, "Wrong output budget"):
            cloud.timings(self.speed)

    def test_cloud_trial_requires_observed_stream_and_usage(self):
        trial = self.speed["sizes"]["8192"]["fresh"][1]
        for field, bad in (("delivery", "buffered"), ("token_source", "estimated"),
                           ("reasoning_tokens", 5), ("reasoning_tokens", False),
                           ("reasoning_tokens", None), ("completion_tokens", 256.0),
                           ("completion_tokens", 320), ("prompt_tokens", 8225)):
            with self.subTest(field=field, value=bad), patch.dict(trial, {field: bad}):
                with self.assertRaises(ValueError):
                    cloud.timings(self.speed)
        for field in ("delivery", "token_source", "reasoning_tokens", "ttft_ms", "decode_tps"):
            with self.subTest(missing=field), patch.dict(trial):
                del trial[field]
                self.assertIn("Cloud update rejected", self.load()[1])

    def test_cloud_off_needs_zero_complete_evidence(self):
        for obj, change in [(self.evaluation["reasoning_usage"], dict(reported=239)),
                            (self.evaluation["reasoning_usage"], dict(nonzero=1, total_tokens=5, max_tokens=5)),
                            (self.speed, dict(reasoning_effort="low")), (self.evaluation, dict(reasoning_effort="low")),
                            (self.entry, dict(reasoning_effort=None)), (self.entry, dict(protocol_sha256="a"*64))]:
            with patch.dict(obj, change):
                self.assertIn("Cloud update rejected", self.load()[1])

    def test_cloud_multiple_efforts_and_duplicate_guard(self):
        protocol = json.loads(self.protocol)
        protocol["decoding"]["reasoning_effort"] = "low"
        manifest = json.dumps(protocol).encode()
        digest = hashlib.sha256(manifest).hexdigest()
        ev = dict(self.evaluation, reasoning_effort="low", protocol_sha256=digest,
                  reasoning_usage=dict(requests=240, reported=240, nonzero=2, total_tokens=17, max_tokens=10))
        speed = deepcopy(self.speed)
        speed["reasoning_effort"] = "low"
        speed["sizes"]["8192"]["fresh"][1]["reasoning_tokens"] = 5
        extras = {b.effort.path("low"): manifest}
        registry = json.loads(self.read(cloud.REGISTRY, ""))
        entry = dict(self.entry, reasoning_effort="low", protocol_sha256=digest)
        for name, data in (("eval", ev), ("speed", speed)):
            raw = json.dumps(data).encode()
            extras["bench/results/runs/cloud/carbon-low/" + name + ".json"] = raw
            entry[name + "_sha256"] = hashlib.sha256(raw).hexdigest()
        registry["models"]["carbon-low"] = entry

        def read(path, rev):
            if path == cloud.REGISTRY:
                return json.dumps(registry).encode()
            return extras[path] if path in extras else self.read(path.replace("duplicate/", "carbon/"), rev)

        with patch.dict(b.effort.DIGESTS, none=self.digest, low=digest), patch.object(cloud, "engine_file", read):
            models = cloud.compile_cloud("a"*40)["models"]
            self.assertEqual([m["reasoningEffort"] for m in models], ["none", "low"])
            self.assertEqual(models[1]["reasoningUsage"]["total_tokens"], 17)
            entry["is_default"] = True
            self.assertEqual([m["isDefault"] for m in cloud.compile_cloud("a"*40)["models"]], [False, True])
            with patch.dict(registry["models"]["carbon"], is_default=True):
                with self.assertRaisesRegex(ValueError, "Duplicate cloud model default"):
                    cloud.compile_cloud("a"*40)
            registry["models"]["duplicate"] = registry["models"]["carbon"]
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                cloud.compile_cloud("a"*40)

    def test_cloud_input_includes_client_overhead(self):
        group = self.speed["sizes"]["8192"]
        self.speed["sizes"] = {"short": group}
        for trial in group["fresh"]:
            trial["prompt_tokens"] = 7103
        with self.assertRaisesRegex(ValueError, "wrong input length"):
            cloud.timings(self.speed)
        for trial in group["fresh"]:
            trial["prompt_tokens"] = 135
        self.assertEqual(cloud.timings(self.speed)["short"]["promptTokens"], 135)
        self.assertIn("Need a measured", self.load()[1])

    def test_reject_cloud_changes_without_replacing_verified_data(self):
        previous = {"revision": "b"*40, "models": []}
        for obj, field, value in (
                (self.entry, "eval_sha256", "0"*64), (self.entry, "provider", "OpenAI"),
                (self.entry, "measured_at", "2026-12-20T00:00:00Z"), (self.speed, "measured_at", None),
                (self.evaluation, "task_ids_sha256", {}), (self.evaluation, "protocol_sha256", "0"*64),
                (self.evaluation, "model_id", "gemini-4-neon"), (self.speed, "tools_enabled", True),
                (self.entry, "access_path", "api"), (self.evaluation, "web_search_enabled", True),
                (self.evaluation["scores"], "gpqa", [10, 58]), (self.speed["sizes"]["8192"], "fresh", []),
                (self.speed["sizes"]["8192"]["fresh"][0], "completion_tokens", 254),
                (self.speed["sizes"]["8192"]["fresh"][0], "decode_tps", 100)):
            with self.subTest(field=field), patch.dict(obj, {field: value}):
                result, error = self.load(previous)
                self.assertIs(result, previous)
                self.assertIn("Cloud update rejected", error)
        self.speed["model_version"] = "carbon-2"
        self.evaluation["model_version"] = "carbon-1"
        self.assertIn("Different cloud model versions", self.load()[1])


if __name__ == "__main__":
    unittest.main()
