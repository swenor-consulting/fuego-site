# Fuego benchmark submission v1

Follow the [Fuego testing protocol](https://github.com/swenor-consulting/fuego/blob/main/bench/TESTING_PROTOCOL.md) to collect results. Use this checklist to submit them to the website. Local stages 1 through 3 qualify a setup for Solo. Add stage 4 for Team. [Cloud submissions](#cloud-references) qualify for Solo.

Each local submission covers one model, one thinking level, one Spark count, one connection and one Fuego build. A low result is valid. Missing evidence, competing workloads or a different test procedure invalidate the comparison. Keep incomplete work in `tuning`.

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
| Context | Use `context_sweep.sizes` with 1024, 8192 and 32768. Each length has three fresh requests and three follow-ups. Set `output_budget` to 256 and `reasoning_effort` to the tested setting, using `none` for Off. Include `model`, `setup`, `topology` and `engine_revision`. |
| Timing | Each request contains a prompt ID, input, cached and output token counts, first-token time, decode rate and elapsed time. Require 256 output tokens and room in the recipe. The rate must agree with the final 255 tokens divided by seconds after the first token, allowing for rounding. |
| Parity | Require `exact_match_ar=true`, `parity_matched=5` and `parity_total=5`. These compare each setup to its own greedy output. |
| Quality | Require 60 results each for MMLU-Pro, GPQA Diamond, LiveCodeBench and IFEval. Verify the protocol, task lists, grader, weight revision metadata and precision. Keep 40 GSM8K and 20 HumanEval diagnostics separate. |

Fresh prompts start uncached, except for Muse's fixed 68-token header. Pair each follow-up with its original request. Muse reuses the prompt and reply within four tokens. DeepSeek restores the prompt on an even token boundary, dropping at most two tokens, then processes the reply and new question. The follow-up adds at most 128 tokens.

The importer reads the original flat sweep format too. The initial Muse 1 sweep recorded a checkout that changed only grading files. The importer recognizes that exact [reviewed difference](https://github.com/swenor-consulting/fuego/compare/84e1536f7ac36b5fcf2739fa78116143b8d37e3e...65de0e11f3e45d6d1406004877955b3894d763e6) by both commits and the archived file checksum.

## Check a proposed engine commit

Use the full commit containing the registry and artifacts. This may differ from the tested binary commit. Run before merging.

```sh
python3 -B tools/benchmarks.py --preflight "$REGISTRY_SHA"
```

A nonzero exit rejects the submission without writing site files. Investigate the reported request and correct the source or collect the missing measurements. Do not fill gaps with results from another run. The publication command repeats these checks against the actual registry and source files before deployment.

## Quality Score and Solo Speed Score

FIRE v1 gives equal weight to four 60-question suites. Average MMLU-Pro accuracy, GPQA Diamond accuracy, LiveCodeBench pass@1 and IFEval strict prompt accuracy. Multiply by 100 and round once to one decimal. Use the reviewed task IDs and grader for the selected effort. Speed, price and hardware do not affect quality.

Solo uses three fresh trials for each input size. The chart opens at 8K. Measure 1K, 8K and 32K as 1,024, 8,192 and 32,768 input tokens, allowing 32 tokens either way. Follow-ups and short diagnostic requests never contribute to Solo.

1. For each request calculate `1000 * completion_tokens / total_ms`. Count only visible output tokens. Start timing at submission and include queueing, thinking, client overhead and delivery through the last visible token.
2. Take the median of the three unrounded rates to get `R`. Dividing median length by median duration can produce a different answer.
3. Calculate `100 * R / (50 + R)` and round once to one decimal. A rate of 50 visible tokens per elapsed second earns 50 points.

Apply the same calculation to local, streamed cloud and buffered cloud results. Separately report actual length and elapsed time. Streamed trials also support a measured first-text wait, writing rate and standardized 256-token estimate. The estimate never enters the score.

## FIRE solve times

Add `solve_time` to the checksummed `eval.json` and refresh its registry hash. Keep the original test date. The local `quality_v1_2_protocol*.json` manifests and grader are pinned at `8c14c41285c1558466fdf0a5c516d3205dde5da1`. These preserve the v1.1 questions, decoding and grading, and require timing. Earlier run files may omit the entire field. Do not change any existing protocol pins.

- Set `requests` and `reported` to the measured integer counts. Both must be 240. Use the successful generation for each graded task ID, including incorrect and cut-off answers. Exclude retries, backoff, preparation, local answer cache reads and grading. Preserve the original recorded durations when backfilling.
- Record `clock` as `http_submit_to_body` for Spark HTTP submission through complete body read, `claude_launch_to_exit` for Claude process launch through exit, or `codex_turn_to_exit` for Codex turn submission through exit. Only Claude includes client startup.
- Report positive finite milliseconds in `total_ms`, `mean_ms`, `median_ms`, `p90_ms` and `by_suite_mean_ms`. Sum all 240 individual durations for the total. Average the two middle observations for the median and take the 216th sorted value for p90. Supply means for `gpqa`, `mmlu_pro`, `ifeval` and `livecodebench`, each over 60 questions. Keep at least three decimal places of precision. Both the total divided by 240 and the average of suite means must agree with the reported mean within 0.01 ms.
- The reader computes `effective_ms = (median_ms + p90_ms) / 2` and then `Solve Speed = 1,000,000 / (10,000 + effective_ms)`. Combine the measured durations before scoring and keep full precision through the Best value calculation. Report the mean in Proof and use it to validate totals. The mean carries no weight in the score.

## Local FIRE protocols

The [reader](../tools/effort.py) verifies the exact file checksum for each thinking level and checks the grader from the pinned commit. Keep all earlier pins immutable. Cloud references retain their original generation and grading protocol.

| Local manifest family | Pinned engine commit | Thinking temperature | Grading and timing |
| --- | --- | --- | --- |
| `quality_v1_1` | `cc46a55d75d09b50f8d301fb275dc1820fe7e8f7` | 0.6 | Stricter choice extraction, token usage and cutoff counts |
| `quality_v1_2` | `8c14c41285c1558466fdf0a5c516d3205dde5da1` | 0.6 | Same grader rules, required solve times |
| `quality_v1_3` | `0ef163d5666370cacfc084015da2009d90b1023f` | 1.0 | Recognizes boxed answers with formatting or option text, required solve times |
| `quality_v1_4` | `a6e43607c8bb88984b58a025defd590bc32f32e8` | 1.0 | Adds checks for parenthesized math expressions, required solve times |

- For new runs use `bench/results/quality_v1_4_protocol.json` for Off and `quality_v1_4_protocol_<effort>.json` for other efforts. Identify archived files by the reviewed digest. Some internal labels repeat across releases. Preserve the four suite definitions, task ID hashes, selection seed, 60 questions per suite and equal weights. Include the exact `harness_sha256`.
- With thinking off use temperature 0, top-p 1 and a 4,096-token limit per question. With thinking on use the temperature above, top-p 0.95 and a single 16,384-token limit covering reasoning and visible output together. Verify the engine applies sampling throughout generation. No extra reasoning allowance applies.
- Include top-level `protocol_sha256` matching `index_v1`, explicit `reasoning_effort`, full `reasoning_usage` and `token_usage` in the hashed evaluation. Report all 240 requests, with `requests`, `reported`, `input_tokens`, `output_tokens` (visible only) and `max_input_tokens` in `token_usage`. Record actual integer counts.
- Keep the local registry and evaluation `index_v1` objects identical, with exactly `protocol_sha256`, `weights_revision` and `quantization`. Preserve the existing identity, diagnostics, parity, reasoning telemetry, question hashes, suite scores, revision and source checks. Include the new protocol digest everywhere that run declares one.
- Record a top-level `truncated_count` in the hashed `eval.json` with exactly `gpqa`, `mmlu_pro`, `ifeval` and `livecodebench`. Each count must be an integer from 0 to 60 based on observed termination reasons. Keep all 60 questions per suite in the denominator. Unknown termination is missing evidence. Keep these counts outside the registry and `index_v1`.
- Regrade saved responses when extraction changes. Verify the original gold labels separately. Reuse cloud generations only when their recorded settings, limits and finish evidence meet the new protocol. Keep other scores identified with the original protocol until a compatible rerun. Identical questions alone do not establish identical scoring or generation conditions.

## Shared use

The optional local registry map `concurrency_sweep` links each profile to `concurrency_sweep.json` using `artifact`, `sha256`, tested `revision` and UTC `measured_at`. The artifact has `version` 1 and records `setup`, `model`, `topology`, `engine_revision`, `reasoning_effort`, `output_budget` 256, `max_seq`, `max_concurrent_slots` and `sizes`. Match the speed and quality build, weights, connection, context limit and thinking level. Keep the same task mix at each load.

Each `sizes.<size>` records `levels`, `stop_reason`, `peak_concurrency` and `peak_confirmed`. Add `stop_rule` for the new collection rule below. Use the following evidence at each tested load.

- At 1 user set `status` to `ok` and `source` to `context_sweep_anchor`. Use the three verified fresh trials from the same stage 3 artifact. Each has 256 visible output tokens.
- At each higher completed count `c`, set `status` to `ok`. Include three batches in `repeats`, numbered 1, 2 and 3 in `repeat`. Record `wall_ms` from simultaneous release through the last completion. The `requests` list must contain all `c` slots exactly once, numbered from 0.
- Each request needs `ok=true`, `slot`, a distinct sanitized `prompt_id`, `prompt_tokens` within 32 of the target, `cached_prefix_tokens` of 0 or the fixed 68-token Muse header, `completion_tokens`, `reasoning_tokens`, `ttft_ms`, `decode_tps` and `total_ms`. Include time in the queue. Check that the input and full 256-token budget fit the context limit.
- Stage 4 allows 64 through 256 visible tokens with `finish_reason="stop"`. A length limit requires all 256 tokens. Legacy full-length requests may omit the finish reason. Keep the original stage 3 and anchor requirements. Compute writing speed from the tokens after first text divided by the remaining seconds.
- A reproducible capacity rejection requires two independent, explicit server refusals. Record only `{"status":"capacity_exceeded","reason":"server_capacity","confirmed":true}` at that count. It has no speed. Network failures, short or malformed replies and missing usage invalidate a batch. Resume interrupted measurements before publication. Omit unattempted counts.

At each level calculate `1000 * sum(completion_tokens) / wall_ms` for each batch and take the median of the three unrounded rates. For the solo anchor use each trial's own elapsed time. Record the load with the highest raw median as `peak_concurrency`, including tested intermediate loads and resolving exact ties toward fewer users. This count can differ from the responsive group used for Team.

### Collecting with useful_v1.1

Set `sizes.<size>.stop_rule` to `useful_v1.1`. Test 1, 2, 4 and 8 simultaneous users where safe, then double until a stopping condition applies. Keep every tested level. The following adjustments decide when to stop collecting measurements. Team scoring uses its own pass criteria below.

1. Set the first-text budget `B` to 2,000 ms at 1K, 5,000 ms at 8K or 15,000 ms at 32K.
2. For each request set `writing = min(1, decode_tps / 10)` and `wait = min(1, B / ttft_ms)`. Pool all `3 * c` requests from the three final batches.
3. Calculate useful output as the raw median group rate times `mean(writing * wait)`. Calculate effective capacity as `c * mean(writing * wait * wait)`. The extra wait factor reduces the credit earned by long queues.
4. Compare each doubling to the best earlier values for output and capacity independently. A doubling qualifies for stopping if useful output is at most 95% of its earlier best **and** capacity is at most 103% of its earlier best. Stop at the first doubling of 8 or more where both this and the preceding doubling qualify. Record `stop_reason="useful_decline"`. Intermediate loads can earn Team credit but do not prove a decline.
5. A confirmed rejection ends doubling with `capacity_exceeded`. If the safe limit arrives first use `safety_limit`. Set `peak_confirmed` to false for a safety limit and true for either other stop. A useful decline confirms the collection rule. It does not establish a maximum raw rate.

### Legacy sweeps

Leave `stop_rule` absent on original raw-throughput sweeps. Preserve their actual stop reason and evidence. If a doubling ties or drops below the best earlier raw median, collect three new batches. Preserve the first pass in `recheck_initial_repeats`, set `rechecked` to true and put the second pass in `repeats`. Use distinct prompts across passes. Continue through 8 where safe. From 8 onward a confirmed tie or drop ends doubling with `stop_reason="decline"`. Test the integer midpoint on either side of the best doubling where available, including a rejected upper boundary. Capacity and safety stops retain their original meaning. Never rewrite a legacy stop to claim a new test was run.

### Team Speed Score v2

A submitted size needs completed measurements at 1, 2, 4 and 8 users, or an earlier confirmed server rejection with all preceding doublings complete. A safety limit after sufficient coverage qualifies. A partial sweep earns no Team score. Keep the observed stopping condition visible.

1. Consider every completed group at or below `max_concurrent_slots`, including the solo anchor and measured intermediate counts. A larger submitted batch can include queued work and earns no extra capacity.
2. A group qualifies only when **every** request across all three batches has `ttft_ms <= B` and `decode_tps >= 10`. The wait budget `B` is 2,000 ms at 1K, 5,000 ms at 8K and 15,000 ms at 32K. For example, 23 successes out of 24 disqualify the 8-user level.
3. Set `C` to the largest qualifying user count and `G` to the median group output in visible tokens per second at that same count. Use zero for both if coverage is complete and no group passes. This is the largest observed responsive group. The server may support an untested group size.
4. Compute `60 * G / (100 + G) + 40 * C / (C + 4)` and round once to one decimal. Four responsive users with 100 total tokens per second earn 50 points. A faster raw batch elsewhere cannot supply the throughput component.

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

For ready variants include separate `speed`, `quality` and optional `concurrency_sweep` entries in the same object, using the existing record shapes. Store files in `bench/results/runs/<slug>/`. The setup field inside artifacts names the physical profile. Only model references and hardware templates are shared. A missing sweep cannot inherit a Team score. A single variant per physical profile can declare `is_default=true`. The website derives Best value from the measured results independently of this flag. The existing candidate generator targets Off. Use registry preflight to check a proposed variant.

Use `none`, `low`, `medium`, `high`, `xhigh`, `max`, `adaptive` or `enabled` only where supported. Muse accepts Off through High. Use the same setting in every request and include it in the eval, speed, context sweep and shared sweep artifacts. Select the [reviewed digest](../tools/effort.py) for the matching version and effort. Keep the local digest in `quality.index_v1.protocol_sha256`. All efforts within a version use identical questions and grading.

Each new eval artifact must supply `reasoning_usage` with integer fields `requests`, `reported`, `nonzero`, `total_tokens` and `max_tokens`. Both counts must cover all 240 FIRE requests. Exclude diagnostics. Each timed workload, fresh and follow-up trial and individual shared request must supply a nonnegative integer `reasoning_tokens`. Every Off speed trial and shared request requires zero. Keep unknown counts in tuning. Reasoning time counts toward the first visible text and total duration. Keep measured reasoning tokens separate from visible output.

For Off FIRE evaluations, cloud models and DeepSeek require zero thinking tokens. Muse uses a prompt setting for Off. On the reviewed `quality_v1_4_protocol.json` Off manifest, allow isolated reasoning in at most 5 of 240 answers. Require explicit `reasoning_effort="none"`, full usage counts, and the same 4,096-token budget including reasoning. Grade only visible output. Include all 240 durations in Solve Speed and disclose the affected answer count and thinking tokens in Proof. Leave runs outside these limits unpublished.

## Cloud references

Use subscription clients with tools and web search disabled. Count actual client overhead in both duration and prompt length. Keep the original test plan and every attempt. Never select requests after seeing the results.

### Cloud registry and artifacts

Keep `bench/results/cloud_v1.json` at `version` 1 with the original top-level Off `protocol_sha256`. The `models` object maps a unique slug to each model, returned version and effort. Store the sanitized files under `bench/results/runs/cloud/<slug>/`. Never submit prompts or answers. Only `status="ready"` entries with both complete quality and speed evidence qualify. Keep incomplete entries in `tuning`.

| Location | Required fields |
| --- | --- |
| Registry entry, `eval.json` and `speed.json` | Identical `model_id`, `reasoning_effort`, `access_path="subscription-cli"`, `tools_enabled=false` and `web_search_enabled=false`. Each needs its own UTC `measured_at` ending in Z. |
| Registry entry | `status`, `provider`, `display_name`, `eval_sha256`, `speed_sha256` and the effort-specific `protocol_sha256`. Use the later of the two test dates. |
| `eval.json` | Matching `protocol_sha256`, the four 60-question `scores` as passed and total pairs, all four `task_ids_sha256` values and complete `reasoning_usage`. |
| `speed.json` | `output_budget` 256 and a nonempty `sizes` map. Record the actual positive integer generation cap as `max_tokens` if one exists. |

Include the exact returned `model_version` when available. All reported versions must agree. Include the matching protocol digest if recording it in the speed artifact. A model alias may change between runs. The site publishes both test dates and the checked artifact and protocol hashes.

Only mark `is_default=true` for a verified default. This optional registry boolean can be true on at most one ready entry per provider and model ID, across all efforts and versions. Best value selects the setting using the same 8K Solo and FIRE measurements as local setups. A pick with no measurement for the chosen size stays off that chart. Other measured levels remain available through their filters.

For a documented context window, include both `context_limit` as a positive integer and `context_source_url` as an HTTPS documentation link on a [reviewed provider domain](../tools/cloud.py). Otherwise omit both. The largest prompt tested does not establish a context limit.

### Cloud speed trials

Each published `sizes.<size>.fresh` contains three preselected requests with distinct IDs and one delivery mode. Use 1024, 8192 or 32768 as size keys. Codex instructions rule out 1K, so submit only 8192 and 32768 where measured. The reader accepts a legacy `short` diagnostic for other clients at a 103-token target. The chart does not offer this diagnostic.

| Request field | Evidence |
| --- | --- |
| `prompt_id` | Distinct sanitized identifier |
| `prompt_tokens` | Provider count including client instructions and schemas, within 32 of the target |
| `completion_tokens` | At least 80 measured visible tokens, excluding thinking. Natural lengths above 256 qualify where the client cap allows them. |
| `token_source` | `provider` |
| `reasoning_tokens` | Measured nonnegative integer, always zero for Off |
| `delivery` | `streamed` for real-time visible text or `buffered` for a response delivered after generation |
| `total_ms` | Positive elapsed milliseconds from submission to completion, including thinking and delivery |
| `finish_reason` | Optional. If present use `stop`, `length`, `end_turn` or `max_tokens`. |
| `ttft_ms` | Streamed only. Positive time from submission to first visible answer text, less than total duration. |
| `decode_tps` | Streamed only. Use `1000 * (completion_tokens - 1) / (total_ms - ttft_ms)`, allowing for timestamp and rate rounding. |

For buffered replies **omit** both `ttft_ms` and `decode_tps`. Null, zero and estimates are invalid. A burst of events after generation cannot establish a first-token time. The [Solo score](#quality-score-and-solo-speed-score) uses measured completion time and actual visible length for both delivery modes. Only streamed trials have a standardized reply estimate. Compute `ttft_ms + 255 * (total_ms - ttft_ms) / (completion_tokens - 1)` for each trial before taking the median. This equals elapsed time for a 256-token answer.

Omit unsupported sizes. Without any qualifying chart size keep the entry in tuning. Store diagnostic attempts in an optional `observations.json` beside the other artifacts with `observations_sha256` on the registry entry. Use the same identity, settings and timestamp fields. Record actual counts and timings where available. Leave unknown reasoning counts null in observations only. Observations never supply a score or fill missing speed trials.

### Optional FIRE cost evidence

For a cloud evaluation, include `token_usage` in the hashed eval artifact when the provider reported exact counts for every FIRE request. Set integer `requests` and `reported` to 240. Count all input tokens including client instructions and cache hits in `input_tokens`. Record the longest single input in `max_input_tokens` and the sum of visible output tokens in `output_tokens`. Keep thinking tokens exclusively in `reasoning_usage.total_tokens`. Exclude diagnostics, speed trials and retries. Never estimate missing counts.

The site applies standard uncached rates to these totals. It omits the FIRE cost when counts are incomplete or inconsistent or a request exceeds the supported price tier. OpenAI FIRE estimates are omitted because client instructions substantially increase input counts. The standard API price per 1,000 uncached replies uses the selected input size and 256 visible output tokens, excluding extra thinking tokens. Prices do not affect eligibility or scores.
