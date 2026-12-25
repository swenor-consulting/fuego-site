# Fuego benchmark submission v1

Follow the [Fuego testing protocol](https://github.com/swenor-consulting/fuego/blob/main/bench/TESTING_PROTOCOL.md) to collect results. Use this checklist to submit them to the website. Stages 1 through 3 qualify a setup for single-user results. Stage 4 is required to publish shared-use measurements.

One submission covers one model, one Spark count, one connection and one Fuego build. A low result is valid. Missing evidence, competing workloads or a different test procedure invalidate the comparison. Keep incomplete work in `tuning`.

## Copy this run sheet

- [ ] Profile ID and physical connection recorded. For two Sparks, use `muse2` for a switch or `muse2-ring` for a direct cable.
- [ ] Tested binary commit, model and draft weight revisions, precision and recipe flags recorded. Use the same build across Spark counts to isolate the effect of hardware.
- [ ] Dedicated Sparks, thermal guard enabled, no overlapping workload or throttling. Record the time and any interruptions privately. Repeat an interrupted run in full.
- [ ] Fresh response cache for this build and setup. Preserve per-question outcomes privately for later comparisons. Never include prompts, answers, private addresses or hostnames in the registry.
- [ ] Save sanitized `speed.json` and `eval.json` under `bench/results/runs/PROFILE/`. Keep the model card and both harness links in the engine registry.
- [ ] Generate the registry entries from the files below. Review the build, connection and evidence before merging them. Never select a run because it has a higher score.

The operator checks workload isolation, binary provenance and cache freshness. The site cannot infer these facts from aggregate scores.

## Generate a candidate

From this repository, set the following variables to the actual run directory and full tested binary commit. The generator verifies the two artifacts and retrieves the reviewed protocol and grader with GitHub CLI. It writes a JSON fragment to standard output only. The fragment includes the profile status, measurements, checksums, paths and references. Merge the entries by key into the existing engine registry. Keep other profiles intact.

```sh
python3 -B tools/benchmarks.py --candidate muse2 \
  --revision "$ENGINE_SHA" \
  --speed "$RUN_DIR/speed.json" --quality "$RUN_DIR/eval.json"
```

## Automatic checks

| Evidence | Required for a ready Muse run |
| --- | --- |
| Identity | Same model, Spark count, mode, topology and engine revision across speed, sweep and evaluation. The registry records the tested binary commit. |
| Speed | Five timed streaming workloads with 256 output tokens each, four prefill sizes, concurrency at 1 and 4, and prefix reuse. |
| Context | Use `context_sweep.sizes` with 1024, 8192 and 32768. Each length has three fresh requests and three follow-ups. Set `output_budget` to 256 and `reasoning_effort` to `none`. Include model, setup, topology and engine_revision. |
| Timing | Each request contains a prompt ID, input, cached and output token counts, first-token time, decode rate and elapsed time. Require 256 output tokens and room in the recipe. The rate must agree with the final 255 tokens divided by seconds after the first token, allowing for rounding. |
| Parity | Require `exact_match_ar=true`, `parity_matched=5` and `parity_total=5`. These compare each setup to its own greedy output. |
| Quality | Require 60 results each for MMLU-Pro, GPQA Diamond, LiveCodeBench and IFEval. Verify the protocol, task lists, grader, weight revision metadata and precision. Keep 40 GSM8K and 20 HumanEval diagnostics separate. |

The importer reads the original flat sweep format too. The initial Muse 1 sweep recorded a checkout that changed only grading files. The importer recognizes that exact [reviewed difference](https://github.com/swenor-consulting/fuego/compare/84e1536f7ac36b5fcf2739fa78116143b8d37e3e...65de0e11f3e45d6d1406004877955b3894d763e6) by both commits and the archived file checksum.

## Check a proposed engine commit

Use the full commit containing the registry and artifacts. This may differ from the tested binary commit. Run before merging.

```sh
python3 -B tools/benchmarks.py --preflight "$REGISTRY_SHA"
```

A nonzero exit rejects the submission without writing site files. For example, `muse2: 8192 fresh trial 2 needs exactly 256 output tokens` identifies the request to investigate. Correct the source or collect the missing measurements. Do not fill gaps with results from another run. The publication command repeats these checks against the actual registry and source files before deployment.

## Shared use

The optional top-level `concurrency_sweep` maps each profile to the artifact path, SHA-256, tested build and UTC measurement time. The importer checks the separate `concurrency_sweep.json` against the approved model, connection, build, context length and fresh single-user trials. Use the same task mix, input size and 256-token output budget at each load. The earlier 128-token mixed-task diagnostics cannot establish a peak.

Test 1, 2, 4 and 8 simultaneous requests when safe. Compare each doubling against the best earlier doubling. If total output drops or ties, repeat that level with three fresh batches. Keep the first pass in `recheck_initial_repeats`, the second in `repeats` and set `rechecked` to true. Use a distinct prompt ID for every request across both passes and all levels. For fresh Muse prompts, only zero or 68 cached tokens are allowed.

At 2 and 4 agents, continue after a confirmed dip or tie. Keep the best earlier result as the comparison point. From 8 agents onward, double again whenever the final pass beats the previous best. Stop doubling when the recheck confirms a dip or tie. Refine the gap between the best doubling and its nearest tested doubling on each side, including a rejected upper boundary. Test each midpoint where an integer fits.

A confirmed capacity rejection or a safety limit may stop the sweep before 8 agents. Resume interrupted batches before publication. Record the reason for stopping and omit unattempted counts. A safety stop cannot establish a maximum. Set `peak_confirmed` to false for a safety stop and true for a confirmed decline, tie or capacity limit.

Only two independent, explicit server capacity rejections qualify for `{"status":"capacity_exceeded","reason":"server_capacity","confirmed":true}`. A rejected level has no speed. Discard runs with network errors, invalid token counts or missing usage data. Never publish raw exceptions.

Each completed level has three batches. For each batch divide all output tokens by the seconds from launch to the last completed response, including queue time. Rank by the median of the unrounded rates, including the intermediate counts. Break exact ties in favor of fewer users. Per person is this rate divided by the number of simultaneous requests. It describes an average over the entire batch. Individual writing speed is measured after first text. Report the median and slowest individual completion times to expose delays. None of these measures affect FIRE.

## Productive concurrency v1

Use the [engine protocol](https://github.com/swenor-consulting/fuego/blob/main/bench/TESTING_PROTOCOL.md) for collection. The website derives these results from checked requests for each setup and input size independently. A future cloud submission needs the same per-request evidence to qualify. A subscription limit alone tells us nothing about responsiveness.

1. Set the wait budget to 2,000 ms for 1,024 input tokens, 5,000 ms for 8,192 or 15,000 ms for 32,768. Include queue time. A faster solo run leaves these targets unchanged.
2. For each completed level, including solo, pool all requests in the three final repeats. Keep any initial recheck pass for audit only. For each request compute `writing = min(1, max(0, decode_tps / 10))` and `wait = min(1, budget_ms / max(ttft_ms, 0.000001))`. Its credit is `writing * wait`.
3. Take the arithmetic mean of the individual credits. Multiply that mean by the number of concurrent agents to get the effective agent count and by the median total tok/s to get usable throughput. Round only for display.
4. Use the highest usable throughput, breaking exact ties toward fewer agents. Take the arithmetic mean wait for first text at that same level. Independently select the highest effective agent count across all levels.
5. For an effective count `n <= 1`, capacity earns zero. For `1 < n <= 16` it earns `20 * log2(n)`. Above 16 it earns `100 - 320 / n`. Use fractional counts directly. Missing evidence or a safety stop yields no capacity score.

The importer preserves the raw peak in `bestUsers`. Each point records `meanWeight`, `usableTotal` and `effectiveAgents`. The separate `productiveV1` object records the wait budget, writing target, best adjusted output and its mean wait, highest effective capacity and its measured group size, and capacity score. Safety-limited observations stay internal.

### Speed Score inputs

| Input | Weight | Measurement |
| --- | ---: | --- |
| Solo wait | 15% | Median first text time for one agent |
| Wait under load | 10% | Mean first text time at the best adjusted total |
| Solo writing | 30% | Median writing rate for one agent |
| Usable output | 35% | Highest median total multiplied by its mean credit |
| Agent capacity | 10% | Diminishing credit for the highest effective agent count |

These v1 weights and half-credit points are fixed for every model, topology, input length and test date. They are reference targets, independent of the current leaderboard. One writer at 50 tok/s and two such writers sharing 100 tok/s set the scale.

- Each wait in seconds earns `100 / (1 + seconds)`. A 250 ms wait earns 80 points and one second earns 50.
- Solo writing earns `100 * tok_s / (tok_s + 50)`.
- Adjusted group output earns `100 * usable_tok_s / (usable_tok_s + 100)`.
- Use the effective agent capacity curve above. Sum the five weighted scores at full precision, then round to one decimal.

Publish `speedV1[size]` only with verified FIRE, fresh solo measurements and a matching confirmed group sweep for that setup and size. A confirmed decline or repeated capacity rejection qualifies. After a safety stop, publish only the verified solo reply time for that size. Never redistribute missing weights or borrow another size’s measurements. FIRE is independent of speed.

## Thinking variants

Keep the existing local maps for Off. The original Muse runs with pinned Off protocols and explicit Off context sweeps predate usage reporting. Never infer Off from a missing count or from a Low run that happened to use zero thinking tokens.

Add optional `variants` to the local registry. Each key is a unique slug, separate from the physical profile. For example, a planned measurement can start as follows.

```json
{
  "variants": {
    "muse2-high": {
      "profile": "muse2",
      "reasoning_effort": "high",
      "status": "tuning"
    }
  }
}
```

For ready variants include separate `speed`, `quality` and optional `concurrency_sweep` entries in the same object, using the existing record shapes. Store files in `bench/results/runs/<slug>/`. The setup field inside artifacts names the physical profile. Only model references and hardware templates are shared. A missing sweep cannot inherit a Speed Score. The existing candidate generator targets Off. Use registry preflight to check a proposed variant.

Use `none`, `low`, `medium`, `high`, `xhigh`, `max`, `adaptive` or `enabled` only where supported. Muse accepts Off through High. Use the same setting in every request and include it in the eval, speed, context sweep and shared sweep artifacts. Pin the original FIRE protocol for Off and `quality_v1_protocol_<effort>.json` for the other variants, using the exact SHA-256 values in [the reader](../tools/effort.py). Keep the local digest in `quality.index_v1.protocol_sha256`. All eight protocols use identical questions and grading.

Each new eval artifact must supply `reasoning_usage` with integer fields `requests`, `reported`, `nonzero`, `total_tokens` and `max_tokens`. Both counts must cover all 240 FIRE requests. Exclude diagnostics. Each timed workload, fresh and follow-up trial and individual shared request must supply a nonnegative integer `reasoning_tokens`. Off requires zero throughout. Keep unknown counts in tuning. Reasoning time counts toward the first visible text and total duration. Only visible output counts toward the 256 tokens.

## Cloud references

Use subscription clients with tools and web search disabled. Include the actual client overhead in both timing and input counts. Record the UTC measurement date on each artifact and the returned model version when available. Keep the original test plan and every attempt. Never select requests after seeing the results.

Keep the registry's original top-level Off protocol digest. Use a unique slug for each provider, model, snapshot and effort. Include `reasoning_effort` in each ready entry and both artifacts, with matching `protocol_sha256` in the entry and eval. Never reinterpret an adaptive run as Off. Retain measured dates and exact returned versions.

A ready model needs both a complete pinned FIRE evaluation and at least one comparable speed test. Keep the existing v1 identity fields, settings, dates and file hashes. Each published size in `speed.json` needs three distinct, preselected requests in `sizes.<size>.fresh`. Set `output_budget` to 256. Each request must include all of the following.

| Field | Evidence |
| --- | --- |
| `prompt_id` | Distinct sanitized request identifier |
| `prompt_tokens` | Provider count including client instructions and schemas, within 32 of 1024, 8192 or 32768. Optional `short` uses the standard short Rust request with a 103-token target. |
| `completion_tokens` | Exactly 256 visible output tokens on a successful request |
| `token_source` | `provider` for measured usage |
| `reasoning_tokens` | Measured nonnegative integer, always zero for Off |
| `delivery` | `streamed` with independently observable visible text during generation |
| `ttft_ms`, `total_ms` | Elapsed milliseconds from submission to first visible text and to completion |
| `decode_tps` | `255000 / (total_ms - ttft_ms)`, allowing for timestamp and rate rounding |

Natural endings qualify only when all three planned trials meet the same requirements. Omit unsupported sizes. If there is no qualifying size, use `status="tuning"` with the dated FIRE artifact and `eval_sha256`. The importer skips tuning entries entirely.

Save other measurements separately in `bench/results/runs/cloud/<slug>/observations.json` with optional registry field `observations_sha256`. Use the same identity, settings and timestamp fields. Retain the actual visible output length and total elapsed time. Mark unknown reasoning usage as null. For streamed observations with reliable timing and more than one output token, use `1000 * (completion_tokens - 1) / (total_ms - ttft_ms)`. For buffered output set `delivery="buffered"` and omit both first-text time and writing rate. Never extrapolate a 256-token time or infer tokens from chunks.

### Optional FIRE cost evidence

For a cloud evaluation, include `token_usage` in the hashed eval artifact when the provider reported exact counts for every FIRE request. Set integer `requests` and `reported` to 240. Count all input tokens including client instructions and cache hits in `input_tokens`. Record the longest single input in `max_input_tokens` and the sum of visible output tokens in `output_tokens`. Keep thinking tokens exclusively in `reasoning_usage.total_tokens`. Exclude diagnostics, speed trials and retries. Never estimate missing counts.

The site applies standard uncached rates to these totals. It omits the FIRE cost when counts are incomplete or inconsistent or a request exceeds the supported price tier. Prices do not affect eligibility or scores.
