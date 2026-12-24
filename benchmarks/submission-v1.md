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

1. Take the median wait for first text across the three fresh solo requests. Double it to get the time limit. Compare in milliseconds before display rounding.
2. For each completed group of `n` agents, including one, pool the `3 * n` requests from the three final batches. Keep the initial pass of a recheck for audit only. Count queue time in each wait.
3. Require an arithmetic mean of individual writing rates strictly above 10 tok/s after first text. Separately, at least 90% of requests must start within the time limit, including equality. Use `10 * on_time >= 9 * request_count`. The average writing rate differs from total output divided by group size, which includes waiting.
4. Keep every measured group. Select the highest median total among passing groups, breaking ties toward fewer agents. Use that group's mean wait for first text. Select the largest passing group independently for the capacity score. These are observed results, with no interpolation of missing groups.
5. For an observed qualifying count `n` up to 16, capacity earns `20 * log2(n)` points. Above 16 it earns `100 - 320 / n`. There is no hard cap on eligible agents. One qualifying agent earns zero. Missing evidence, no qualifying group or a safety stop earns no score.

The importer preserves the raw peak in `bestUsers`. The separate `productiveV1` object records the qualifying peak, its mean wait, largest qualifying group, capacity score and wait threshold. The group rows retain pass status, mean writing speed and the number of on-time replies. A safety stop permits observations only.

### Speed Score inputs

| Input | Weight | Measurement |
| --- | ---: | --- |
| Solo wait | 15% | Median first text time for one agent |
| Wait under load | 10% | Mean first text time at the best qualifying total |
| Solo writing | 30% | Median writing rate for one agent |
| Usable output | 35% | Best qualifying median total, including queue time |
| Agent capacity | 10% | Diminishing credit for the largest tested group that passed |

Keep these weights fixed across setups. Do not redistribute missing weights. Full Speed Score publication requires a complete sweep and fixed reference rates for the two throughput inputs. Until those rates are calibrated, the chart uses measured seconds for a 256-token reply. FIRE is independent of speed.
