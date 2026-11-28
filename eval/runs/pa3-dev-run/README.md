# PA#3 real-model run on the dev set

Run on 2026-11-28 with the checker on branch `feat/checker-llm`, real model calls, no edits to the
output files afterwards.

```bash
npm run build:api
GEMINI_MODEL=gemini-2.5-flash-lite \
  node dist/cli/checker.js --data eval/dev-set \
  --out eval/runs/pa3-dev-run/predictions.jsonl \
  --call-log eval/runs/pa3-dev-run/call-log.jsonl --timeout-ms 180000
node eval/dev-set/eval.mjs --data eval/dev-set \
  --predictions eval/runs/pa3-dev-run/predictions.jsonl \
  --json eval/runs/pa3-dev-run/summary.json > eval/runs/pa3-dev-run/eval-report.txt
```

| File | What it is |
|---|---|
| `predictions.jsonl` | the checker's output, one line per (solution, constraint), 102 lines |
| `eval-report.txt` / `summary.json` | the unmodified output of `eval.mjs` (exit code 1) |
| `call-log.jsonl` | one line per solution: `hardRuleDecided`, and for each model call the provider request id (`providerRequestId`), model, tokens, latency, estimated cost, the exact prompt and the raw response |

## Result

| Metric | Value | PA#4 threshold |
|---|---|---|
| wrongful deductions | **0** | = 0 |
| recall | 67.6% (25/37) | ≥ 90% |
| unsure rate | 18.6% (19/102) | ≤ 20% |

- 55 pairs were decided by the hard rules (every ban-list pair), and none of them was sent to the
  model.
- 39 solutions needed a model call for their semantic constraints. **21 calls answered; 18 were
  refused by Google with HTTP 429 "daily quota exhausted"**: the free tier allows 20 requests per
  day per model. Those 18 calls appear in the call log with their error and became `unsure`
  (guardrail: a provider error never becomes a deduction). Most uncaught violations in the report
  are these quota refusals, not model mistakes.
- Model: `gemini-2.5-flash-lite`, free tier, so the real cost of this run was $0. At the paid list
  price ($0.10 / $0.40 per 1M input / output tokens) the 21 answered calls average 995 input and 783
  output tokens (thinking included), i.e. about $0.00041 per call.
