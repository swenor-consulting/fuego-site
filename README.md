# Fuego

Static DGX Spark model guide for [enfuego.dev](https://enfuego.dev). Choose the Spark count and connection, then select a row on the FIRE Score vs. Speed Score chart. The model details and installation instructions open in that order. Each model has a use case, test status, results and a copyable agent prompt or Bash recipe. Open technical details for the raw rates, test suites and sources. The selected recipe has a shareable URL, for example [four Sparks with a switch](https://enfuego.dev/#sparks=4&topo=switch&model=muse). A header toggle saves a light or dark theme, following the system until a choice is made.

## Preview

Run `python3 -m http.server 8080 --bind 127.0.0.1` from the root and open <http://127.0.0.1:8080/#sparks=4>. HTTP is required for JSON loading. Clipboard access works on localhost or HTTPS. No build step is required for viewing the site.

The comparison links to each publisher's model card. For the short streaming test we read time to first text, decode speed and total time from the same Rust request in the checksum-verified artifact. The single-user concurrency benchmark remains separate in technical details. Test prompts can differ between models. Playback uses the measured writing speed for a local sample. Context limits come from the recipe flag `--max-seq`. Word counts are approximate English equivalents.

The [chart](https://enfuego.dev/#speeds) shows FIRE Score vertically and Speed Score horizontally. Both scales stay fixed at 0 to 100. Select a score for its breakdown. The [Speed Score v1 rules](benchmarks/submission-v1.md#speed-score-inputs) fix half credit at one second for either wait, 50 tok/s for writing and 100 tok/s for adjusted output. The importer derives scores by input size on each verified sync. Each point requires the same setup and build for FIRE, solo timings and a confirmed load test. The graph and list include the same completed results. Safety-limited group measurements stay out of the public data. Verified single-user results and recipes remain available in Reply time.

[Reply time](https://enfuego.dev/#sparks=4&view=reply&input=1024) compares elapsed seconds for a 256-token reply. Faster replies appear farther right. Select a time for the wait, writing speed and next reply in the same chat when measured. This view requires verified FIRE and complete single-user measurements. Both views highlight your hardware. Filtering to your setup preserves the scale. Shareable recipe URLs retain the input size and the selected view.

Short uses the original coding test. For 1K, 8K and 32K, the importer reads `context_sweep` from the same speed artifact. Each released local input length has three fresh trials and three follow-ups. The starting input must be within 32 tokens of the target. Muse can reuse a fixed 68-token header in new chats and the preceding input and reply in follow-ups. DeepSeek starts uncached. Its follow-up restores the previous prompt on an even token boundary, dropping at most two tokens, then processes the previous reply and new question. The harness runs with a 36K server limit. Recipe limits are displayed independently. Show the median of each metric, including total request time only when all three replies reach 256 tokens. The chart starts with the shortest scored input, normally 1K. At sizes without confirmed scores it switches to Reply time. Unmeasured setups stay out of the graph. The context limit is independent of the selected input length and FIRE Score.

For shared tests, open a reply time to compare measured and adjusted output. Each request gets proportional credit based on its wait for first text and writing speed. The wait targets are 2 seconds at 1K, 5 at 8K and 15 at 32K. The site highlights the best adjusted output and reports the highest effective agent count separately. [Productive concurrency v1](benchmarks/submission-v1.md#productive-concurrency-v1) defines the thresholds, capacity curve and Speed Score inputs. A missing sweep adds no score or chart estimates.

## Thinking levels

The chart starts on Off. Thinking chips select one verified effort at a time. Choose Compare levels below a model to isolate that setup. Lines join neighboring ordered settings only for the same build, weights, precision and connection, or the same reported cloud snapshot. Auto and On have no position on the ordered scale. A missing level leaves a gap. The URL and copyable verification request preserve the selected effort.

The [submission rules](benchmarks/submission-v1.md#thinking-variants) cover variants, telemetry, and the per-effort FIRE protocol hashes. The importer keeps legacy Off records separate from additional effort measurements. A failed or incomplete result cannot supply a chart point.

## Link previews

Chat crawlers read the Open Graph and X card tags directly from the homepage. All URL fragments share this preview. To refresh the artwork, capture `tools/share-card.html` in Chromium at 1200 by 630 CSS pixels, device scale 1, with the bundled fonts loaded. Save the JPEG (quality 91) and PNG as `assets/fuego-social.jpg` and `assets/fuego-social.png`. The release checks both files on the live domain.

## Adding models

Keep a stable model ID in `data/catalog.json`. Use `type` for language or decision, `maker` for the publisher and `family` for related versions. Optional `tags` add search terms. Each tier pick names the launch template, use case, tradeoff and benchmark profile for each supported connection. Match profiles to the engine registry in `tools/benchmarks.py` and add a verified artifact reader for any new test format. The importer rejects cross-model or cross-connection results.

When two or more models are ready on the selected hardware, visitors can also compare them side by side. Larger sets show a searchable list with maker and family filters. Visitors can keep two selections across pages and share the comparison URL. Decision models still need their own measured tasks and recipe format before publication.

## FIRE Score

FIRE stands for Fuego Intelligence and Reasoning Evaluation. Only complete, verified scores appear on the chart. The breakdown shows how many of the 240 questions passed. A note flags comparisons across different engine builds. Separate math and coding checks live in the model details. The hardware selection assumes dedicated Sparks. Installed memory includes system use. Recipes apply to the tested connection and context limit. Do not infer additional configurations by adding up memory.

FIRE Score v1 gives 25% each to MMLU-Pro accuracy, GPQA Diamond accuracy, LiveCodeBench pass@1 and IFEval strict prompt accuracy. Average the four rates before rounding to one decimal out of 100. GSM8K, HumanEval, speed, parity and external reference scores do not contribute. The approximate 95% range averages individual Wilson bounds with a Bonferroni correction across the four suites, rounded outwards. It describes question sampling under a binomial model, not run variability or changes in task mix. Sorting is descriptive. Similar scores do not establish a winner or a statistical tie.

The quality artifact can include a `scores` object of suite IDs to [passed, total] and must agree with overlapping legacy counts. For a score, both the registry entry and artifact carry identical `index_v1` metadata with `protocol_sha256`, `weights_revision` and `quantization`. The importer checks the digest of the engine's `bench/results/quality_v1_protocol.json`, verifies the grader at its own pinned commit and matches the artifact's four `task_ids_sha256` values to the reviewed question sets. Review the task IDs, dataset versions, grading rules and generation settings before pinning the digest and exact totals in `tools/benchmarks.py`. An unreviewed, partial or mismatched run receives no index. Speed must be a streaming run on the same engine revision. Only ready language model setups qualify. A verified setup appears on the graph once its selected timing data is complete.

## Official results

The engine's [v1 standard](https://github.com/swenor-consulting/fuego/blob/main/bench/results/SCHEMA.md) governs the [official registry](https://github.com/swenor-consulting/fuego/blob/main/bench/results/v1.json). A profile combines one model, Spark count and topology. For Muse on two Sparks, `muse2` means a switch and `muse2-ring` means a direct link. The two-Spark commands use the interface addresses, RoCE devices and GID indices to select the network. The [submission template](benchmarks/submission-v1.md) covers the run conditions, evidence and checks for ready profiles. Use `--candidate` to generate a registry fragment from actual test files and `--preflight SHA` to verify a proposed registry without changing the site. Publication requires complete speed and FIRE measurements, 5/5 parity, separate diagnostics, a model card and both benchmark harnesses. Only ready setups appear in recommendations, results, playback and recipes. The first setup with a complete Speed Score is selected unless the URL specifies one. Hardware choices track released recipes. Tuning and planned setups stay out of production. During tuning use short regression checks, then run the publication suite on the stable build.

Run `python3 tools/benchmarks.py --pull ENGINE_COMMIT_SHA` with GitHub CLI access. Use a full commit hash. The importer verifies the checksum and metrics of each source artifact or pinned engine report. It writes a sanitized snapshot to `benchmarks/v1.json` and generates the `benchmarks` section of `data/catalog.json`. Model guidance and recipe templates live in the rest of the catalog. Edit source tests in the engine repository and publish the validated registry there. Never hand-edit displayed scores.

For local testing only, `--speed FILE` reads Fuego SSE JSON or DFlash-2 CLI logs and `--quality FILE` accepts the evaluation harness's SUMMARY_JSON output. These imports clear the official pin and mark affected profiles as tuning. Keep raw logs outside this repository.

## Checks and release

Run these checks with Python 3.11+ and Node.js.

```sh
python3 tools/benchmarks.py --check
python3 -B tools/test_benchmarks.py
node --check theme.js
node --check app.js
```

The production Cloudflare Pages project uses direct upload. On clean, synchronized main, run `python3 -B tools/release.py` with authenticated GitHub CLI, Git and Wrangler on PATH. This checks the latest engine commit affecting the registry, validates each new report, commits and pushes only the generated data files and [benchmark checklist](benchmarks/coverage.md), then uploads an allowlist of public assets to Pages. The checkout retains the full sanitized registry for validation. The release filters the public test records to ready setups and removes unused launch templates and unpublished model details from the deployed catalog. It checks the live files against the local release. Use `--force` for a static asset change. The hourly T3 task runs the same command. A failed validation stops publication. Engine access stays on the release host.

Inter, Space Grotesk and IBM Plex Mono are bundled under their respective SIL Open Font Licenses in `assets/`.

With Playwright and Chromium installed, run `node tools/test_chart.cjs` to check chart placement under the production content security policy. The browser test uses in-memory fixtures and does not change the published catalog.

## Cloud references

The optional **Show cloud models** switch starts off. The release checks the engine's `bench/results/cloud_v1.json` independently of the Spark registry. A change to either registry triggers the next sync. Cloud points open their test details and never select a Spark, change a recipe or start a model request. Blue diamonds show only verified results for the selected input size. Dates are UTC. Client and network time count toward the reply time.

The cloud registry has `version: 1`, the pinned `protocol_sha256` and a `models` object keyed by slug. For each ready entry, [the verifier](tools/cloud.py) checks the provider, model ID, display name, `eval_sha256` and `speed_sha256` against sanitized files in `bench/results/runs/cloud/<slug>/`. Both files and the entry declare `access_path` as `subscription-cli`, tools and web search disabled, the model ID and a UTC `measured_at` timestamp ending in Z. The registry uses the later test timestamp. Any reported `model_version` must agree across files. A provider may update an alias without reporting its underlying version.

The evaluation needs the same four suite counts, question hashes and pinned FIRE protocol as the local tests. Cloud clients cannot verify local greedy parity. The [cloud submission rules](benchmarks/submission-v1.md#cloud-references) require three fresh streamed replies of exactly 256 visible tokens with provider counts and measured reasoning tokens. Off requires zero reasoning tokens. Keep natural-length and buffered timings as separate observations. Missing sizes stay off the chart. An invalid cloud update retains the previous verified references and reports the error separately so a valid Spark update can still ship.

### API pricing

[The cloud importer](tools/cloud.py) pins standard USD prices per million tokens by exact model ID with the provider source and verification date. Check the standard tier, context limits and treatment of reasoning tokens before changing rates. Update the pricing tests and verification date together, then run a forced release to rebuild the catalog. Unknown models receive no price estimate.

For 1,000 uncached replies we multiply the target input size by the input rate, add 256 times the output rate and divide by 1,000. This comparison excludes extra thinking tokens. The FIRE estimate uses [measured totals](benchmarks/submission-v1.md#optional-fire-cost-evidence) including thinking tokens once at the output rate. Both are hypothetical API fees. The site makes no inference requests.
