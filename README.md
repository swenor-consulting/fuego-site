# Fuego

[enfuego.dev](https://enfuego.dev) compares local DGX Spark setups and cloud models. The [chart](https://enfuego.dev/#speeds) puts Quality Score (FIRE) on the vertical axis and Speed Score on the horizontal axis. Both scales run from 0 to 100. A point toward the upper right means higher measured quality and faster answers.

## Choosing a setup

Pick the number of Sparks and a released model. Muse Glimmer 1.5 30B is the initial general-purpose recommendation where available. The chart, recommendation, scores and Bash recipe share the same selection. A local dot changes the selection. A cloud diamond opens a side-by-side comparison with that setup. Eight Sparks stays marked Coming next until a verified setup arrives.

Copy commands includes the prerequisites, tested build, model flags and the selected request setting. **Copy test request** provides a separate command with that setting in the JSON body. Run it on the coordinator after startup. Set the paths and network values for the actual machines. Full setup also offers an agent prompt, verification request and local playback. Adjust comparison exposes input, thinking and sharing settings. The proof table lists all visible setups.

## Reading the chart

The chart opens with cloud models included and Thinking set to **Best value**. It starts on **Solve Speed** when every published setup and effort has verified FIRE timings and an 8K token test. Otherwise, the whole chart uses **Token Speed** at 8K. Choose 1K, 8K or 32K to compare the same input size across models. The chart and proof table share the same verified results. Missing measurements leave a setup out of that comparison.

**Fastest** picks the highest Speed Score for each model and setup in the selected test. **All settings** shows every measured thinking level. Both axes fit the visible results with a minimum span of 15 points. The ticks show the displayed range and the scores stay on a 0 to 100 scale.

- **Solve Speed** gives equal weight to the median and 90th percentile of the 240 FIRE response times, including wrong answers and cutoffs. The median reflects a typical wait. The 90th percentile captures recurring delays while limiting the effect of a few extreme waits. In seconds, `S = (median + p90) / 2` earns `1000 / (S + 10)` points. Ten seconds earns 50 points. Proof includes the timing boundaries, both percentiles, the overall mean and suite means. Prompt size controls apply only to token and team tests.
- **Token Speed** measures how quickly one person gets a complete answer. For each of three fresh requests, divide visible output tokens by elapsed seconds, including thinking and time to first text. The median rate `R` earns `100 * R / (50 + R)` points. At 50 tokens per second the score is 50. Streamed and buffered answers use the same calculation.
- **Team** measures a shared local setup. Find the largest tested group `C` within the server's active slots where every request in three batches started writing within the wait target and wrote at least 10 tokens per second. The targets are 2 seconds at 1K, 5 at 8K and 15 at 32K. Let `G` be the median group output in tokens per second at that load. The [Team Speed Score v2](benchmarks/submission-v1.md#team-speed-score-v2) is `60 * G / (100 + G) + 40 * C / (C + 4)`. A completed sweep can establish a responsive group even when the test stopped at a safety limit. Queued requests beyond the active slots earn no extra capacity.

Use the proof table to inspect the measurements, test dates and evidence behind a point. Buffered responses show elapsed time and visible tokens. Only streamed responses have independently measurable first-text and writing times. Local context limits come from the recipe's `--max-seq`. Cloud limits require a provider source. Neither limit changes with the selected input size.

Choose **Set up** from a local row to open the recipe and a copyable agent prompt or Bash command. Share a specific configuration with a link such as [four Sparks with a switch](https://enfuego.dev/#sparks=4&topo=switch&model=muse). The site makes no model requests.

## Thinking levels

**Best value** picks one measured thinking level per local profile or cloud model. Average the unrounded FIRE Score (100 times correct answers divided by 240) and the unrounded Solve Speed Score. Until solve timing coverage is complete, use the 8K Token Speed Score for every entry. Within 0.1 points of the maximum, prefer Off and then the lowest numbered effort. Compare settings without a fixed order by measured speed. Keep this selection fixed when changing input size or switching to Team. Omit picks without evidence for that view. The provider’s default stays in the data for reference.

Choose a specific thinking level to compare like settings, or **Compare levels** on a model to see its verified runs together.

The [submission rules](benchmarks/submission-v1.md#thinking-variants) cover variants, measured reasoning tokens and the FIRE protocol for each effort. Each result needs its own evidence. One setting cannot supply another setting's timing or quality score.

## Preview

Run `python3 -m http.server 8080 --bind 127.0.0.1` from the root and open <http://127.0.0.1:8080/>. HTTP is required for JSON loading. Clipboard access works on localhost or HTTPS. No build step is required for viewing the site.

## Link previews

Chat crawlers read the Open Graph and X card tags directly from the homepage. All URL fragments share this preview. To refresh the artwork, capture `tools/share-card.html` in Chromium at 1200 by 630 CSS pixels, device scale 1, with the bundled fonts loaded. Save the JPEG (quality 91) and PNG as `assets/fuego-social.jpg` and `assets/fuego-social.png`. The release checks both files on the live domain.

## Adding models

Keep a stable model ID in `data/catalog.json`. Use `type` for language or decision, `maker` for the publisher and `family` for related versions. Optional `tags` add search terms. Each tier pick names the launch template, use case, tradeoff and benchmark profile for each supported connection. Match profiles to the engine registry in `tools/benchmarks.py` and add a verified artifact reader for any new test format. The importer rejects cross-model or cross-connection results.

Decision models need their own measured tasks and recipe format before publication.

## FIRE Score

FIRE stands for Fuego Intelligence and Reasoning Evaluation. Only complete, verified scores appear on the chart. The breakdown shows how many of the 240 questions passed. When comparing hardware, check that both runs used the same build. Separate math and coding checks validate local setups. The hardware selection assumes dedicated Sparks. Installed memory includes system use. Recipes apply to the tested connection and context limit. Do not infer additional configurations by adding up memory.

FIRE Score v1 gives 25% each to MMLU-Pro accuracy, GPQA Diamond accuracy, LiveCodeBench pass@1 and IFEval strict prompt accuracy. Average the four rates before rounding to one decimal out of 100. GSM8K, HumanEval, speed, parity and external reference scores do not contribute. The approximate 95% range averages individual Wilson bounds with a Bonferroni correction across the four suites, rounded outwards. It describes question sampling under a binomial model. It does not capture run variability or changes in task mix. Sorting is descriptive. Similar scores do not establish a winner or a statistical tie.

Local quality results use a `scores` map from suite IDs to `[passed, total]` pairs. Overlapping legacy counts must agree. Both the registry entry and artifact carry identical `index_v1` metadata with `protocol_sha256`, `weights_revision` and `quantization`. The importer verifies the [effort-specific protocol](tools/effort.py), grader and four `task_ids_sha256` values. Review task IDs, dataset versions, grading rules and generation settings before updating a protocol digest or expected total. Local speed requires a streaming run on the same engine revision. The [local FIRE protocols](benchmarks/submission-v1.md#local-fire-protocols) specify sampling settings, measured token usage, per-suite cutoff counts and solve times. The chart flags comparisons across grading rules. Cloud references retain their original grader.

## Official results

The engine's [v1 standard](https://github.com/swenor-consulting/fuego/blob/main/bench/results/SCHEMA.md) governs the [official registry](https://github.com/swenor-consulting/fuego/blob/main/bench/results/v1.json). A profile combines one model, Spark count and topology. For Muse on two Sparks, `muse2` means a switch and `muse2-ring` means a direct link. The two-Spark commands use the interface addresses, RoCE devices and GID indices to select the network. The [submission template](benchmarks/submission-v1.md) covers the run conditions, evidence and checks for ready profiles. Use `--candidate` to generate a registry fragment from actual test files and `--preflight SHA` to verify a proposed registry without changing the site. Publication requires complete speed and FIRE measurements, 5/5 parity, separate diagnostics, a model card and both benchmark harnesses. Only ready setups appear in results and recipes. Tuning and planned setups stay out of production. During tuning use short regression checks, then run the publication suite on the stable build.

**[DeepSeek benchmark erratum (2026-12-27)](benchmarks/deep4-switch-erratum.md):** The [results registry](benchmarks/v1.json) listed `DeepSeek-V4.1-Flash-1214` as the model card starting on 2026-12-24. The published runs used `DeepSeek-V4.1-Flash-1017` without Engram tables, and describe the historical builds, not current `main` (which decoded about 19% slower in the paired benchmark, 105.4 to 85.1 tok/s). The corrected model card points to 1017; the original run artifacts and their recorded metadata are unchanged. DeepSeek remains `tuning` until it is benchmarked again.

Run `python3 tools/benchmarks.py --pull ENGINE_COMMIT_SHA` with GitHub CLI access. Use a full commit hash. The importer verifies the checksum and metrics of each source artifact or pinned engine report. It writes a sanitized snapshot to `benchmarks/v1.json` and generates the `benchmarks` section of `data/catalog.json`. Model guidance and recipe templates live in the rest of the catalog. Edit source tests in the engine repository and publish the validated registry there. Never hand-edit displayed scores.

For local testing only, `--speed FILE` reads Fuego SSE JSON or DFlash-2 CLI logs and `--quality FILE` accepts the evaluation harness's SUMMARY_JSON output. These imports clear the official pin and mark affected profiles as tuning. Keep raw logs outside this repository.

## Checks and release

Run these checks with Python 3.11+ and Node.js.

```sh
python3 tools/benchmarks.py --check
python3 -B tools/test_benchmarks.py
node --check theme.js
node --check app.js
node --check proof.js
node --check recommendation.js
```

The production Cloudflare Pages project uses direct upload. On clean, synchronized main, run `python3 -B tools/release.py` with authenticated GitHub CLI, Git and Wrangler on PATH. This checks the latest engine commit affecting the registry, validates each new report, commits and pushes only the generated data files and [benchmark checklist](benchmarks/coverage.md), then uploads an allowlist of public assets to Pages. The checkout retains the full sanitized registry for validation. The release filters the public test records to ready setups and removes unused launch templates and unpublished model details from the deployed catalog. It checks the live files against the local release. Use `--force` for a static asset change. The hourly T3 task runs the same command. A failed validation stops publication. Engine access stays on the release host.

Inter, Space Grotesk and IBM Plex Mono are bundled under their respective SIL Open Font Licenses in `assets/`.

With Playwright and Chromium installed, run `node tools/test_chart.cjs` to check chart placement under the production content security policy. The browser test uses in-memory fixtures and does not change the published catalog.

## Cloud references

Solve Speed and Token Speed include cloud models by default. Team requires a fixed local setup with verified active slots. A cloud point opens its evidence without changing the selected local recipe.

The release checks the engine's `bench/results/cloud_v1.json` independently of the Spark registry. A change to either registry triggers the next sync. [The verifier](tools/cloud.py) checks the identity, effort, UTC measurement dates, artifact hashes, full FIRE results and provider counts for each ready entry. Any reported model version must agree across files. A provider may update an alias without reporting the underlying version.

The [cloud submission rules](benchmarks/submission-v1.md#cloud-references) require three fresh requests per input size, each with at least 80 measured visible tokens. Include client and network time. Use the measured end-to-end rate for both delivery methods. Only streamed trials support a separate estimate for 256 visible tokens. Every cloud Off run requires zero measured thinking tokens. The [local Muse exception](benchmarks/submission-v1.md#thinking-variants) applies only to FIRE evaluations. Invalid cloud updates retain the previous verified references and report the error separately so a valid Spark update can still ship.

### API pricing

[The cloud importer](tools/cloud.py) pins standard USD prices per million tokens by exact model ID with the provider source and verification date. Check the standard tier, context limits and treatment of reasoning tokens before changing rates. Update the pricing tests and verification date together, then run a forced release to rebuild the catalog. Unknown models receive no price estimate.

For 1,000 uncached replies we multiply the target input size by the input rate, add 256 times the output rate and divide by 1,000. This comparison excludes extra thinking tokens. The FIRE estimate uses [measured totals](benchmarks/submission-v1.md#optional-fire-cost-evidence) including thinking tokens once at the output rate. OpenAI clients add thousands of instruction tokens per question, so the site omits their FIRE price. These estimates describe hypothetical API fees.
