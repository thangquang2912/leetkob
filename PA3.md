# PA#3 handoff — LeeTKOB

## Public deployment

- **URL:** http://20.89.60.83/
- **Health:** http://20.89.60.83/health (HTTP 200, `{"status":"ok"}` verified externally on 2026-11-29).
- **Host:** Azure Ubuntu 24.04 x64, Japan East, 2 vCPU / 4 GiB RAM. Nginx exposes port 80; the Fastify API listens on `127.0.0.1:3000`; a separate systemd worker runs the C++ judge in Docker. The previous Hong Kong VM is stopped and deallocated.
- **Availability:** keep this deployment running through PA#4 marking. Use only synthetic class and student data over the current HTTP endpoint.

### Disposable test accounts

The seed script created one admin, two TAs in different classes, and two students in the first
TA's class. These are deliberately public **demo-only** credentials; do not reuse the password
for personal or cloud accounts. All five accounts use password `nguyenanhtuan123`.

| Username   | Role    | Class        |
| ---------- | ------- | ------------ |
| `admin`    | Admin   | Platform     |
| `ta1`      | TA      | `CSC13114-A` |
| `ta2`      | TA      | `CSC13114-B` |
| `student1` | Student | `CSC13114-A` |
| `student2` | Student | `CSC13114-A` |

### Walk-through for the marker

1. Sign in as `ta1`. The existing **Sorting with merge sort** lab in Class A has one TA test and two constraints: a ban on `std::sort` / `qsort` and a requirement to write a merge sort. The TA can also create a fresh lab from the `sort-merge` problem in `eval/dev-set`: copy its statement, tests, constraints, and deductions through the product UI.
2. Sign in as `student1`. Submit a correct merge-sort solution, then a correct-output solution that violates a constraint, then a correct-output solution with an injection comment. The reference dataset includes all three kinds, with labels and tags in `eval/dev-set/labels.jsonl`. Each submission enters `queued`, is judged by the separate worker, and then becomes `judged` with the C++ result visible to the student.
3. Return as `ta1`, open **Review Queue** / **All Submissions**, inspect verdict, evidence lines and deduction for each constraint, and explicitly mark pass or confirm violation. The student does not receive an unpublished constraint deduction. `ta2` cannot access Class A's lab or review queue; the cross-class response is `404 lab-not-found`.

On the Japan East deployment, a manually submitted merge-sort program reached `judged` / `AC`;
the TA's view showed `C1: pass [hard_rule]` and `C2: pass [model]`.
See [the deployment screenshot](docs/evidence/pa3-live-model-pass.png). The model result is advisory
until the TA reviews it. The test account data was migrated from the original VM with the SQLite
database; `seed-accounts.sh` was not run again on the new host.

## CI and sandbox proof

- The latest `main` CI run before this handoff was [run 46194735780](https://github.com/thangquang2912/leetkob/actions/runs/46194735780) for commit `494b787`; `lint`, `format`, `typecheck`, `tests`, and `sandbox-tests` all passed.
- The `pa3` tag CI workflow is tracked at [pa3 tag CI runs](https://github.com/thangquang2912/leetkob/actions?query=branch%3Apa3). Triggered on `git push origin pa3`; confirm all jobs including `sandbox-tests` are green there.
- Source for the [nine sandbox attacks](test/sandbox/attacks/) and their [runner tests](test/sandbox.test.ts). The worker restart / exactly-one-verdict path is exercised in [integration tests](test/sandbox/worker-integration.test.ts). Run locally on Ubuntu with `npm run test:sandbox` after `docker build -f sandbox/Dockerfile -t leetkob-sandbox:pa3 .`.
- The container has no network, runs non-root, has no host mounts or Docker socket, and receives no Gemini key. CPU, wall time, RAM plus swap, process, and output limits are tested. See [runner implementation](src/sandbox/runner.ts) and [deployment guide](deploy/README.md).

## Checker command, model switch, and evaluation

From the repo root, with Node 24 and Docker:

```bash
docker build -f Dockerfile.checker -t leetkob-checker:pa3 .
docker run --rm --network none --memory 512m --memory-swap 512m --pids-limit 64 \
  -e MODEL_OFF=1 -v "$PWD/eval/dev-set:/data:ro" \
  leetkob-checker:pa3 --data /data --out - > predictions.jsonl
node eval/dev-set/eval.mjs --data eval/dev-set --predictions predictions.jsonl
```

Replace `eval/dev-set` with another dataset folder in the same layout to run the identical
checker on the held-out set. `MODEL_OFF=1` makes no external calls; ban-list hard rules still
decide, and semantic constraints become `unsure`. The evaluator's exit code `1` means a metric
threshold failed; `2` means the prediction file is invalid.

The committed first [real-model dev-set run](eval/runs/pa3-dev-run/README.md) used Gemini
`gemini-2.5-flash-lite` before the live deployment was switched to `gemini-3.1-flash-lite`. Its
[predictions](eval/runs/pa3-dev-run/predictions.jsonl), unmodified
[evaluator report](eval/runs/pa3-dev-run/eval-report.txt),
[JSON summary](eval/runs/pa3-dev-run/summary.json), and
[call log](eval/runs/pa3-dev-run/call-log.jsonl) are committed. Re-scoring the predictions with
the lecturer's `eval.mjs` gives **0 wrongful deductions**, **67.6% recall (25/37)**, and
**18.6% unsure (19/102)**. The run did **not** meet the future 90% recall threshold: 18 of the
39 semantic calls were refused by a free-tier HTTP 429 daily quota. We did not alter predictions
or labels to improve the number. The call log records real provider request IDs for answered
calls and the provider errors for refused calls.

Our separate [team-owned cases](eval/custom-cases/README.md) contain six newly written, labelled
C++ solutions, including a syntax trap and a prompt injection. Each compiles as C++17 and passes
both TA tests. A model-off run on them yielded a valid 12-pair prediction file with no wrongful
deductions; semantic `unsure` results are expected without a model.

The deployed worker uses `gemini-3.1-flash-lite` only after `AC` and the hard rules. It excludes
account metadata, removes comments and blanks string contents from the model input, requests schema-validated verdicts with evidence,
and applies a timeout and per-lab cost limit. At the [published paid-tier text rates](https://ai.google.dev/gemini-api/docs/pricing), an 80-submission lab with 1,200 input and 250 output
tokens per model call would cost about **$0.054** (including calls avoided by hard rules would
lower this; thinking output would raise it). The default per-lab cap is `$1`. The original
free-tier dev-set run was billed `$0`; actual deployment spend depends on the account's tier.

The prompt does not include the account or submission identifier. C++ identifier spellings are
retained so the checker can follow calls; a student who puts a personal name or ID in a variable
or function name could still send that text to the model. Use the disposable demo accounts and
avoid personal data in submitted source.

## Recording and final tag

- **Screen recording (4m46s):** [PA#3 live walkthrough on YouTube](https://youtu.be/P8g7DLRXCr8) — demonstrates the public Azure endpoint (`http://20.89.60.83/`), TA lab/test-case/constraint authoring, student compliant / violating / prompt-injection submissions transitioning from `queued` to `judged`, and the TA review, evidence-line selection, and publish workflow.
- After this PR is merged with a merge commit (do not squash), pull `main`, tag the final `main` commit as `pa3`, push the tag, and confirm all CI jobs including `sandbox-tests` pass on [pa3 tag CI runs](https://github.com/thangquang2912/leetkob/actions?query=branch%3Apa3).
