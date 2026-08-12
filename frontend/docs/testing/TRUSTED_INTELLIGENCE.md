# Trusted intelligence release gate

Quantum Room treats model changes like code changes. A prompt or model should not ship until it passes the fixed evaluation dataset and its budget gates.

## What is versioned

Each generated meeting record stores the model, prompt ID, semantic prompt version, transcript fingerprint, input and output token counts, request latency, and estimated cost. The audit event carries the same run lineage.

The current post-meeting prompt is `meeting-record@3.0.0`. Changing its instructions requires a new version and a fresh live evaluation.

## Dataset and metrics

`evaluations/trusted-intelligence.v1.json` contains explicit decisions, committed actions, tentative suggestions, missing owners, contradictory statements, and conversations with no actionable evidence.

The evaluator reports:

- Item precision, recall, and F1.
- Evidence precision at transcript-segment level.
- Unsupported or forbidden claims as hallucinations.
- Contradictions that were reported without citing both sides.
- p95 latency and estimated cost.

Default release budgets require at least 90% evidence precision, zero hallucinations, zero missed contradictions, p95 below 45 seconds, and average estimated cost below $0.10 per evaluated meeting. Environment variables beginning with `AI_EVAL_` can tighten these gates.

## Running evaluations

- `npm run test:intelligence-eval` validates the evaluator and dataset wiring against the checked-in gold answers.
- `npm run test:intelligence-eval -- --predictions=/absolute/path/predictions.json` scores saved candidate-model output without making an external request.
- `npm run test:intelligence-eval:live` evaluates the configured model against every case and records the release-gate result. It requires a valid rotated OpenAI key and configured per-million-token prices.

The checked-in gold run proves the scoring system works; it is not evidence that a live model passed. A release candidate becomes trusted only after the `--live` run passes with the exact model and prompt version being deployed.

## Human-correction analytics

Meeting confirmation records whether each AI proposal was accepted unchanged, edited, rejected, or supplemented by a human-added outcome. Speaker-attribution corrections are also counted. Administrators can read tenant-isolated aggregates from `/api/admin/intelligence-quality`; raw meeting content is not returned by that endpoint.

Use correction rate by model and prompt version as a production quality signal. A rising edit or rejection rate should block rollout even if the offline dataset still passes.
