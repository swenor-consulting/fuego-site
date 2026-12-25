"""Verify subscription measurements independently of Spark runs and installation data."""
from datetime import datetime
import hashlib
import effort
import json
import re
from statistics import median

from benchmarks import (CONTEXT_SIZES, GRADER_REVISION,
                        PROTOCOL_TOTALS, check_timing, count, engine_file, fire_score, positive,
                        require, test_summary, validate_counts, verify_fire_inputs)

REGISTRY = "bench/results/cloud_v1.json"
# The pinned short Rust request uses 103 input tokens on the released Muse setups.
INPUT_TARGETS = {size: int(size) for size in CONTEXT_SIZES} | {"short": 103}
MODELS = {
    "OpenAI": {"gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"},
    "Anthropic": {"claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"},
    "Google": {"gemini-4-neon", "gemini-4-carbon"},
}


def timestamp(value):
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z", value),
            "Expected a UTC measurement timestamp")
    return datetime.fromisoformat(value)


def timings(speed, level="none"):
    require(type(speed["output_budget"]) is int and speed["output_budget"] == 256, "Wrong output budget")
    sizes = speed["sizes"]
    require(isinstance(sizes, dict) and sizes and set(sizes) <= INPUT_TARGETS.keys(), "Invalid input sizes")
    results = {}
    for size, turns in sizes.items():
        trials = turns["fresh"]
        require(isinstance(trials, list) and len(trials) == 3, f"{size}: need three new requests")
        ids = set()
        for i, trial in enumerate(trials, 1):
            label = f"{size} request {i}"
            prompt = trial["prompt_id"]
            require(isinstance(prompt, str) and prompt.strip() and prompt not in ids, label + ": invalid prompt ID")
            ids.add(prompt)
            require(trial.get("delivery") == "streamed", label + ": need a streamed reply")
            require(trial.get("token_source") == "provider", label + ": need provider token counts")
            effort.trial(trial, level)
            tokens = count(trial["prompt_tokens"])
            require(abs(tokens - INPUT_TARGETS[size]) <= 32, label + ": wrong input length")
            require(count(trial["completion_tokens"]) == 256, label + ": need exactly 256 visible tokens")
            require(positive(trial["total_ms"]) > positive(trial["ttft_ms"]), label + ": invalid elapsed time")
            check_timing({**trial, "output": 256}, positive(trial["decode_tps"]), label)
        results[size] = {field: median(t[key] for t in trials) for field, key in (
            ("replyMs", "total_ms"), ("firstTokenMs", "ttft_ms"),
            ("decode", "decode_tps"), ("promptTokens", "prompt_tokens"))}
    return results


def reference(slug, entry, revision, protocol, harness):
    require(re.fullmatch(r"[a-z0-9][a-z0-9.-]{0,79}", slug) and ".." not in slug, "Invalid cloud slug")
    provider, model = entry["provider"], entry["model_id"]
    level = entry["reasoning_effort"]
    require(entry["protocol_sha256"] == effort.DIGESTS[level], "Wrong cloud effort protocol")
    require(model in MODELS.get(provider, ()), "Unknown cloud model or provider")
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 .()+-]{0,59}", entry["display_name"]), "Invalid display name")
    folder = f"bench/results/runs/cloud/{slug}/"

    def artifact(kind):
        raw = engine_file(folder + kind + ".json", revision)
        require(hashlib.sha256(raw).hexdigest() == entry[kind + "_sha256"], f"{kind} checksum mismatch")
        return json.loads(raw)

    evaluation, speed = artifact("eval"), artifact("speed")
    versions = set()
    for item in (entry, evaluation, speed):
        effort.check_level(item, level)
        require(item.get("protocol_sha256", entry["protocol_sha256"]) == entry["protocol_sha256"],
                "Mismatched cloud protocol")
        require(item["model_id"] == model and item["access_path"] == "subscription-cli"
                and item["tools_enabled"] is False and item["web_search_enabled"] is False,
                "Wrong model, access path or tool settings")
        if item.get("model_version") is not None:
            require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/+ -]{0,99}", item["model_version"]),
                    "Invalid model version")
            versions.add(item["model_version"])
    require(len(versions) <= 1, "Different cloud model versions")
    require(timestamp(entry["measured_at"]) == max(timestamp(evaluation["measured_at"]),
                                                  timestamp(speed["measured_at"])), "Measurement dates disagree")
    require(evaluation["protocol_sha256"] == entry["protocol_sha256"], "Wrong evaluation protocol")
    usage = effort.usage(evaluation, level)
    verify_fire_inputs(protocol, evaluation, harness)
    scores = evaluation["scores"]
    validate_counts(scores)
    require({key: score[1] for key, score in scores.items()} == PROTOCOL_TOTALS, "Need all 240 FIRE questions")
    repo = "https://github.com/swenor-consulting/fuego/blob/"
    return {"slug": slug, "reasoningEffort": level, "reasoningUsage": usage,
            "modelId": model, "title": entry["display_name"], "maker": provider,
            "version": next(iter(versions), None), "measuredAt": entry["measured_at"],
            "qualityAt": evaluation["measured_at"], "speedAt": speed["measured_at"],
            "qualityV1": fire_score(scores), "testSummary": test_summary(evaluation),
            "timings": timings(speed, level),
            "references": [{"label": "Quality run", "url": repo + revision + "/" + folder + "eval.json"},
                           {"label": "Speed run", "url": repo + revision + "/" + folder + "speed.json"},
                           {"label": "FIRE protocol", "url": repo + effort.MANIFEST_REVISION + "/" + effort.path(level)}]}


def compile_cloud(revision):
    registry = json.loads(engine_file(REGISTRY, revision))
    require(type(registry["version"]) is int and registry["version"] == 1
            and registry["protocol_sha256"] == effort.DIGESTS["none"], "Unknown cloud registry or FIRE protocol")
    protocols = {}
    harness = engine_file("scripts/eval_broad.py", GRADER_REVISION)
    models = {}
    for slug, entry in registry["models"].items():
        require(entry["status"] in ("planned", "tuning", "ready"), "Invalid cloud status")
        if entry["status"] != "ready":
            continue
        try:
            level = entry["reasoning_effort"]
            if level not in protocols:
                protocols[level] = effort.manifest(engine_file, effort.MANIFEST_REVISION, level, entry["protocol_sha256"])
            result = reference(slug, entry, revision, protocols[level], harness)
            identity = (result["maker"], result["modelId"], result["version"], level)
            require(identity not in models, "Duplicate cloud model and effort")
            models[identity] = result
        except (ValueError, KeyError, TypeError) as error:
            raise ValueError(f"{slug}: {error}") from error
    return {"revision": revision, "models": list(models.values())}
