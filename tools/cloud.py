"""Verify subscription measurements independently of Spark runs and installation data."""
from datetime import datetime
import hashlib
import effort
import json
import re
from statistics import median

from benchmarks import (CONTEXT_SIZES, GRADER_REVISION,
                        PROTOCOL_TOTALS, check_timing, count, engine_file, fire_score, positive,
                        require, solo_score, solve_summary, test_summary, validate_counts, verify_fire_inputs)

REGISTRY = "bench/results/cloud_v1.json"
# The pinned short Rust request uses 103 input tokens on the released Muse setups.
INPUT_TARGETS = {size: int(size) for size in sorted(CONTEXT_SIZES, key=int)} | {"short": 103}
MODELS = {
    "OpenAI": {"gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"},
    "Anthropic": {"claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"},
    "Google": {"gemini-4-neon", "gemini-4-carbon"},
}
CONTEXT_DOCS = {
    "OpenAI": {"openai.com", "developers.openai.com", "platform.openai.com", "help.openai.com"},
    "Anthropic": {"anthropic.com", "www.anthropic.com", "docs.anthropic.com", "platform.claude.com",
                  "docs.claude.com", "support.claude.com", "claude.com"},
    "Google": {"ai.google.dev", "aistudio.google.com", "cloud.google.com", "docs.cloud.google.com",
               "deepmind.google", "developers.google.com"},
}


# Standard uncached USD per million input and output tokens, and the longest
# input for which we apply this rate. Pricing never changes chart eligibility.
ANTHROPIC = "https://platform.claude.com/docs/en/about-claude/pricing#model-pricing"
OPENAI = "https://developers.openai.com/api/docs/pricing"
GOOGLE = "https://aistudio.google.com/docs/pricing#"
RATES = {
    "claude-haiku-5-5": (0.10, 0.50, 100_000, ANTHROPIC),
    "claude-sonnet-5-6": (2, 10, 1_000_000, ANTHROPIC),
    "claude-opus-5-6": (4, 20, 1_000_000, ANTHROPIC),
    "claude-fable-5-2": (8, 40, 1_000_000, ANTHROPIC),
    "gpt-6-luna": (0.10, 0.50, 272_000, OPENAI),
    "gpt-6.1-terra": (1, 5, 272_000, OPENAI),
    "gpt-6.2-sol": (2, 10, 272_000, OPENAI),
    "gpt-6.3-astra": (8, 40, 272_000, OPENAI),
    "gemini-4-neon": (3, 15, 1_000_000, GOOGLE + "gemini-4-neon"),
    "gemini-4-carbon": (4, 20, 1_000_000, GOOGLE + "gemini-4-carbon"),
}


def api_pricing(model, evaluation):
    if model not in RATES:
        return None
    incoming, outgoing, limit, source = RATES[model]

    def cost(inputs, outputs, copies=1):
        # Keep rates in cents during multiplication, round only for display.
        return (inputs * round(incoming * 100) + outputs * round(outgoing * 100)) * copies / 100_000_000

    price = {"inputPerMillion": incoming, "outputPerMillion": outgoing,
             "source": source, "checkedAt": "2026-12-25",
             "perThousand": {size: cost(tokens, 256, 1000) for size, tokens in INPUT_TARGETS.items()
                             if tokens <= limit}}
    # Codex adds thousands of client instructions to every question. Billing
    # those as API inputs would overstate the cost of the FIRE prompts.
    if model in MODELS["OpenAI"]:
        return price
    # Aggregates alone cannot price a run that crosses a provider's rate tier.
    usage = evaluation.get("token_usage")
    fields = ("requests", "reported", "input_tokens", "output_tokens", "max_input_tokens")
    if (isinstance(usage, dict) and all(type(usage.get(k)) is int and usage[k] > 0 for k in fields)
            and usage["requests"] == usage["reported"] == 240
            and usage["max_input_tokens"] <= limit
            and usage["max_input_tokens"] + 239 <= usage["input_tokens"] <= 240 * usage["max_input_tokens"]
            and usage["output_tokens"] <= 180 * 512 + 60 * 768):  # FIRE v1 visible output budgets
        inputs, visible = usage["input_tokens"], usage["output_tokens"]
        thinking = evaluation["reasoning_usage"]["total_tokens"]
        price.update(fireUsd=cost(inputs, visible + thinking), fireInput=inputs, fireVisible=visible)
    return price


def timestamp(value):
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z", value),
            "Expected a UTC measurement timestamp")
    return datetime.fromisoformat(value)


def timings(speed, level="none"):
    # output_budget is the stream comparison length. Only max_tokens limits generation.
    target = count(speed["output_budget"])
    require(target == 256, "Wrong output budget")
    limit = count(speed["max_tokens"]) if "max_tokens" in speed else None
    sizes = speed["sizes"]
    require(isinstance(sizes, dict) and sizes and set(sizes) <= INPUT_TARGETS.keys(), "Invalid input sizes")
    if speed.get("model_id") in MODELS["OpenAI"]:
        require(set(sizes) <= {"8192", "32768"}, "Codex client overhead exceeds the smaller input sizes")
    results = {}
    for size, turns in sizes.items():
        trials = turns["fresh"]
        require(isinstance(trials, list) and len(trials) == 3, f"{size}: need three new requests")
        ids, measured = set(), []
        delivery = trials[0].get("delivery")
        require(delivery in ("streamed", "buffered"), f"{size}: invalid delivery")
        for i, trial in enumerate(trials, 1):
            label = f"{size} request {i}"
            prompt = trial["prompt_id"]
            require(isinstance(prompt, str) and prompt.strip() and prompt not in ids, label + ": invalid prompt ID")
            ids.add(prompt)
            require(trial.get("delivery") == delivery, label + ": inconsistent delivery")
            require(trial.get("token_source") == "provider", label + ": need provider token counts")
            effort.trial(trial, level)
            tokens = count(trial["prompt_tokens"])
            require(abs(tokens - INPUT_TARGETS[size]) <= 32, label + ": wrong input length")
            visible = count(trial["completion_tokens"])
            require(visible >= 80, label + ": need at least 80 visible tokens")
            require(limit is None or visible <= limit, label + ": reply exceeds max_tokens")
            if "finish_reason" in trial:
                require(trial["finish_reason"] in ("stop", "length", "end_turn", "max_tokens"),
                        label + ": incomplete reply")
            elapsed = positive(trial["total_ms"])
            sample = {"actualMs": elapsed, "promptTokens": tokens, "completionTokens": visible,
                      "reasoningTokens": trial["reasoning_tokens"], "effectiveTps": positive(1000 * visible / elapsed)}
            if delivery == "buffered":
                require("ttft_ms" not in trial and "decode_tps" not in trial,
                        label + ": buffered delivery cannot measure first token or writing speed")
            else:
                wait, rate = positive(trial["ttft_ms"]), positive(trial["decode_tps"])
                require(elapsed > wait, label + ": invalid elapsed time")
                check_timing({**trial, "output": visible}, rate, label)
                # Scale only the stream after the first token, without rounding the rate.
                standardized = elapsed if visible == target else wait + (elapsed - wait) * (target - 1) / (visible - 1)
                sample.update(replyMs=standardized, firstTokenMs=wait, decode=rate)
            measured.append(sample)
        summary = {field: median(t[field] for t in measured) for field in measured[0]}
        results[size] = dict(summary, delivery=delivery, trials=measured, soloScore=solo_score(summary["effectiveTps"]))
    return results


def reference(slug, entry, revision, protocol, harness):
    require(re.fullmatch(r"[a-z0-9][a-z0-9.-]{0,79}", slug) and ".." not in slug, "Invalid cloud slug")
    provider, model = entry["provider"], entry["model_id"]
    level = entry["reasoning_effort"]
    require(entry["protocol_sha256"] == effort.DIGESTS[level], "Wrong cloud effort protocol")
    require(model in MODELS.get(provider, ()), "Unknown cloud model or provider")
    default = entry.get("is_default", False)
    require(type(default) is bool, "Invalid is_default flag")
    context_limit, source = None, None
    if "context_limit" in entry or "context_source_url" in entry:
        context_limit = count(entry.get("context_limit"))
        source = entry.get("context_source_url")
        match = isinstance(source, str) and re.fullmatch(r"https://([a-z0-9.-]+)/[A-Za-z0-9._~:/?#%=&+-]+", source)
        require(match and match[1] in CONTEXT_DOCS[provider], "Expected official context documentation")
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 .()+-]{0,59}", entry["display_name"]), "Invalid display name")
    folder = f"bench/results/runs/cloud/{slug}/"

    def artifact(kind):
        raw = engine_file(folder + kind + ".json", revision)
        require(hashlib.sha256(raw).hexdigest() == entry[kind + "_sha256"], f"{kind} checksum mismatch")
        return json.loads(raw)

    evaluation, speed = artifact("eval"), artifact("speed")
    require(isinstance(speed["sizes"], dict) and set(speed["sizes"]).intersection(CONTEXT_SIZES),
            "Need a measured 1K, 8K or 32K input")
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
    solve = solve_summary(evaluation["solve_time"], provider) if "solve_time" in evaluation else None
    return {"slug": slug, "reasoningEffort": level, "reasoningUsage": usage,
            **({"solveTime": solve} if solve else {}),
            "modelId": model, "title": entry["display_name"], "maker": provider,
            "isDefault": default, "contextLimit": context_limit, "contextSource": source,
            "hashes": {kind: entry[kind + "_sha256"] for kind in ("eval", "speed", "protocol")},
            "version": next(iter(versions), None), "measuredAt": entry["measured_at"],
            "qualityAt": evaluation["measured_at"], "speedAt": speed["measured_at"],
            "qualityV1": fire_score(scores), "testSummary": test_summary(evaluation),
            "timings": timings(speed, level), "apiPricing": api_pricing(model, evaluation),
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
    defaults = set()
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
            if result["isDefault"]:
                require(identity[:2] not in defaults, "Duplicate cloud model default")
                defaults.add(identity[:2])
            models[identity] = result
        except (ValueError, KeyError, TypeError) as error:
            raise ValueError(f"{slug}: {error}") from error
    return {"revision": revision, "models": list(models.values())}
