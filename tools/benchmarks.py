#!/usr/bin/env python3
"""Import Fuego output into a strict public record and compile the site catalog."""
import argparse
import hashlib
import effort
from datetime import datetime
from urllib.parse import urlsplit
import json
import math
import re
import subprocess
from pathlib import Path
from statistics import NormalDist, fmean, median

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "benchmarks/v1.json"
COVERAGE = ROOT / "benchmarks/coverage.md"
CATALOG = ROOT / "data/catalog.json"
ENGINE = "repos/swenor-consulting/fuego"
RUNS = {"muse1": ("muse", 1, "local"), "muse2": ("muse", 2, "switch"),
        "muse2-ring": ("muse", 2, "ring"), "muse4": ("muse", 4, "switch"), "deep4-switch": ("deep", 4, "switch"),
        "deep4-ring": ("deep", 4, "ring")}
SERVER_MODELS = {"muse": "muse-glimmer-1.5-30b-nvfp4", "deep": "deepseek-v4.1-flash"}
WORKLOADS = {"code_rust": "Rust code", "code_python": "Python code", "chat_tech": "Technical chat",
             "json_struct": "JSON", "agentic_edit": "Agent edits"}
SUITES = {"gsm8k": "GSM8K", "humaneval": "HumanEval",
          "mmlu_pro": "MMLU-Pro", "ifeval": "IFEval", "gpqa": "GPQA", "livecodebench": "LiveCodeBench"}


QUALITY_V1 = {"mmlu_pro": "Knowledge", "gpqa": "Reasoning",
              "livecodebench": "Coding", "ifeval": "Following instructions"}
# The grading code is versioned independently of the engine binary being tested.
GRADER_REVISION = "e7a40ad717fb554795c32cce61344e148b9d5bbe"
PROTOCOL_SHA256 = effort.DIGESTS["none"]
PROTOCOL_TOTALS = dict.fromkeys(QUALITY_V1, 60)
PROTOCOL_PATH = effort.path("none")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def positive(value):
    require(type(value) in (int, float) and math.isfinite(value) and value > 0, "Invalid measurement")
    return value


def count(value):
    require(type(value) is int and value > 0, "Expected a positive count")
    return value


def evidence(raw, kind, revision=None):
    result = {"kind": kind, "sha256": hashlib.sha256(raw).hexdigest()}
    if revision:
        result["revision"] = revision
    return result


def validate_evidence(source, kinds):
    require(set(source) <= {"kind", "sha256", "revision", "artifact", "measured_at"}, "Unexpected source metadata")
    require(source["kind"] in kinds and re.fullmatch("[0-9a-f]{64}", source["sha256"]), "Invalid source")
    if "artifact" in source:
        require(re.fullmatch(r"bench/results/runs/[a-z0-9-]+(?:/[A-Za-z0-9_-]+)?/[A-Za-z0-9_.-]+", source["artifact"])
                and ".." not in source["artifact"], "Invalid artifact path")
    if "measured_at" in source:
        stamp = source["measured_at"]
        require(stamp.endswith("Z") and "T" in stamp, "Expected UTC timestamp")
        datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    if "revision" in source:
        require(re.fullmatch("[0-9a-f]{40}", source["revision"]), "Expected full Git commit")


def profile(key):
    model, sparks, topology = RUNS[key]
    return {"model": model, "sparks": sparks, "topology": topology}


def muse_profile(count, topology):
    key = "muse2-ring" if count == "2" and topology == "ring" else "muse" + count
    require(RUNS[key][2] == topology, "Missing or mismatched Muse connection")
    return key


def legacy_profile(key):
    # Older Muse CLI reports do not distinguish a direct cable from a switch.
    return {**profile(key), "topology": "unspecified"} if key == "muse2" else profile(key)


WAIT_BUDGET_MS = {"1024": 2000, "8192": 5000, "32768": 15000}
WRITING_TARGET = 10.0
CONTEXT_SIZES = frozenset(WAIT_BUDGET_MS)
MIN_DECLINE_AGENTS = 8
SHORT_ANSWER_MIN_TOKENS = 80
# Fixed half-credit points. Never normalize against the models on the page.
SOLO_REFERENCE_TPS = 50
SHARED_REFERENCE_TPS = 100
TEAM_REFERENCE_USERS = 4


def is_cut_trial(trial):
    return trial.get("cut") is True


def is_short_trial(trial, level):
    if level == "none" or is_cut_trial(trial):
        return False
    output = trial.get("output", trial.get("completion_tokens"))
    return trial.get("finish_reason") == "stop" and type(output) is int and output < SHORT_ANSWER_MIN_TOKENS


def trial_status(trial, level):
    if is_cut_trial(trial):
        return "cut"
    if is_short_trial(trial, level):
        return "short"
    return "complete"


def check_sweep(sweep, model, level="none"):
    groups = sweep["sizes"]
    require(set(sweep) == {"revision", "sizes"} and re.fullmatch("[0-9a-f]{40}", sweep["revision"]),
            "Invalid context test revision")
    require(groups and set(groups) <= CONTEXT_SIZES, "Invalid input sizes")
    for size, turns in groups.items():
        require("fresh" in turns and set(turns) <= {"fresh", "followup"}, "Unknown turn type")
        for turn, trials in turns.items():
            require(isinstance(trials, list) and len(trials) == 3, "Expected three trials")
            for i, trial in enumerate(trials):
                effort.trial(trial, level, required=False)
                require(set(trial) - {"reasoning_tokens", "cut", "finish_reason", "seed"} ==
                        {"tokens", "cached", "output", "ttft_ms", "decode_tps", "total_ms"},
                        "Invalid timing fields")
                if "cut" in trial:
                    require(type(trial["cut"]) is bool and (level != "none" or not trial["cut"]),
                            "Invalid cut flag")
                if "finish_reason" in trial:
                    require(trial["finish_reason"] in ("stop", "length"), "Invalid finish reason")
                if "seed" in trial:
                    require(type(trial["seed"]) is int, "Invalid seed")
                status = trial_status(trial, level)
                tokens, cached = count(trial["tokens"]), trial["cached"]
                max_output = 256 if level == "none" else 16384
                if status == "complete":
                    require(type(cached) is int and 0 <= cached < tokens and 1 < count(trial["output"]) <= max_output
                            and positive(trial["total_ms"]) > positive(trial["ttft_ms"]), "Invalid timing trial")
                    positive(trial["decode_tps"])
                else:
                    output = trial["output"]
                    require(type(cached) is int and 0 <= cached < tokens
                            and type(output) is int and 0 <= output <= max_output, "Invalid timing trial")
                    total_ms = positive(trial["total_ms"])
                    if trial["ttft_ms"] is not None:
                        ttft_ms = positive(trial["ttft_ms"])
                        require(ttft_ms < total_ms if output > 1 else ttft_ms <= total_ms, "Invalid timing trial")
                    if trial["decode_tps"] is not None:
                        positive(trial["decode_tps"])
                if turn == "fresh":
                    # The fixed Muse system header may survive a reset between new chats.
                    require(abs(tokens - int(size)) <= 32 and (cached == 0 or model == "muse" and cached == 68),
                            "Invalid new chat")
                else:
                    previous = turns["fresh"][i]
                    if level != "none":
                        max_earlier = previous["tokens"] + previous["output"] + previous.get("reasoning_tokens", 0) + 8
                        require(tokens > previous["tokens"] and cached <= max_earlier, "Inconsistent follow-up")
                    elif model == "deep":
                        # DSpark restores the prompt-end snapshot on an even token boundary.
                        # The follow-up still contains the prior reply and a new question.
                        added = tokens - previous["tokens"] - previous["output"]
                        require(cached % 2 == 0 and 0 <= previous["tokens"] - cached <= 2
                                and 0 < added <= 128, "Inconsistent DeepSeek follow-up")
                    else:
                        require(abs(cached - previous["tokens"] - previous["output"]) <= 4
                                and tokens - cached <= 128, "Inconsistent follow-up")


def context_sweep(data, key, level="none", *, telemetry=False):
    """Keep numerical observations and the exact engine revision from the speed artifact."""
    raw = data["context_sweep"]
    fields = {"setup", "topology", "engine_revision", "output_budget", "reasoning_effort"}
    require(raw["setup"] == key and raw["topology"] == RUNS[key][2]
            and raw["output_budget"] == 256 and raw["reasoning_effort"] == level, "Wrong sweep settings")
    if level == "none":
        require("short_answer_count" not in raw, f"{key}: unexpected short_answer_count for Thinking Off")
    if "sizes" in raw:
        extra = {"max_seq", "mode", "max_reasoning_tokens", "speed_protocol_version",
                 "decoding", "avoid", "longest_unit_s", "held_seconds"}
        if level != "none":
            extra.add("short_answer_count")
        require(fields | {"model", "sizes"} <= set(raw) <= fields | {"model", "sizes"} | extra
                and raw["model"] == data["model"],
                "Mismatched context test model or fields")
        sizes = raw["sizes"]
    else:
        # Initial registry snapshots stored each length directly on the sweep.
        sizes = {name: raw[name] for name in set(raw) - fields}
    require(isinstance(sizes, dict) and sizes,
            f"{key}: empty context sweep in speed.json, expected timing trials for 1024, 8192 and 32768")
    require(set(sizes) <= CONTEXT_SIZES, f"{key}: unknown context size in speed.json")
    groups = {}
    actual_shorts = 0
    for size in sorted(sizes, key=int):
        groups[size] = {}
        for turn, trials in sizes[size].items():
            require(len({trial["prompt_id"] for trial in trials}) == len(trials), "Duplicate trial")
            arm_statuses = []
            for i, trial in enumerate(trials, 1):
                try:
                    effort.trial(trial, level, required=telemetry)
                    if "cut" in trial:
                        require(type(trial["cut"]) is bool and (level != "none" or not trial["cut"]), "Invalid cut flag")
                except ValueError as error:
                    raise ValueError(f"{key}: {size} {turn} trial {i}: {error}") from error
                status = trial_status(trial, level)
                arm_statuses.append(status)
                if status == "short":
                    actual_shorts += 1
            arm_has_issue = any(s != "complete" for s in arm_statuses)
            entries = []
            for t in trials:
                item = {"tokens": t["prompt_tokens"], "cached": t["cached_prefix_tokens"],
                        "output": t["completion_tokens"], "ttft_ms": t["ttft_ms"],
                        "decode_tps": t["decode_tps"], "total_ms": t["total_ms"],
                        **({"reasoning_tokens": t["reasoning_tokens"]} if "reasoning_tokens" in t else {})}
                if arm_has_issue:
                    if t.get("cut") is True:
                        item["cut"] = True
                    if "finish_reason" in t:
                        item["finish_reason"] = t["finish_reason"]
                    if "seed" in t:
                        item["seed"] = t["seed"]
                entries.append(item)
            groups[size][turn] = entries
    if level != "none":
        declared = raw.get("short_answer_count")
        if declared is None:
            require(actual_shorts == 0, f"{key}: missing context_sweep short_answer_count")
        else:
            require(type(declared) is int and declared == actual_shorts,
                    f"{key}: context_sweep short_answer_count mismatch")
    sweep = {"revision": raw["engine_revision"], "sizes": groups}
    check_sweep(sweep, RUNS[key][0], level)
    return sweep


def solo_score(rate):
    """Use end-to-end visible tokens per second for every delivery method."""
    positive(rate)
    return round(100 * rate / (rate + SOLO_REFERENCE_TPS), 1)


def sweep_summary(groups, level=None):
    def summary(records):
        statuses = [trial_status(t, "enabled" if level is None else level) for t in records]
        cuts = sum(1 for s in statuses if s == "cut")
        shorts = sum(1 for s in statuses if s == "short")
        if cuts == 0 and shorts == 0:
            actual = median(t["total_ms"] for t in records)
            rate = median(1000 * t["output"] / t["total_ms"] for t in records)
            reasoning = [t["reasoning_tokens"] for t in records if "reasoning_tokens" in t]
            return {
                "replyMs": actual if all(t["output"] == 256 for t in records) else None,
                "actualMs": actual,
                "firstTokenMs": median(t["ttft_ms"] for t in records),
                "decode": str(median(t["decode_tps"] for t in records)),
                "promptTokens": median(t["tokens"] for t in records),
                "cachedTokens": median(t["cached"] for t in records),
                "completionTokens": median(t["output"] for t in records),
                "reasoningTokens": median(reasoning) if len(reasoning) == len(records) else None,
                "effectiveTps": rate,
                "soloScore": solo_score(rate),
            }
        trial_rows = [
            {
                **({"seed": t["seed"]} if "seed" in t else {}),
                "status": st,
                "promptTokens": t["tokens"],
                "cachedTokens": t["cached"],
                "completionTokens": t["output"],
                "reasoningTokens": t.get("reasoning_tokens"),
                "firstTokenMs": t["ttft_ms"],
                "decode": t["decode_tps"],
                "actualMs": t["total_ms"],
                "effectiveTps": (1000 * t["output"] / t["total_ms"]) if st == "complete" else None,
            }
            for t, st in zip(records, statuses)
        ]
        complete = [t for t, st in zip(records, statuses) if st == "complete"]
        if len(complete) < 2:
            return {
                "replyMs": None,
                "actualMs": None,
                "firstTokenMs": None,
                "decode": None,
                "promptTokens": median(t["tokens"] for t in records),
                "cachedTokens": median(t["cached"] for t in records),
                "completionTokens": None,
                "reasoningTokens": None,
                "effectiveTps": None,
                "soloScore": None,
                "measurable": False,
                "cuts": cuts,
                "shorts": shorts,
                "trials": trial_rows,
            }
        # Rank every cut and short answer after every complete trial:
        # with 1 cut or short and 2 complete trials, the worse complete value counts.
        actual = max(t["total_ms"] for t in complete)
        rate = min(1000 * t["output"] / t["total_ms"] for t in complete)
        first_ms = max(t["ttft_ms"] for t in complete)
        decode_rate = min(t["decode_tps"] for t in complete)
        reasoning = [t["reasoning_tokens"] for t in complete if "reasoning_tokens" in t]
        return {
            "replyMs": actual if all(t["output"] == 256 for t in complete) else None,
            "actualMs": actual,
            "firstTokenMs": first_ms,
            "decode": str(decode_rate),
            "promptTokens": median(t["tokens"] for t in complete),
            "cachedTokens": median(t["cached"] for t in complete),
            "completionTokens": median(t["output"] for t in complete),
            "reasoningTokens": median(reasoning) if len(reasoning) == len(complete) else None,
            "effectiveTps": rate,
            "soloScore": solo_score(rate),
            "cuts": cuts,
            "shorts": shorts,
            "trials": trial_rows,
        }
    return {size: {turn: summary(records) for turn, records in turns.items()} for size, turns in groups.items()}


def speed_json(raw, revision=None, *, ready=False, effort_level="none", telemetry=False):
    """Only project vetted numerical fields. Never publish prompts, addresses or labels."""
    data = json.loads(raw)
    effort.check_level(data, effort_level, required=telemetry)
    if effort_level == "none":
        require("short_answer_count" not in data, "Unexpected short_answer_count for Thinking Off")
    samples = data["workloads"]
    require(set(samples) == set(WORKLOADS), "Incomplete or unknown workload set")
    modes = {s["timings"]["mode"] for s in samples.values()}
    require(len(modes) == 1, "Mixed engine modes")
    mode = modes.pop()
    if data["model"] == SERVER_MODELS["muse"]:
        match = re.fullmatch(r"tp([124])-dflash2", mode)
        require(match, "Expected Muse DFlash-2")
        key = muse_profile(match[1], data.get("topology"))
    else:
        require(data["model"] == SERVER_MODELS["deep"], "Unexpected server model")
        match = re.fullmatch(r"ds1214-tp4-(switch|ring)-dspark", mode)
        require(match, "Expected Fuego DSpark on four Sparks")
        key = "deep4-" + match[1]
        require(data.get("topology", match[1]) == match[1], "Mismatched DeepSeek connection")
    require(data.get("setup", key) == key, "Mismatched speed setup")
    result = {**profile(key), "source": evidence(raw, "sse", revision),
              "decode": {}, "prefill": {}, "concurrency": {}}
    if data.get("max_seq") is not None:
        result["max_seq"] = count(data["max_seq"])
        cs_max = data.get("context_sweep", {}).get("max_seq")
        if cs_max is not None:
            require(cs_max == result["max_seq"], f"{key}: speed and context_sweep max_seq differ")
    actual_short_workloads = 0
    workload_issues = {}
    for workload, sample in samples.items():
        effort.trial(sample, effort_level, required=telemetry)
        effort.check_level(sample["timings"], effort_level, required=False)
        if "cut" in sample:
            require(type(sample["cut"]) is bool and (effort_level != "none" or not sample["cut"]),
                    f"{key}: {workload} invalid cut flag")
        status = trial_status(sample, effort_level)
        if status == "short":
            actual_short_workloads += 1
        if status == "complete":
            output = count(sample["completion_tokens"])
            result["decode"][workload] = positive(sample["decode_tps"])
            if ready:
                label = f"{key}: {workload}"
                if effort_level == "none":
                    require(output == 256, label + " needs exactly 256 output tokens")
                else:
                    require(1 <= output <= 16384, label + " invalid thinking output tokens")
                count(sample["prompt_tokens"])
                require(positive(sample["total_ms"]) > positive(sample["ttft_ms"]), label + " invalid duration")
                check_timing({**sample, "output": output}, sample["decode_tps"], label)
        else:
            output = sample["completion_tokens"]
            require(type(output) is int and 0 <= output <= 16384, f"{key}: {workload} invalid output tokens")
            rate = positive(sample["decode_tps"]) if sample.get("decode_tps") is not None else None
            ttft = positive(sample["ttft_ms"]) if sample.get("ttft_ms") is not None else None
            total = positive(sample["total_ms"]) if sample.get("total_ms") is not None else None
            if ready:
                label = f"{key}: {workload}"
                count(sample["prompt_tokens"])
                require(total is not None, label + " invalid duration")
                if ttft is not None:
                    require(ttft < total if output > 1 else ttft <= total, label + " invalid duration")
                if output > 1 and ttft is not None and rate is not None:
                    check_timing({**sample, "output": output}, rate, label)
            result["decode"][workload] = rate
            issue = {"status": status, "output": output, "ttft_ms": ttft, "total_ms": total, "decode_tps": rate}
            if "seed" in sample:
                require(type(sample["seed"]) is int, f"{key}: {workload} invalid seed")
                issue["seed"] = sample["seed"]
            if "reasoning_tokens" in sample:
                issue["reasoning_tokens"] = sample["reasoning_tokens"]
            workload_issues[workload] = issue
    if effort_level != "none":
        declared = data.get("short_answer_count")
        if declared is None:
            require(actual_short_workloads == 0, f"{key}: missing short_answer_count")
        else:
            require(type(declared) is int and declared == actual_short_workloads, f"{key}: short_answer_count mismatch")
        if workload_issues:
            if "avg_decode_tps" in data:
                require(data["avg_decode_tps"] is None, f"{key}: avg_decode_tps must be null with cut or short workloads")
            result["workload_issues"] = workload_issues
    if "context_sweep" in data:
        result["context_sweep"] = context_sweep(data, key, effort_level, telemetry=telemetry)
    rust = samples["code_rust"]
    if "ttft_ms" in rust and "prompt_tokens" in rust:
        if "code_rust" in workload_issues:
            req = {"tokens": count(rust["prompt_tokens"]), "output": rust["completion_tokens"],
                   "ttft_ms": workload_issues["code_rust"]["ttft_ms"]}
            if "total_ms" in rust and rust["total_ms"] is not None:
                req["total_ms"] = positive(rust["total_ms"])
            result["rust_request"] = req
        else:
            result["rust_request"] = {"tokens": count(rust["prompt_tokens"]),
                                      "output": count(rust["completion_tokens"]),
                                      "ttft_ms": positive(rust["ttft_ms"])}
            if "total_ms" in rust:
                result["rust_request"]["total_ms"] = positive(rust["total_ms"])
    for level, sample in data["prefill"].items():
        result["prefill"][level] = {"tokens": count(sample["prompt_tokens"]), "tps": positive(sample["prefill_tps"])}
    for level, sample in data["concurrency"].items():
        require(str(count(sample["users"])) == level, "Wrong concurrency level")
        count(sample["total_tokens"])
        result["concurrency"][level] = {"aggregate": positive(sample["agg_tps"]),
                                         "ttft_ms": positive(sample["avg_ttft_ms"])}
    prefix = data["prefix_cache"]
    count(prefix["turn2_cached_tokens"])
    if effort_level != "none" and (prefix.get("turn1_cut") or prefix.get("turn2_cut")):
        require(prefix.get("speedup_x") is None, f"{key}: prefix speedup_x must be null when cut")
        result["prefix_ms"] = positive(prefix["turn2_ttft_ms"]) if prefix.get("turn2_ttft_ms") is not None else None
        result["prefix_gain"] = None
    else:
        result["prefix_ms"] = positive(prefix["turn2_ttft_ms"])
        result["prefix_gain"] = positive(prefix["speedup_x"])
    return key, result


def cli_log(raw, revision=None):
    pattern = (r"^=== (1-SPARK |2-SPARK TP2 \+ |4-SPARK TP4 \+ )DFLASH2 SPEC [^\n]*===\n"
               r"(\d+) tokens in [\d.]+s = ([\d.]+) tok/s [^\n]*EXACT_MATCH_AR=(true|false)\s*$")
    matches = re.findall(pattern, raw.decode().replace("\r", ""), re.M)
    require(len(matches) == 1, "Supply one complete DFlash-2 CLI run")
    mode, length, rate, parity = matches[0]
    require(parity == "true", "Failed parity check")
    count(int(length))
    key = "muse" + mode[0]
    return key, {**legacy_profile(key), "source": evidence(raw, "cli", revision), "exact": True,
                 "decode": {"coding": positive(float(rate))}}


def eval_payload(raw):
    lines = [line.removeprefix("SUMMARY_JSON:") for line in raw.decode().splitlines()
             if line.startswith("SUMMARY_JSON:")]
    require(len(lines) <= 1, "Ambiguous quality summary")
    return json.loads(lines[0] if lines else raw)


def solve_summary(timing, provider="local"):
    """Derive speed only from complete per-question client timing in the signed-off evaluation."""
    clocks = {"local": "http_submit_to_body", "Anthropic": "claude_launch_to_exit",
              "OpenAI": "codex_turn_to_exit"}
    fields = {"requests", "reported", "clock", "total_ms", "mean_ms", "median_ms", "p90_ms",
              "by_suite_mean_ms"}
    require(isinstance(timing, dict) and set(timing) == fields, "Invalid solve_time fields")
    require(provider in clocks and timing["clock"] == clocks[provider], "Unexpected solve_time clock")
    require(all(type(timing[k]) is int and timing[k] == 240 for k in ("requests", "reported")),
            "Need measured times for all 240 FIRE questions")
    means = timing["by_suite_mean_ms"]
    require(isinstance(means, dict) and set(means) == set(QUALITY_V1), "Missing FIRE suite timing")
    mean = positive(timing["mean_ms"])
    total = positive(timing["total_ms"])
    mid, tail = positive(timing["median_ms"]), positive(timing["p90_ms"])
    # In 240 sorted times, ranks 120..215 average at least the median,
    # and ranks 216..240 are at least the nearest-rank 90th percentile.
    require(mid <= tail and 96 * mid + 25 * tail <= total + .01 * 240,
            "Impossible solve_time percentiles")
    require(abs(total / 240 - mean) <= .01 and abs(fmean(positive(t) for t in means.values()) - mean) <= .01,
            "Inconsistent solve_time mean or total")
    # Combine the two durations before scoring. The mean remains evidence in Proof.
    effective_ms = (mid + tail) / 2
    return {**timing, "score": 1_000_000 / (10_000 + effective_ms)}


def check_fire_telemetry(data, level, model):
    usage = effort.usage(data, level, local_model=model)
    tokens = data.get("token_usage")
    fields = {"requests", "reported", "input_tokens", "output_tokens", "max_input_tokens"}
    require(isinstance(tokens, dict) and set(tokens) == fields and
            all(type(n) is int and n >= 0 for n in tokens.values()) and
            tokens["requests"] == tokens["reported"] == 240,
            "Need measured token usage for all 240 FIRE questions")
    limit = 4096 if level == "none" else 16384
    peak = tokens["max_input_tokens"]
    require(peak > 0 and peak + 239 <= tokens["input_tokens"] <= peak * 240 and
            usage["max_tokens"] <= limit and tokens["output_tokens"] + usage["total_tokens"] <= 240 * limit,
            "Inconsistent FIRE token totals")
    cutoffs = data.get("truncated_count")
    require(isinstance(cutoffs, dict) and set(cutoffs) == set(QUALITY_V1) and
            all(type(n) is int and 0 <= n <= PROTOCOL_TOTALS[k] for k, n in cutoffs.items()),
            "Need FIRE truncation counts for each suite")


def eval_log(raw, revision=None):
    data = eval_payload(raw)
    mode = data["mode"]
    muse = re.fullmatch(r"tp([124])-(?:dflash2|specsched(?:-batch)?)", mode)
    deep = re.fullmatch(r"ds1214-tp4-(switch|ring)-dspark", mode)
    require(muse or deep, "Unknown evaluation mode")
    key = muse_profile(muse[1], data.get("topology")) if muse else "deep4-" + deep[1]
    scores = data.get("scores", {})
    validate_counts(scores)
    for suite, field in (("gsm8k", "gsm8k_correct"), ("humaneval", "humaneval_pass")):
        if suite + "_total" not in data and field not in data:
            continue
        total, passed = data[suite + "_total"], data[field]
        require(suite not in scores or scores[suite] == [passed, total], "Conflicting evaluation counts")
        require(type(total) is int and type(passed) is int and 0 <= passed <= total, "Invalid score")
        if total:
            scores[suite] = [passed, total]
    require(scores, "No evaluated questions")
    require(data.get("topology", None if muse else deep[1]) == RUNS[key][2], "Missing or mismatched evaluation connection")
    result = {**profile(key), "source": evidence(raw, "eval", revision), "scores": scores}
    if "solve_time" in data:
        solve_summary(data["solve_time"])
        result["solve_time"] = data["solve_time"]
    if "index_v1" in data:
        validate_index(data["index_v1"])
        result["index_v1"] = data["index_v1"]
        digest = data["index_v1"]["protocol_sha256"]
        if any(digest in effort.PINS[v].values() for v in effort.WITH_TELEMETRY):
            level = data.get("reasoning_effort")
            release = effort.version(level, digest)
            require(release in effort.WITH_TELEMETRY and data.get("protocol_sha256") == digest,
                    "Mismatched FIRE effort or protocol")
            if release in effort.TIMED:
                require("solve_time" in result, "Timed FIRE protocol requires solve_time")
            model = RUNS[key][0]
            check_fire_telemetry(data, level, model if data.get("model") == SERVER_MODELS[model] else None)
            for field in ("reasoning_effort", "reasoning_usage", "token_usage", "truncated_count"):
                result[field] = data[field]
    if "exact_match_ar" in data:
        require(type(data["exact_match_ar"]) is bool, "Expected a parity boolean")
        result["exact_match_ar"] = data["exact_match_ar"]
    return key, result


def engine_file(path, revision):
    require(re.fullmatch("[0-9a-f]{40}", revision), "Pin a full engine commit")
    return subprocess.check_output(["gh", "api", f"{ENGINE}/contents/{path}?ref={revision}",
                                    "-H", "Accept: application/vnd.github.raw"])


def readme_records(raw, revision):
    """Bootstrap from the engine's published tables, with strict column checks."""
    text = raw.decode().split("## Verified Benchmarks (Muse-Glimmer-1.5-30B-NVFP4 + DFlash-2")[1]
    def row(name):
        matches = [line.strip("|").split("|") for line in text.splitlines() if line.startswith("| " + name)]
        require(len(matches) == 1, "Missing or duplicate row " + name)
        return [item.strip() for item in matches[0][1:]]
    require(row("Metric") == ["1 Spark (TP1)", "2 Sparks (TP2)", "4 Sparks (TP4)"], "Unknown tier columns")
    coding, prefill = row("**DFlash-2 CLI coding"), row("**Prefill 4k tokens")
    require("EXACT_MATCH_AR=true" in next(line for line in text.splitlines() if line.startswith("| **DFlash-2 CLI coding")), "Missing parity")
    source = evidence(raw, "engine-report", revision)
    speed = {}
    for index, n in enumerate((1, 2, 4)):
        key = "muse" + str(n)
        speed[key] = {**legacy_profile(key), "source": source, "exact": True,
                      "decode": {"coding": float(coding[index].removesuffix(" tok/s"))},
                      "prefill": {"4096": {"tokens": 4096, "tps": float(prefill[index].replace(",", "").removesuffix(" tok/s"))}}}
    scores = re.search(r"`(\d+)/(\d+)` .*?GSM8K and `(\d+)/(\d+)` .*?HumanEval .*?on TP4\)", text)
    require(scores, "Expected TP4 evaluation counts")
    a, b, c, d = map(int, scores.groups())
    return speed, {"muse4": {**profile("muse4"), "source": source,
                              "scores": {"gsm8k": [a, b], "humaneval": [c, d]}}}


def validate_link(item):
    require(set(item) == {"url", "label"}, "Invalid reference fields")
    uri = urlsplit(item["url"])
    require(uri.scheme == "https" and uri.hostname in {"huggingface.co", "github.com"} and not uri.username
            and not uri.password and not uri.query and not re.fullmatch(r"[0-9.]+", uri.hostname)
            and re.fullmatch(r"[A-Za-z0-9.:_/#%+~@-]+", item["url"]), "Use a public HTTPS reference")
    require(re.fullmatch(r"[A-Za-z0-9 ._():/+,#-]{1,150}", item["label"]), "Invalid reference label")


def validate_references(refs):
    require(set(refs) <= {"model_card", "drafter_card", "harness", "baselines"}, "Unexpected reference field")
    validate_link(refs["model_card"])
    if "drafter_card" in refs:
        validate_link(refs["drafter_card"])
    require(set(refs["harness"]) == {"speed", "quality"}, "Expected both harnesses")
    for path in refs["harness"].values():
        require(re.fullmatch(r"[A-Za-z0-9_./-]+", path) and not path.startswith("/")
                and ".." not in path, "Invalid harness path")
    for baseline in refs.get("baselines", []):
        validate_link({k: baseline[k] for k in ("label", "url")})
        require(set(baseline) <= {"label", "url", "hardware", "note"}, "Unknown baseline field")


def validate_counts(scores):
    require(isinstance(scores, dict) and set(scores) <= SUITES.keys(), "Unknown test suite")
    for pair in scores.values():
        require(isinstance(pair, list) and len(pair) == 2 and type(pair[0]) is int
                and 0 <= pair[0] <= count(pair[1]), "Invalid score")


def validate_index(index):
    require(isinstance(index, dict) and set(index) == {"protocol_sha256", "weights_revision", "quantization"},
            "Invalid quality protocol metadata")
    require(re.fullmatch("[0-9a-f]{64}", index["protocol_sha256"])
            and re.fullmatch("[0-9a-f]{40}", index["weights_revision"])
            and re.fullmatch("[A-Za-z0-9._/+ -]{1,40}", index["quantization"]), "Invalid tested variant")


def expanded(report):
    """Index variants by slug while retaining their original record objects for verification."""
    views = {name: dict(report.get(name, {})) for name in ("status", "quality", "speed", "concurrency_sweep")}
    ids = {key: (key, "none") for key in RUNS}
    seen = set(ids.values())
    defaults = set()
    variants = report.get("variants", {})
    require(isinstance(variants, dict), "Expected a variants object")
    for slug, item in variants.items():
        require(re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", slug) and slug not in RUNS and
                not slug.startswith("cloud-"), "Invalid or reserved variant ID")
        require(set(item) <= {"profile", "reasoning_effort", "status", "quality", "speed", "concurrency_sweep", "is_default"},
                "Unexpected variant data")
        key, level, state = item["profile"], item["reasoning_effort"], item["status"]
        require(key in RUNS and level in effort.DIGESTS and (key, level) not in seen,
                "Invalid or duplicate profile and reasoning effort")
        seen.add((key, level))
        require(type(item.get("is_default", False)) is bool, "Invalid is_default flag")
        if item.get("is_default"):
            require(key not in defaults, "Multiple default efforts for a profile")
            defaults.add(key)
        require(state in ("planned", "tuning", "ready"), "Unknown variant status")
        if state != "ready":
            continue
        require("speed" in item and "quality" in item, "Ready variant needs its own speed and quality")
        require(RUNS[key][0] != "muse" or level in ("low", "medium", "high"), "Unsupported Muse effort")
        ids[slug] = (key, level)
        for name in views:
            if name in item:
                views[name][slug] = item[name]
    return {**report, **views}, ids


def validate(report):
    require(set(report) <= {"version", "speed", "quality", "status", "references", "concurrency_sweep", "variants"}
            and report["version"] == 1, "Unknown report version")
    for section in ("speed", "quality", "status", "concurrency_sweep"):
        require(set(report.get(section, {})) <= set(RUNS), "Unknown profile")
    report, ids = expanded(report)
    status = report["status"]
    refs = report.get("references", {})
    require(set(refs) <= {"muse", "deep", "deep4-ring"}, "Unknown model reference")
    for ref in refs.values():
        validate_references(ref)
    for key, src in report.get("concurrency_sweep", {}).items():
        require(key in report["speed"] and src["artifact"] == f"bench/results/runs/{key}/concurrency_sweep.json"
                and src.get("revision") and src["revision"] == report["speed"][key]["source"].get("revision")
                and "measured_at" in src,
                f"{key}: invalid shared-use evidence")
        validate_evidence({"kind": "shared", **{k: v for k, v in src.items() if k != "measurements"}}, {"shared"})
    for key, (physical, level) in ids.items():
        model = RUNS[physical][0]
        if key == "muse2-ring" and not any(key in report.get(field, {}) for field in ("speed", "quality", "status")):
            continue  # Compatible with registries published before the direct-link tests.
        state = status.get(key, "tuning")
        require(state in ("ready", "tuning", "planned"), "Unknown profile status")
        require(state == "planned" or key in report["speed"], f"{key}: missing speed results")
        if state == "ready":
            require(key in report["quality"] and model in refs, f"{key}: ready profiles need quality and references")
            require(report["quality"][key].get("exact_match_ar") is True, f"{key}: failed greedy parity")
    for section in ("quality", "speed"):
        for key, run in report[section].items():
            legacy = section == "speed" and run["source"]["kind"] in ("engine-report", "cli")
            physical, level = ids[key]
            base = legacy_profile(physical) if legacy else profile(physical)
            effort.check_level(run, level, required=False)
            if base["topology"] == "unspecified":
                require(status.get(key) != "ready", "Ready results need an explicit connection")
            require(type(run["sparks"]) is int and all(run[k] == v for k, v in base.items()), "Mismatched hardware or model")
            fields = set(run) - set(base) - {"source", "reasoning_effort"}
            if "artifact" in run["source"]:
                require(run["source"]["artifact"].startswith(f"bench/results/runs/{key}/"), "Wrong profile artifact")
            if section == "quality":
                validate_evidence(run["source"], {"engine-report", "eval"})
                if "solve_time" in fields:
                    require("index_v1" in run, "Solve time requires a pinned FIRE evaluation")
                    solve_summary(run["solve_time"])
                    fields.remove("solve_time")
                if fields & {"token_usage", "truncated_count"}:
                    require(effort.version(level, run.get("index_v1", {}).get("protocol_sha256")) in effort.WITH_TELEMETRY,
                            f"{key}: unexpected FIRE telemetry for this protocol")
                    check_fire_telemetry(run, level, base["model"])
                    fields -= {"token_usage", "truncated_count", "reasoning_usage"}
                elif "reasoning_usage" in fields:
                    effort.usage(run, level)
                    fields.remove("reasoning_usage")
                if "exact_match_ar" in run:
                    require(type(run["exact_match_ar"]) is bool, "Expected a parity boolean")
                for suite, score in run.get("reference_scores", {}).items():
                    require(suite in SUITES, "Unknown reference suite")
                    if isinstance(score, list):
                        require(len(score) == 2 and type(score[0]) is int and 0 <= score[0] <= count(score[1]), "Invalid reference count")
                    else:
                        require(type(score) in (int, float) and 0 <= score <= 100, "Invalid reference score")
                require(fields <= {"scores", "exact_match_ar", "reference_scores", "index_v1"}
                        and run["scores"], "Unknown quality data")
                validate_counts(run["scores"])
                if "index_v1" in run:
                    validate_index(run["index_v1"])
                    require(run["source"]["kind"] == "eval" and run["source"].get("revision")
                            and run["source"].get("artifact"), "Quality v1 needs a pinned evaluation artifact")
                continue
            if run["model"] == "deep" or run["source"]["kind"] == "sse":
                validate_evidence(run["source"], {"sse"})
                if "max_seq" in fields:
                    fields.remove("max_seq")
                    count(run["max_seq"])
                issues = {}
                if "workload_issues" in fields:
                    require(level != "none", "Unexpected workload_issues for base profile")
                    fields.remove("workload_issues")
                    issues = run["workload_issues"]
                    require(isinstance(issues, dict) and issues and set(issues) <= set(WORKLOADS),
                            "Invalid workload_issues")
                    for w_key, w_item in issues.items():
                        require(isinstance(w_item, dict) and w_item.get("status") in ("cut", "short"),
                                "Invalid workload issue")
                        require(type(w_item.get("output")) is int and 0 <= w_item["output"] <= 16384,
                                "Invalid workload issue output")
                if "context_sweep" in fields:
                    fields.remove("context_sweep")
                    check_sweep(run["context_sweep"], run["model"], level)
                if "rust_request" in fields:
                    fields.remove("rust_request")
                    request = run["rust_request"]
                    require(set(request) - {"total_ms"} == {"tokens", "output", "ttft_ms"}, "Unexpected request data")
                    count(request["tokens"])
                    if "code_rust" in issues:
                        require(type(request["output"]) is int and 0 <= request["output"] <= 16384,
                                "Invalid rust output")
                        if request["ttft_ms"] is not None:
                            positive(request["ttft_ms"])
                        if "total_ms" in request:
                            positive(request["total_ms"])
                            if request["ttft_ms"] is not None:
                                require(request["total_ms"] > request["ttft_ms"] if request["output"] > 1
                                        else request["total_ms"] >= request["ttft_ms"], "Invalid total time")
                    else:
                        count(request["output"])
                        positive(request["ttft_ms"])
                        if "total_ms" in request:
                            require(positive(request["total_ms"]) > request["ttft_ms"], "Invalid total time")
                require(fields == {"decode", "prefill", "concurrency", "prefix_ms", "prefix_gain"}, "Incomplete speed record")
                require(set(run["decode"]) == set(WORKLOADS), "Missing decode results")
                require(set(run["prefill"]) == {"512","1024","2048","4096"}, "Incomplete prefill sweep")
                require({"1","4"} <= set(run["concurrency"]), "Missing concurrency results")
                for level_key, sample in run["concurrency"].items():
                    require(re.fullmatch("[1-9][0-9]{0,2}", level_key) and set(sample) == {"ttft_ms", "aggregate"}, "Invalid concurrency data")
                    positive(sample["ttft_ms"])
                    positive(sample["aggregate"])
                if level != "none" and run["prefix_gain"] is None:
                    if run["prefix_ms"] is not None:
                        positive(run["prefix_ms"])
                else:
                    positive(run["prefix_ms"])
                    positive(run["prefix_gain"])
            else:
                validate_evidence(run["source"], {"engine-report", "cli"})
                require(fields - {"prefill"} == {"decode", "exact"} and run["exact"] is True, "Missing parity")
                require(set(run["decode"]) == {"coding"}, "Invalid coding measurement")
                issues = {}
            for w_key, rate in run["decode"].items():
                if w_key in issues and rate is None:
                    continue
                positive(rate)
            for level, sample in run.get("prefill", {}).items():
                require(level in {"512","1024","2048","4096"} and set(sample) == {"tokens","tps"}, "Invalid prefill")
                count(sample["tokens"])
                positive(sample["tps"])


def verify_fire_inputs(protocol, artifact, harness):
    """Confirm the exact questions and grader used for this publication."""
    require(hashlib.sha256(harness).hexdigest() == protocol["harness_sha256"],
            "Unexpected quality grader revision")
    expected = {suite: protocol["suites"][suite]["task_ids_sha256"] for suite in QUALITY_V1}
    require(artifact.get("task_ids_sha256") == expected, "Unexpected FIRE question set")
    for name, total in PROTOCOL_TOTALS.items():
        require(protocol["suites"][name]["total"] == total and protocol["scoring"]["weights"][name] == .25,
                "Unexpected FIRE scoring rules")


# This archived sweep named the grader checkout. Only the grader and its manifest
# changed between these commits. Never extend the exception to another artifact.
LEGACY_MUSE1 = ("1e8642ed676014f6bdcb553d3cd62987291b22d974bb9aaeefa5ee8f1ab350a1",
                "84e1536f7ac36b5fcf2739fa78116143b8d37e3e",
                "65de0e11f3e45d6d1406004877955b3894d763e6")


def check_ready(key, speed, quality, model, level="none"):
    """Apply the publication template to normalized results before any files change."""
    def check(condition, reason):
        require(condition, f"{key}: {reason}")

    revision = speed["source"].get("revision")
    check(speed["source"]["kind"] == "sse" and quality["source"]["kind"] == "eval",
          "need streaming speed.json and eval.json")
    for record, name in ((speed, "speed"), (quality, "eval")):
        artifact = record["source"].get("artifact", "")
        check(re.fullmatch(rf"bench/results/runs/{re.escape(key)}(?:/[A-Za-z0-9_-]+)?/{name}\.json", artifact),
              f"expected bench/results/runs/{key}/{name}.json")
    check(revision and revision == quality["source"].get("revision"), "speed and quality builds differ")
    index = quality.get("index_v1", {})
    release = effort.version(level, index.get("protocol_sha256"))
    check(release, "missing or unreviewed FIRE v1 protocol")
    if release in effort.TIMED:
        check("solve_time" in quality, "timed FIRE protocol requires solve_time")
    if release in effort.WITH_TELEMETRY:
        check_fire_telemetry(quality, level, quality["model"])
    check(index.get("quantization") == model["quantization"], "recipe and evaluated precision differ")
    for name, total in {**PROTOCOL_TOTALS, "gsm8k": 40, "humaneval": 20}.items():
        check(name in quality["scores"] and quality["scores"][name][1] == total, f"need {total} {name} results")
    check(quality.get("exact_match_ar") is True, "failed greedy parity")
    request = speed.get("rust_request", {})
    rust_issue = "code_rust" in speed.get("workload_issues", {})
    if level == "none":
        check(request.get("output") == 256 and request.get("total_ms"), "need a complete 256-token Rust request")
    elif rust_issue:
        check(type(request.get("output")) is int and request["output"] >= 0 and request.get("total_ms"),
              "need a Rust request record")
    else:
        check(request.get("output", 0) >= 1 and request.get("total_ms"), "need a complete Rust request")
    sweep = speed.get("context_sweep", {})
    legacy = (speed["source"]["sha256"], revision, sweep.get("revision"))
    check(sweep.get("revision") == revision or (key == "muse1" and legacy == LEGACY_MUSE1),
          "missing context sweep or mismatched engine build")
    model_capacity = int(re.search(r"--max-seq (\d+)", model["args"])[1])
    capacity = speed.get("max_seq", model_capacity)
    for size in sorted(CONTEXT_SIZES, key=int):
        turns = sweep["sizes"].get(size, {})
        for turn in ("fresh", "followup"):
            check(turn in turns, f"missing {size} {turn} trials")
            for i, trial in enumerate(turns[turn], 1):
                name = f"{size} {turn} trial {i}"
                status = trial_status(trial, level)
                if level == "none":
                    check(trial["output"] == 256, name + " needs exactly 256 output tokens")
                    check(trial["tokens"] + 256 <= capacity, name + " exceeds recipe context")
                    check_timing(trial, trial["decode_tps"], f"{key}: {name}")
                elif status == "complete":
                    check(80 <= trial["output"] <= 16384, name + " needs at least 80 visible output tokens")
                    check(trial["tokens"] + trial["output"] + trial.get("reasoning_tokens", 0) <= capacity,
                          name + " exceeds recipe context")
                    check_timing(trial, trial["decode_tps"], f"{key}: {name}")
                else:
                    check(0 <= trial["output"] <= 16384, name + " invalid output token count")
                    check(trial["tokens"] + trial["output"] + trial.get("reasoning_tokens", 0) <= capacity,
                          name + " exceeds recipe context")
                    if trial["output"] > 1 and trial["ttft_ms"] is not None and trial["decode_tps"] is not None:
                        check_timing(trial, trial["decode_tps"], f"{key}: {name}")
    if not rust_issue or (request["output"] > 1 and request.get("ttft_ms") is not None and speed["decode"]["code_rust"] is not None):
        check_timing(request, speed["decode"]["code_rust"], f"{key}: short Rust request")


def check_timing(trial, rate, label):
    # The first token is already included in TTFT. Allow rates rounded to 0.01 tok/s
    # and two timestamps rounded to 0.01 ms.
    ms = trial["total_ms"] - trial["ttft_ms"]
    tokens = trial["output"] - 1
    require(abs(ms * rate - 1000 * tokens) <= ms * .005 + rate * .011,
            f"{label} writing speed disagrees with elapsed time")


def check_eval_identity(key, data):
    model, sparks, topology = RUNS[key]
    expected = SERVER_MODELS[model]
    mode = f"tp{sparks}-dflash2" if model == "muse" else f"ds1214-tp4-{topology}-dspark"
    require(data.get("setup", key) == key and data.get("model") == expected and
            data.get("mode") == mode and data.get("topology") == topology,
            f"{key}: evaluation model, mode or connection differs from speed run")
    require(data.get("exact_match_ar") is True and all(type(data.get(k)) is int and data[k] == 5
            for k in ("parity_matched", "parity_total")), f"{key}: need all 5 parity prompts matched")


def capacity_score(agents):
    """Diminishing credit for fractional effective capacity."""
    require(type(agents) in (int, float) and math.isfinite(agents) and agents >= 0, "Invalid effective capacity")
    if agents <= 1:
        return 0.0
    return 20 * math.log2(agents) if agents <= 16 else 100 - 320 / agents


def responsiveness(waits, writing, budget_ms, *, squared=False):
    """Pair each request's wait and writing rate before averaging over the three rounds."""
    require(len(waits) == len(writing) > 0, "Missing request measurements")
    weights = (min(1.0, max(0.0, rate / WRITING_TARGET)) * min(1.0, budget_ms / wait) ** (2 if squared else 1)
               for wait, rate in zip(waits, writing))
    return fmean(weights)


def productive_v1(points, budget_ms, stop):
    """The best adjusted output and highest effective capacity can occur at different loads."""
    peak = max(points, key=lambda p: (p["usableTotal"], -p["users"]))
    capacity = max(points, key=lambda p: (p["effectiveAgents"], -p["users"]))
    agents = capacity["effectiveAgents"]
    return {"waitBudgetMs": budget_ms, "writingTarget": WRITING_TARGET,
            "bestUsers": peak["users"], "total": peak["usableTotal"], "meanFirstMs": peak["meanFirstMs"],
            "agents": agents, "capacityUsers": capacity["users"],
            "capacityScore": None if stop == "safety_limit" else capacity_score(agents)}


def team_eligible(shared):
    """Coverage is independent of finding a raw throughput peak."""
    if not shared:
        return False
    loads = {p["users"] for p in shared["points"]}
    return {1, 2, 4, 8} <= loads or (1 in loads and shared["stop"] == "capacity_exceeded" and bool(shared["rejected"]))


def team_index(size, shared):
    """Only count a simultaneous group when every request met both targets."""
    if not team_eligible(shared):
        return None
    passing = [p for p in shared["points"] if p["users"] <= shared["slots"]
               and p["responsive"] == 3 * p["users"]]
    group = max(passing, key=lambda p: p["users"], default={"users": 0, "total": 0})
    users, goodput = group["users"], group["total"]
    score = 60 * goodput / (goodput + SHARED_REFERENCE_TPS) + 40 * users / (users + TEAM_REFERENCE_USERS)
    return {"score": round(score, 1), "users": users, "goodput": goodput, "waitBudgetMs": WAIT_BUDGET_MS[size]}


def useful_stop(points):
    """Replay doublings only. Intermediate loads can earn Team credit but cannot prove a stop."""
    best_output = best_capacity = 0
    previous = False
    for point in points:
        users = point["users"]
        if users & (users - 1):
            continue
        output, capacity = point["usableTotal"], point["effectiveAgents"]
        dropped = output <= .95 * best_output and capacity <= 1.03 * best_capacity
        if users >= MIN_DECLINE_AGENTS and dropped and previous:
            return users
        previous = dropped
        best_output, best_capacity = max(best_output, output), max(best_capacity, capacity)
    return None


def shared_measurements(key, raw, speed, level="none", *, telemetry=False):
    """Verify the load sweep and export only timings from complete batches."""
    def check(condition, message):
        require(condition, f"{key} shared use: {message}")

    data = json.loads(raw)
    check(data["version"] == 1 and data["setup"] == key and data["topology"] == speed["topology"]
          and data["engine_revision"] == speed["source"]["revision"] == speed["context_sweep"]["revision"]
          and speed["model"] == RUNS[key][0] and data["model"] == SERVER_MODELS[speed["model"]],
          "wrong model, build or setup")
    check(data["output_budget"] == 256 and data["reasoning_effort"] == level, "wrong generation settings")
    slots = count(data["max_concurrent_slots"])
    capacity = count(data["max_seq"])
    check(data["sizes"] and set(data["sizes"]) <= CONTEXT_SIZES, "unknown or missing input sizes")
    results = {}

    def batches(size, users, repeats, seen):
        check(len(repeats) == 3 and {count(r["repeat"]) for r in repeats} == {1, 2, 3}, "need three repeats")
        rates, times, waits, writing = [], [], [], []
        for repeat in repeats:
            wall = positive(repeat["wall_ms"])
            requests = repeat["requests"]
            check(len(requests) == users and all(type(r["slot"]) is int for r in requests)
                  and {r["slot"] for r in requests} == set(range(users)), "missing or duplicate user")
            for r in requests:
                effort.trial(r, level, required=telemetry)
                prompt = r["prompt_id"]
                check(isinstance(prompt, str) and prompt.strip() and prompt not in seen, "reused prompt ID")
                seen.add(prompt)
                output = count(r["completion_tokens"])
                check(r["ok"] is True and 64 <= output <= 256 and
                      (r.get("finish_reason") == "stop" or
                       (output == 256 and r.get("finish_reason", "length") == "length")), "incomplete request")
                check(abs(count(r["prompt_tokens"]) - int(size)) <= 32 and r["prompt_tokens"] + 256 <= capacity
                      and type(r["cached_prefix_tokens"]) is int and
                      (r["cached_prefix_tokens"] == 0 or speed["model"] == "muse" and r["cached_prefix_tokens"] == 68),
                      "wrong prompt length or cache state")
                check(positive(r["ttft_ms"]) < positive(r["total_ms"]) <= wall + .1, "invalid batch duration")
                check_timing({**r, "output": output}, positive(r["decode_tps"]), f"{key} {size} {users} users")
                times.append(r["total_ms"])
                waits.append(r["ttft_ms"])
                writing.append(r["decode_tps"])
            rates.append(sum(r["completion_tokens"] for r in requests) * 1000 / wall)
        return rates, times, waits, writing

    for size, sweep in data["sizes"].items():
        anchor = speed["context_sweep"]["sizes"][size]["fresh"]
        budget_ms = WAIT_BUDGET_MS[size]
        levels = sweep["levels"]
        check(all(re.fullmatch("[1-9][0-9]*", n) for n in levels) and {"1", "2"} <= set(levels),
              "need a single-user anchor and a tested second user")
        stop = sweep["stop_reason"]
        useful = "stop_rule" in sweep
        check(not useful or sweep["stop_rule"] == "useful_v1.1", "unknown stopping rule")
        check(stop in ("useful_decline" if useful else "decline", "capacity_exceeded", "safety_limit") and
              sweep["peak_confirmed"] is (stop != "safety_limit"), "inconsistent stopping rule")
        points, rejected, initial, seen = [], [], {}, set()
        for load in sorted(levels, key=int):
            record, users = levels[load], int(load)
            if record["status"] == "capacity_exceeded":
                check(users > 1 and set(record) == {"status", "reason", "confirmed"}
                      and record["reason"] == "server_capacity" and record["confirmed"] is True,
                      "capacity requires repeated server rejection")
                rejected.append(users)
                continue
            check(record["status"] == "ok", "unfinished level")
            rechecked = "rechecked" in record or "recheck_initial_repeats" in record
            if users == 1:
                check(not rechecked and record.get("source") == "context_sweep_anchor", "unverified single-user baseline")
                writing = [r["decode_tps"] for r in anchor]
                times = [r["total_ms"] for r in anchor]
                waits = [r["ttft_ms"] for r in anchor]
                rates = [r["output"] * 1000 / r["total_ms"] for r in anchor]
                if "repeats" in record:
                    _, observed, observed_waits, observed_writing = batches(size, users, record["repeats"], seen)
                    check(observed == times and observed_waits == waits and observed_writing == writing
                          and all(rep["requests"][0]["completion_tokens"] == 256 for rep in record["repeats"]),
                          "wrong single-user timings")
            else:
                rates, times, waits, writing = batches(size, users, record["repeats"], seen)
                if rechecked:
                    check(record.get("rechecked") is True and "recheck_initial_repeats" in record,
                          "missing recheck evidence")
                    first, _, _, _ = batches(size, users, record["recheck_initial_repeats"], seen)
                    initial[users] = median(first)
            total = median(rates)
            weight = responsiveness(waits, writing, budget_ms)
            capacity_weight = responsiveness(waits, writing, budget_ms, squared=True)
            responsive = sum(t <= budget_ms and rate >= WRITING_TARGET for t, rate in zip(waits, writing))
            points.append({"users": users, "total": total, "typicalMs": median(times),
                           "slowestMs": max(times), "meanFirstMs": fmean(waits),
                           "typicalFirstMs": median(waits), "slowestFirstMs": max(waits),
                           "requests": len(waits), "meanDecode": fmean(writing), "meanWeight": weight,
                           "responsive": responsive, "capacityWeight": capacity_weight,
                           "effectiveAgents": users * capacity_weight, "usableTotal": total * weight})
        best = max(points, key=lambda p: p["total"])
        check(count(sweep["peak_concurrency"]) == best["users"], "reported peak differs from measured total")
        # Replay the doubling phase before considering intermediate measurements.
        # A better midpoint cannot retroactively prove a decline at the final doubling.
        totals = {p["users"]: p["total"] for p in points}
        last = max(map(int, levels))
        check(last & (last - 1) == 0, "last load must be a doubling")
        doublings = [1 << step for step in range(1, last.bit_length())]
        if stop == "capacity_exceeded":
            check(doublings.pop() in rejected, "capacity stop without a rejected level")
        for users in doublings:
            check(users in totals, f"missing completed level at {users} users")
        if useful:
            expected = useful_stop(points)
            check(expected == (last if stop == "useful_decline" else None), "inconsistent useful decline")
        else:
            check(all(n & (n - 1) == 0 for n in initial), "unexpected recheck during refinement")
            check(stop != "decline" or last >= MIN_DECLINE_AGENTS,
                  f"a decline cannot end the sweep before {MIN_DECLINE_AGENTS} agents")
            center = 1
            for users in doublings:
                high = totals[center]
                if users in initial:
                    check(initial[users] <= high, "recheck without an initial drop or tie")
                if totals[users] <= high:
                    check(users in initial, "no confirmed decline or tie")
                    # A local dip at two or four agents can hide a later throughput gain.
                    if users >= MIN_DECLINE_AGENTS:
                        check(users == last and stop == "decline", "continued after a confirmed decline or tie")
                else:
                    check(users != last or stop != "decline", "no confirmed decline or tie")
                    center = users
            # Bracket the fastest doubling, even if several later levels were slower.
            for lo, hi in ((center // 2, center), (center, min(center * 2, last))):
                if hi - lo >= 2:
                    check(str((lo + hi) // 2) in levels, f"missing midpoint between {lo} and {hi}")
        results[size] = {"points": points, "bestUsers": best["users"], "stop": stop, "rejected": rejected,
                         "slots": slots, "maxSeq": capacity, "productiveV1": productive_v1(points, budget_ms, stop)}
        if useful:
            results[size]["stopRule"] = sweep["stop_rule"]
    return results


# These Muse binaries predate per-request telemetry. Their pinned protocol and sweeps require Off.
LEGACY_OFF_BUILDS = {LEGACY_MUSE1[1], "ab576fa69cc48257f9cf3b1e0bce8cb37d309808",
                     "949a7f0131be04e5971aac006130ddaf66b24d58"}


def verify_artifacts(report, revision):
    report, ids = expanded(report)
    files = {}

    def needs_usage(key):
        physical, level = ids[key]
        return report["status"].get(key) == "ready" and not (
            RUNS[physical][0] == "muse" and level == "none" and
            report["quality"][key].get("index_v1", {}).get("protocol_sha256") == PROTOCOL_SHA256 and
            report["speed"][key]["source"]["revision"] in LEGACY_OFF_BUILDS)

    def read(path, commit):
        if (path, commit) not in files:
            files[path, commit] = engine_file(path, commit)
        return files[path, commit]

    for ref in report.get("references", {}).values():
        for path in ref["harness"].values():
            require(read(path, revision), "Missing benchmark harness")
    for section in ("speed", "quality"):
        for key, run in report[section].items():
            physical, level = ids[key]
            source = run["source"]
            if source.get("artifact"):
                raw = read(source["artifact"], revision)
            elif source["kind"] == "engine-report":
                raw = read("README.md", source["revision"])
            else:
                raise ValueError("Missing benchmark artifact for " + key)
            require(hashlib.sha256(raw).hexdigest() == source["sha256"], f"{key}: {section} artifact checksum mismatch")
            if source["kind"] in ("sse", "eval") and report["status"].get(key) == "ready":
                payload = json.loads(raw) if source["kind"] == "sse" else eval_payload(raw)
                require(payload.get("engine_revision", source["revision"]) == source["revision"],
                        f"{key}: incorrect tested engine revision")
                digest = report["quality"][key].get("index_v1", {}).get("protocol_sha256")
                require(effort.version(level, digest) and payload.get("protocol_sha256", digest) == digest,
                        f"{key}: wrong artifact protocol")
            if source["kind"] == "engine-report":
                speed, quality = readme_records(raw, source["revision"])
                expected = (speed if section == "speed" else quality)[key]
            else:
                if source["kind"] == "sse":
                    parsed_key, expected = speed_json(raw, ready=report["status"].get(key) == "ready",
                                                     effort_level=level, telemetry=needs_usage(key))
                else:
                    parser = {"cli": cli_log, "eval": eval_log}[source["kind"]]
                    parsed_key, expected = parser(raw)
                require(parsed_key == physical, "Mismatched artifact profile")
                if section == "speed" and source["kind"] == "sse":
                    # The registry omits per-prompt latency. Only the verified artifact may supply it.
                    for field in ("rust_request", "context_sweep", "max_seq", "workload_issues"):
                        if field in expected:
                            run.setdefault(field, expected[field])
                        else:
                            require(field not in run, "Unverified request data")
                if section == "quality":
                    if report.get("status", {}).get(key) == "ready":
                        check_eval_identity(physical, payload)
                        effort.check_level(payload, level, required=needs_usage(key))
                        if needs_usage(key) or "reasoning_usage" in payload:
                            usage = effort.usage(payload, level, local_model=RUNS[physical][0])
                            require(run.get("reasoning_usage", usage) == usage, "Unverified reasoning usage")
                            run.update(reasoning_effort=level, reasoning_usage=usage)
                        else:
                            require("reasoning_usage" not in run, "Unverified reasoning usage")
                    for field in ("reasoning_effort", "reasoning_usage", "token_usage", "truncated_count"):
                        if field in expected:
                            run.setdefault(field, expected[field])
                    if "solve_time" in expected:
                        run.setdefault("solve_time", expected["solve_time"])
                    else:
                        require("solve_time" not in run, "Unverified solve_time")
                    require(run.get("exact_match_ar") == expected.get("exact_match_ar"), "Unverified parity")
                    require(run.get("index_v1") == expected.get("index_v1"), "Unverified variant metadata")
                    if "index_v1" in run:
                        digest = run["index_v1"]["protocol_sha256"]
                        protocol = effort.manifest(read, revision, level, digest)
                        harness = read("scripts/eval_broad.py", grader_revision(level, digest))
                        verify_fire_inputs(protocol, eval_payload(raw), harness)
            for field, value in expected.items():
                if field != "source":
                    require(run.get(field) == value, f"Artifact mismatch in {key} {field}")

    for key, src in report.get("concurrency_sweep", {}).items():
        require(set(src) == {"artifact", "sha256", "revision", "measured_at"}, f"{key}: unexpected sweep metadata")
        raw = read(src["artifact"], revision)
        require(hashlib.sha256(raw).hexdigest() == src["sha256"], f"{key}: shared-use checksum mismatch")
        physical, level = ids[key]
        src["measurements"] = shared_measurements(physical, raw, report["speed"][key], level,
                                                  telemetry=needs_usage(key))


def validate_catalog(catalog):
    """Guard against a recipe accidentally showing another model's measurements."""
    for key, model in catalog["models"].items():
        require(re.fullmatch(r"[a-z0-9_-]+", key) and model["type"] in catalog["types"], "Invalid model ID or type")
        for field in ("title", "short", "maker", "family"):
            require(isinstance(model[field], str) and model[field].strip(), f"Missing {key} {field}")
        require(re.search(r"--max-seq [1-9][0-9]*\b", model["args"]), f"Missing context limit for {key}")
    for tier in catalog["tiers"]:
        seen = set()
        for pick in tier["picks"]:
            key = pick["model"]
            require(key in catalog["models"] and key not in seen, "Unknown or duplicate model in tier")
            seen.add(key)
            require(isinstance(catalog["install"].get(pick["launch"]), list), "Missing launch recipe")
            result = pick["result"]
            mappings = {"local" if tier["count"] == 1 else "unspecified": result} if isinstance(result, str) else result
            for topology, run in mappings.items():
                require(RUNS.get(run) == (key, tier["count"], topology), f"Wrong benchmark profile for {key}")


def test_summary(quality):
    """Each evaluated problem counts once. Only include the current profile's results."""
    if not quality:
        return None
    suites = {SUITES[k]: pair for k, pair in quality["scores"].items()}
    passed = sum(pair[0] for pair in suites.values())
    total = sum(pair[1] for pair in suites.values())
    return {"passed": passed, "total": total, "percent": f"{100 * passed / total:.1f}", "suites": suites}


def grader_revision(level, digest):
    return {"1": GRADER_REVISION, "1.1": effort.V11_REVISION,
            "1.2": effort.V12_REVISION, "1.3": effort.V13_REVISION,
            "1.4": effort.V14_REVISION, "1.5": effort.V15_REVISION,
            "1.6": effort.V16_REVISION}[effort.version(level, digest)]


def quality_index(quality, speed, level="none"):
    """Score only matching, complete releases. Diagnostics never affect the index."""
    metadata = quality.get("index_v1")
    release = metadata and effort.version(level, metadata["protocol_sha256"])
    if not release:
        return None
    if (quality.get("exact_match_ar") is not True or speed["source"]["kind"] != "sse"
            or not quality["source"].get("revision")
            or quality["source"]["revision"] != speed["source"].get("revision")):
        return None
    results = quality["scores"]
    if any(k not in results or results[k][1] != PROTOCOL_TOTALS.get(k) for k in QUALITY_V1):
        return None

    return {**fire_score(results), **({"version": release} if release != "1" else {}),
            "quantization": metadata["quantization"],
            "weightsRevision": metadata["weights_revision"], "engineRevision": quality["source"]["revision"]}


def fire_score(results):
    """Aggregate the four verified suites without assuming any serving hardware."""
    # Average simultaneous Wilson bounds. Bonferroni allows dependence across suites.
    z = NormalDist().inv_cdf(1 - .05 / (2 * len(QUALITY_V1)))
    low = high = mean = 0
    categories = {}
    for key, label in QUALITY_V1.items():
        passed, total = results[key]
        rate = passed / total
        denominator = 1 + z*z / total
        center = (rate + z*z / (2 * total)) / denominator
        half = z * math.sqrt(rate * (1 - rate) / total + z*z / (4 * total**2)) / denominator
        low += max(0, center - half)
        high += min(1, center + half)
        mean += rate
        categories[SUITES[key]] = label
    scale = 100 / len(categories)
    return {"score": round(mean * scale, 1), "range": [math.floor(low * scale), math.ceil(high * scale)],
            "categories": categories}


def compile_catalog(report, catalog, revision=None):
    validate(report)
    validate_catalog(catalog)
    # A release can retain previously verified cloud measurements. Always score
    # them with the same rule as local runs, even when the registry is unchanged.
    for reference in catalog.get("cloud", {}).get("models", []):
        if "solveTime" in reference:
            timing = {k: v for k, v in reference["solveTime"].items() if k != "score"}
            reference["solveTime"] = solve_summary(timing, reference["maker"])
    report, ids = expanded(report)
    results = {}
    defaults = {v["profile"]: slug for slug, v in report.get("variants", {}).items()
                if v.get("is_default") and v["status"] == "ready"}
    for key, run in report["speed"].items():
        if report.get("status", {}).get(key) != "ready":
            continue
        physical, level = ids[key]
        check_ready(key, run, report["quality"][key], catalog["models"][run["model"]], level)
        workload = "code_rust" if run["source"]["kind"] == "sse" else "coding"
        issues = run.get("workload_issues", {})
        def workload_metric(k):
            if k in issues:
                st = issues[k]["status"]
                return "Cut — token limit" if st == "cut" else "Short answer — fewer than 80 visible tokens"
            return f"{run['decode'][k]:,.1f} tok/s"
        metrics = {name: workload_metric(k) for k, name in WORKLOADS.items()
                   if k in run["decode"] and k != workload}
        for _, sample in sorted(run.get("prefill", {}).items(), key=lambda item: int(item[0])):
            metrics[f"Prefill, {sample['tokens']:,} tokens"] = f"{sample['tps']:,.1f} tok/s"
        for n, sample in sorted(run.get("concurrency", {}).items(), key=lambda item: int(item[0])):
            metrics[f"Aggregate, c={n}"] = f"{sample['aggregate']:,.1f} tok/s"
            metrics[f"Mean TTFT, c={n}"] = f"{sample['ttft_ms']:,.1f} ms"
        if "prefix_ms" in run:
            if run["prefix_ms"] is not None:
                metrics["Cached turn 2"] = f"{run['prefix_ms']:.1f} ms"
            if run.get("prefix_gain") is not None:
                metrics["Prefix reuse"] = f"{run['prefix_gain']:.2f}x"
        quality = report["quality"].get(key)
        scores = {SUITES[k]: f"{a}/{b} ({100*a/b:.1f}%)" for k, (a,b) in quality["scores"].items()} if quality else {}
        refs = report.get("references", {}).get(physical) or report.get("references", {}).get(run["model"], {})
        links = []
        repo = "https://github.com/swenor-consulting/fuego/blob/"
        if refs:
            links.append(refs["model_card"])
            if "drafter_card" in refs:
                links.append(refs["drafter_card"])
            for name, path in refs["harness"].items():
                links.append({"label": name.title() + " harness", "url": repo + (revision or "main") + "/" + path})
        for label, entry in (("Speed", run), ("Quality", quality)):
            if not entry:
                continue
            src = entry["source"]
            if src.get("artifact") and revision:
                links.append({"label": label + " run", "url": repo + revision + "/" + src["artifact"]})
            elif src["kind"] == "engine-report" and src.get("revision"):
                link = {"label": "Engine test report", "url": repo + src["revision"] + "/README.md"}
                if link not in links:
                    links.append(link)
        note = {"engine-report": "Published Fuego CLI results.", "cli": "Fuego CLI run.",
                "sse": "Fuego SSE run on the " + run["topology"] + " topology."}[run["source"]["kind"]]
        if physical == "muse2-ring":
            note = "Fuego SSE run on two directly connected Sparks."
        if run["topology"] == "unspecified":
            note += " The test did not specify the interconnect."
        if "measured_at" in run["source"]:
            note += " Measured " + run["source"]["measured_at"][:10] + " UTC."
        request = run.get("rust_request")
        if request:
            note += f" Rust test with {request['tokens']:,} input tokens and {request['output']:,} output tokens."
        exact = (quality or {}).get("exact_match_ar", run.get("exact"))
        stamps = [item["source"]["measured_at"] for item in (quality, run) if "measured_at" in item["source"]]
        results[key] = {"status": "ready", "references": links, "note": note, "topology": run["topology"],
                        "isDefault": defaults.get(physical, physical) == key,
                        "measuredAt": max(stamps, key=datetime.fromisoformat, default=None),
                        "qualityAt": quality["source"].get("measured_at"),
                        "speedAt": run["source"].get("measured_at"),
                        "hashes": {"eval": quality["source"]["sha256"], "speed": run["source"]["sha256"],
                                   "protocol": quality["index_v1"]["protocol_sha256"]},
                        "modelCard": refs["model_card"]["url"] if refs else None,
                        "firstTokenMs": request["ttft_ms"] if request else None,
                        "replyMs": request.get("total_ms") if request and request["output"] == 256 else None,
                        "promptTokens": request["tokens"] if request else None,
                        "decode": None if workload in issues else str(run["decode"][workload]),
                        "workload": WORKLOADS.get(workload, "CLI coding"),
                        "metrics": metrics, "exact": exact, "quality": scores,
                        "testSummary": test_summary(quality)}
        if issues:
            w_cuts = sum(1 for v in issues.values() if v["status"] == "cut")
            w_shorts = sum(1 for v in issues.values() if v["status"] == "short")
            w_rows = {}
            for wk, label in WORKLOADS.items():
                if wk in issues:
                    info = issues[wk]
                    w_rows[wk] = {"label": label, "status": info["status"], "output": info["output"],
                                  "firstTokenMs": info["ttft_ms"], "actualMs": info["total_ms"],
                                  "decode": info["decode_tps"],
                                  **({"seed": info["seed"]} if "seed" in info else {}),
                                  **({"reasoningTokens": info["reasoning_tokens"]} if "reasoning_tokens" in info else {})}
                else:
                    w_rows[wk] = {"label": label, "status": "complete", "decode": run["decode"][wk]}
            results[key]["stage3a"] = {"cuts": w_cuts, "shorts": w_shorts, "meanDecode": None, "workloads": w_rows}
        if "context_sweep" in run:
            results[key]["inputSizes"] = sweep_summary(run["context_sweep"]["sizes"], level)
            links.append({"label": "Context test", "url": repo + (revision or "main") + "/bench/muse_context_sweep.py"})
            links.append({"label": "Context test engine", "url": "https://github.com/swenor-consulting/fuego/commit/"
                          + run["context_sweep"]["revision"]})
        model_capacity = int(re.search(r"--max-seq (\d+)", catalog["models"][run["model"]]["args"])[1])
        if "max_seq" in run and run["max_seq"] != model_capacity:
            results[key]["maxSeq"] = run["max_seq"]
        shared = report.get("concurrency_sweep", {}).get(key)
        if shared and revision:
            limit = run.get("max_seq", model_capacity)
            require(all(test["maxSeq"] == limit for test in shared["measurements"].values()),
                    f"{key}: shared-use context differs from recipe")
            results[key]["shared"] = shared["measurements"]
            links.append({"label": "Shared use", "url": repo + revision + "/" + shared["artifact"]})
        if "reasoning_usage" in quality:
            results[key]["reasoningUsage"] = quality["reasoning_usage"]
        if physical != key:
            require("reasoning_usage" in quality, "Missing verified variant reasoning usage")
            results[key].update(profile=physical, reasoningEffort=level)
        index = quality_index(quality, run, level)
        if index and revision and catalog["models"][run["model"]]["type"] == "language":
            require(index["quantization"] == catalog["models"][run["model"]]["quantization"],
                    "Mismatched recipe and evaluated model quantization")
            results[key]["qualityV1"] = index
            if "solve_time" in quality:
                results[key]["solveTime"] = solve_summary(quality["solve_time"])
            for size, test in results[key].get("shared", {}).items():
                score = team_index(size, test)
                if score is not None:
                    results[key].setdefault("teamV2", {})[size] = score
                    results[key]["hashes"]["shared"] = shared["sha256"]
                    results[key]["sharedAt"] = shared["measured_at"]
            release = index.get("version", "1")
            if release != "1":
                results[key]["truncatedCount"] = quality["truncated_count"]
            grader = grader_revision(level, quality["index_v1"]["protocol_sha256"])
            links.append({"label": "FIRE grader", "url": repo + grader + "/scripts/eval_broad.py"})
            links.append({"label": "Quality protocol", "url": repo + revision + "/" + effort.path(level, release)})
    catalog["inProgress"] = {key: profile(key) for key in RUNS
                             if report.get("status", {}).get(key) == "tuning"}
    catalog["benchmarks"] = {k: r for k, r in results.items() if k in RUNS}
    variants = {k: r for k, r in results.items() if k not in RUNS}
    if variants:
        catalog["variants"] = variants
    else:
        catalog.pop("variants", None)
    return catalog


def coverage_report(report, catalog):
    """Generate the internal run checklist alongside each validated registry snapshot."""
    lines = [
        "# Fuego benchmark checklist", "",
        "Generated from engine registry `" + catalog.get("engineReport", "local") + "`. "
        "A gap means the registry lacks evidence for that setup. A test may already exist elsewhere.", "",
        "## Collect next", "",
        "Run the same GSM8K and HumanEval items on the setups missing them. "
        "Check for existing artifacts first. While tuning, use short regression checks. "
        "Run the publication suite on a stable build.", "",
        "| Profile | Connection | Math | Coding | Greedy parity | Mean first token, one user |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for key, item in report["speed"].items():
        counts = report["quality"].get(key, {}).get("scores", {})
        def score(suite):
            return "%s/%s" % tuple(counts[suite]) if suite in counts else "Missing"
        parity = {True: "Pass", False: "Failed", None: "Missing"}[
            report["quality"].get(key, {}).get("exact_match_ar", item.get("exact"))]
        latency = item.get("concurrency", {}).get("1", {}).get("ttft_ms")
        timing = "Missing" if latency is None else f"{latency:.1f} ms"
        lines.append(f"| `{key}` | {item['topology']} | {score('gsm8k')} | {score('humaneval')} | {parity} | {timing} |")
    lines += ["", "## Evidence to collect", ""]
    for key, item in report["speed"].items():
        if item["topology"] == "unspecified":
            lines.append(f"- Confirm the connection for `{key}` or rerun the switch and direct link separately.")
    for section in ("speed", "quality"):
        missing = [key for key in report["speed"]
                   if not report[section].get(key, {}).get("source", {}).get("artifact")]
        if missing:
            lines.append(f"- Archive sanitized {section} artifacts for " + ", ".join(missing) + ".")
    lines += [
        "", "Repeat the same coding prompts over streaming HTTP for every setup. Pin input and output lengths, "
        "tokenizer, sampling, concurrency, warmup, cache and thermal conditions. Record per-run timings, "
        "repeat counts, mean and tail latency. Keep terminal and streaming results distinct. "
        "A median cannot substitute for the mean.", "",
        "Record engine revision, exact model and draft weight revisions, quantization, reasoning mode, "
        "dataset and harness revisions, item IDs, prompts or their hashes, scoring rules, failures and timeouts. "
        "Store sanitized evidence with SHA-256 hashes and explicit parity results. "
        "Never reuse a quality score across unverified configurations.", "",
        "## Before reporting broader capability", "",
        "The v1 answer quality score equally weights MMLU-Pro, GPQA Diamond, LiveCodeBench and IFEval. "
        "Keep GSM8K and HumanEval separate. Only publish an index for a ready setup with complete "
        "results from the pinned protocol, recorded weights and matching engine revisions.", "",
        "Scored setups: " + (", ".join(k for k, r in catalog["benchmarks"].items() if "qualityV1" in r)
                            or "none") + ".", "",
    ]
    for suite, label in SUITES.items():
        if suite in ("gsm8k", "humaneval"):
            continue
        missing = [key for key in report["speed"] if suite not in report["quality"].get(key, {}).get("scores", {})]
        if missing:
            lines.append(f"- Collect {label} results for " + ", ".join(missing) + ".")
    lines += [
        "", "Keep speed and parity separate. Use task-specific measures for decision models.", "",
    ]
    return "\n".join(lines)


def candidate(key, revision, speed_raw, eval_raw):
    """Generate a registry fragment from two real artifacts. Never edit the snapshot."""
    require(revision and re.fullmatch("[0-9a-f]{40}", revision), "Supply the tested binary commit")
    report = json.loads(REPORT.read_text())
    catalog = json.loads(CATALOG.read_text())
    artifact = eval_payload(eval_raw)
    digest = artifact["index_v1"]["protocol_sha256"]
    require(json.loads(speed_raw).get("protocol_sha256", digest) == digest, "Wrong speed protocol")
    for section, name, (actual, record) in (
            ("speed", "speed", speed_json(speed_raw, revision, ready=True,
                                          telemetry=effort.version("none", digest) in effort.WITH_TELEMETRY)),
            ("quality", "eval", eval_log(eval_raw, revision))):
        require(actual == key, f"{key}: {name}.json belongs to {actual}")
        record["source"]["artifact"] = f"bench/results/runs/{key}/{name}.json"
        report[section][key] = record
    report.get("concurrency_sweep", {}).pop(key, None)
    report["status"][key] = "ready"
    check_eval_identity(key, artifact)
    effort.check_level(artifact, "none", required=False)
    if "reasoning_usage" in artifact:
        effort.usage(artifact, "none", local_model=RUNS[key][0])
    compile_catalog(report, catalog, revision)
    grader = grader_revision("none", digest)
    protocol = effort.manifest(engine_file, grader, "none", digest)
    verify_fire_inputs(protocol, artifact, engine_file("scripts/eval_broad.py", grader))
    for field in ("truncated_count", "token_usage", "reasoning_usage", "reasoning_effort", "solve_time"):
        report["quality"][key].pop(field, None)
    # The registry stores only summary measurements. Reconstruct timings from the artifacts on pull.
    speed = report["speed"][key]
    for field in ("rust_request", "context_sweep"):
        del speed[field]
    return {"version": 1, "references": {speed["model"]: report["references"][speed["model"]]},
            **{part: {key: report[part][key]} for part in ("status", "speed", "quality")}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--speed", type=Path, action="append", default=[], help="Fuego SSE JSON or DFlash-2 CLI output")
    parser.add_argument("--quality", type=Path, action="append", default=[], help="eval_fuego.py output")
    parser.add_argument("--revision", help="Engine commit for local test files")
    parser.add_argument("--engine-report", metavar="SHA", help="Import Muse tables from a pinned engine README")
    parser.add_argument("--pull", metavar="SHA", help="Use the engine's complete bench/results/v1.json at a commit")
    parser.add_argument("--check", action="store_true", help="Verify generated data without writing")
    parser.add_argument("--candidate", choices=RUNS, help="Validate one speed and evaluation pair and print a v1 fragment")
    parser.add_argument("--preflight", metavar="SHA", help="Verify a registry commit without writing or deploying")
    args = parser.parse_args()
    if args.candidate:
        require(not (args.preflight or args.pull or args.engine_report or args.check)
                and len(args.speed) == len(args.quality) == 1, "Supply one speed file and one evaluation file")
        print(json.dumps(candidate(args.candidate, args.revision, args.speed[0].read_bytes(),
                                   args.quality[0].read_bytes()), indent=2, allow_nan=False))
        return
    if args.preflight:
        require(not (args.pull or args.check or args.revision), "Use --preflight alone")
        args.pull = args.preflight
    require(not args.pull or not (args.speed or args.quality or args.engine_report), "Supply one source of truth")
    report = json.loads(engine_file("bench/results/v1.json", args.pull)) if args.pull else (
        json.loads(REPORT.read_text()) if REPORT.exists() else {"version": 1, "speed": {}, "quality": {}})
    if args.engine_report:
        speed, quality = readme_records(engine_file("README.md", args.engine_report), args.engine_report)
        report["speed"].update(speed)
        report["quality"].update(quality)
        report.setdefault("status", {}).update({key: "tuning" for key in speed})
    for section, paths in (("speed", args.speed), ("quality", args.quality)):
        seen = set()
        for path in paths:
            raw = path.read_bytes()
            reader = eval_log if section == "quality" else (speed_json if raw.lstrip().startswith(b"{") else cli_log)
            key, data = reader(raw, args.revision)
            require(key not in seen, "Choose only one run per profile")
            seen.add(key)
            report[section][key] = data
            report.get("concurrency_sweep", {}).pop(key, None)
            report.setdefault("status", {})[key] = "tuning"
    catalog = json.loads(CATALOG.read_text())
    if args.pull:
        validate(report)
        verify_artifacts(report, args.pull)
        # External comparisons are outside the public report.
        for ref in report.get("references", {}).values():
            ref.pop("baselines", None)
        for metrics in expanded(report)[0]["quality"].values():
            metrics.pop("reference_scores", None)
        for variant in report.get("variants", {}).values():
            if variant["status"] != "ready":
                for section in ("quality", "speed", "concurrency_sweep"):
                    variant.pop(section, None)
        catalog["engineReport"] = args.pull
    elif args.engine_report or args.speed or args.quality:
        catalog.pop("engineReport", None)
    catalog = compile_catalog(report, catalog, catalog.get("engineReport"))
    if args.preflight:
        published = [*catalog["benchmarks"], *catalog.get("variants", {})]
        print("Validated", args.pull, "ready profiles:", ", ".join(published) or "none")
        return
    def formatted(data):
        return json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False) + "\n"

    for path, content in ((REPORT, formatted(report)), (CATALOG, formatted(catalog)),
                          (COVERAGE, coverage_report(report, catalog))):
        if args.check:
            require(path.read_text() == content, f"Stale data in {path.name}")
        else:
            tmp = path.with_suffix(".tmp")
            tmp.write_text(content)
            tmp.replace(path)
    for key, result in catalog["benchmarks"].items():
        print(key, result["workload"], result["decode"], "tok/s", result["quality"] or "quality unreported")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, IndexError, TypeError, OSError, OverflowError, AttributeError) as error:
        raise SystemExit(f"Benchmark import stopped: {error}") from error
