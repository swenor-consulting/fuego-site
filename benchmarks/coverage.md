# Fuego benchmark checklist

Generated from engine registry `b1f85c71d31d579870f5b277dd369d094eabc717`. A gap means the registry lacks evidence for that setup. A test may already exist elsewhere.

## Collect next

Run the same GSM8K and HumanEval items on the setups missing them. Check for existing artifacts first. While tuning, use short regression checks. Run the publication suite on a stable build.

| Profile | Connection | Math | Coding | Greedy parity | Mean first token, one user |
| --- | --- | --- | --- | --- | --- |
| `muse1` | local | Missing | Missing | Pass | Missing |
| `muse2` | unspecified | Missing | Missing | Pass | Missing |
| `muse4` | switch | 39/40 | 20/20 | Pass | Missing |
| `deep4-switch` | switch | Missing | Missing | Missing | 93.5 ms |
| `deep4-ring` | ring | Missing | Missing | Missing | 98.9 ms |

## Evidence to collect

- Confirm the connection for `muse2` or rerun the switch and direct link separately.
- Archive sanitized speed artifacts for muse1, muse2, muse4.
- Archive sanitized quality artifacts for muse1, muse2, muse4, deep4-switch, deep4-ring.

Repeat the same coding prompts over streaming HTTP for every setup. Pin input and output lengths, tokenizer, sampling, concurrency, warmup, cache and thermal conditions. Record per-run timings, repeat counts, mean and tail latency. Keep terminal and streaming results distinct. A median cannot substitute for the mean.

Record engine revision, exact model and draft weight revisions, quantization, reasoning mode, dataset and harness revisions, item IDs, prompts or their hashes, scoring rules, failures and timeouts. Store sanitized evidence with SHA-256 hashes and explicit parity results. Never reuse a quality score across unverified configurations.

## Before reporting broader capability

The v1 answer quality score equally weights MMLU-Pro, GPQA Diamond, LiveCodeBench and IFEval. Keep GSM8K and HumanEval separate. Only publish an index for a ready setup with complete results from the pinned protocol, recorded weights and matching engine revisions.

Scored setups: none.

- Collect MMLU-Pro results for muse1, muse2, muse4, deep4-switch, deep4-ring.
- Collect IFEval results for muse1, muse2, muse4, deep4-switch, deep4-ring.
- Collect GPQA results for muse1, muse2, muse4, deep4-switch, deep4-ring.
- Collect LiveCodeBench results for muse1, muse2, muse4, deep4-switch, deep4-ring.

Keep speed and parity separate. Use task-specific measures for decision models.
