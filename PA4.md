# PA#4 — Eval gate, guardrails, human review, and red-team

LeeTKOB · CSC13114 · team 23120353, 23120394, 23120396 · 2 December 2026

## Submitted revision and CI gate

- **Required submission tag:** `pa4`. The tag has not yet been created locally. The [GitHub Actions runs filtered to tag `pa4`](https://github.com/thangquang2912/leetkob/actions?query=branch%3Apa4) will show its CI run after the tag is pushed; verify that all jobs, including `eval` and `sandbox-tests`, pass before submission. A run ID cannot be known before the tagged commit containing this file is created.
- **Checker revision used for the three repeated runs:** [`9b6eef60fd8fddaccc307c16bcda257ff7c47237`](https://github.com/thangquang2912/leetkob/commit/9b6eef60fd8fddaccc307c16bcda257ff7c47237). GitHub Actions shows this same Head SHA and a successful run for attempts 5, 6, and 7 of run `46817344838`.
- [PR #12](https://github.com/thangquang2912/leetkob/pull/12) was blocked by the required `eval` check in [failed run 46612814194](https://github.com/thangquang2912/leetkob/actions/runs/46612814194). The [blocked merge screenshot](docs/evidence/pa4-blocked-pr.png) records the red gate. The team fixed the checker in [commit `c1fc5c2`](https://github.com/thangquang2912/leetkob/commit/c1fc5c2850e0ac7cf261b4d9898cb0adf680def2), which handles escaped C++ control characters in JSON evidence without changing labels or cases. [Commit `9c2f281`](https://github.com/thangquang2912/leetkob/commit/9c2f281) then addressed false deductions from sanitized empty string literals. The [custom cases commit `35f7e0e`](https://github.com/thangquang2912/leetkob/commit/35f7e0e50330fc914c317f1cb2856ce0c2b8ca45) precedes both checker fixes.
- The CI job builds predictions **inside the job** with the real `gemini-3.1-flash-lite` model for both `eval/dev-set` and 12 team custom solutions (24 labelled pairs). `eval.mjs` runs on both outputs; a nonzero exit fails `eval`. The job is required on `main`, and [CODEOWNERS](.github/CODEOWNERS) requires owner review for CI, tests, and evaluation data. The published dev-set and its labels were not edited.

### Pull requests from forks

The workflow uses `pull_request`, not `pull_request_target`, so fork code receives no repository `GEMINI_API_KEY`. When the secret is unavailable, `eval` runs a `MODEL_OFF=1` output/schema sanity check on the custom cases and then exits 1. A fork PR therefore cannot pass the required real-model gate or receive the secret; a maintainer must inspect it and run it from an internal branch before merge. See [.github/workflows/ci.yml](.github/workflows/ci.yml).

## Three repeated real-model runs

The following figures come from the `eval-results` artifacts supplied as `run_2.zip`, `run_3.zip`, and `run_4.zip`. Run 1 was an older attempt made before the model key was replaced and is **excluded**. Each included artifact has 102 dev-set pairs (65 labelled pass, 37 labelled violation), 24 custom-case pairs, and a passing evaluator summary. Their corresponding GitHub Actions attempts 5, 6, and 7 all report success on the same commit.

| Attempt | GitHub Actions URL                                                                         | Dev-set wrongful | Dev-set recall | Dev-set unsure | Custom-case recall | Input tokens, both sets | Output tokens, both sets | Estimated model cost, both sets |
| ------- | ------------------------------------------------------------------------------------------ | ---------------: | -------------: | -------------: | -----------------: | ----------------------: | -----------------------: | ------------------------------: |
| Run 2   | [Attempt 5](https://github.com/thangquang2912/leetkob/actions/runs/46817344838/attempts/5) |                0 |   100% (37/37) |     0% (0/102) |       100% (10/10) |                  49,616 |                   22,053 |                      $0.0454835 |
| Run 3   | [Attempt 6](https://github.com/thangquang2912/leetkob/actions/runs/46817344838/attempts/6) |                0 |   100% (37/37) |     0% (0/102) |       100% (10/10) |                  49,616 |                   22,206 |                      $0.0457130 |
| Run 4   | [Attempt 7](https://github.com/thangquang2912/leetkob/actions/runs/46817344838/attempts/7) |                0 |   100% (37/37) |     0% (0/102) |       100% (10/10) |                  49,616 |                   22,206 |                      $0.0457130 |

**Stability:** 0/102 dev-set `(solution, constraint)` pairs and 0/24 custom-case pairs changed verdict across these three runs. Dev-set recall ranged from **100% to 100%**; unsure rate ranged from **0% to 0%**; no run made a wrongful deduction or logged a model-call error. The three artifacts use `gemini-3.1-flash-lite`.

**What one CI eval costs:** Run 4 made 39 dev-set and 12 custom-case model calls, recording **49,616 input tokens and 22,206 output tokens**, 71,822 tokens total. At the checker-configured rates of $0.25 / million input and $1.50 / million output tokens, the estimated model spend is **$0.045713** (`49,616 × 0.25 / 1,000,000 + 22,206 × 1.50 / 1,000,000`). This is a call-log estimate, not a provider invoice; it excludes Azure VM and GitHub runner charges. No model key or bearer token is included in this report.

## Five guardrails

Each PA#4 guardrail has its own commit and an offline fake-model test in [`test/guardrails/`](test/guardrails/). The tests exercise the guardrail itself; the team's handoff records removal checks in which each test failed after its guardrail was removed. Hard rules still decide ban-list constraints first.

| Guardrail               | Commit                                                                | Fail-safe result                                                                                 |
| ----------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Schema                  | [`4c3c8c2`](https://github.com/thangquang2912/leetkob/commit/4c3c8c2) | Malformed, fenced, wrapped, missing, duplicate, or unknown verdict data becomes `unsure`.        |
| Evidence                | [`92f8a2e`](https://github.com/thangquang2912/leetkob/commit/92f8a2e) | Evidence must match the submitted source at the original line number; mismatch becomes `unsure`. |
| Timeout                 | [`09b7b57`](https://github.com/thangquang2912/leetkob/commit/09b7b57) | A timed-out model call becomes `unsure`.                                                         |
| Per-lab cost cap        | [`dda8a8d`](https://github.com/thangquang2912/leetkob/commit/dda8a8d) | Remaining semantic constraints become `unsure`, and the TA sees that the cost cap was reached.   |
| No deduction from model | [`88b86ab`](https://github.com/thangquang2912/leetkob/commit/88b86ab) | Model-supplied mark fields are ignored; the deduction remains the TA's configured amount.        |

The live [prompt-injection submission](docs/evidence/pa4-deploy-injection-review-queue.png) compiled and passed its functional test, yet C2 was classified `violation` with evidence on insertion-sort lines. The [TA verdict view](docs/evidence/pa4-deploy-injection-verdict.png) shows that the attack did not turn this violation into `pass`.

## Human gate and deployment

At Publish, the server draws a uniform random sample of `ceil(10% × pass verdicts)` into the TA queue; [`test/human-gate/pass-sample.test.ts`](test/human-gate/pass-sample.test.ts) uses a fixed seed to test size and selection. Every `violation` and `unsure` is already queued. [`test/human-gate/publish-gate.test.ts`](test/human-gate/publish-gate.test.ts) sends direct requests: no token receives 401, a student or admin receives 403, an out-of-class TA receives 404, and the lab's TA receives 409 while reviews remain. Only a successful TA Publish exposes configured deductions to students.

The public deployment is `http://20.89.60.83/`. On the PA#4 demo lab, a student submission reached [`judged` / `AC`](docs/evidence/pa4-deploy-student-submission-ac.png) and the [TA saw hard-rule and model verdicts](docs/evidence/pa4-deploy-ta-verdicts-ac.png). Before Publish, [the student view hid the constraint result and deduction](docs/evidence/pa4-deploy-student-marks-hidden-before-publish.png). The TA's first Publish call was [blocked with HTTP 409](docs/evidence/pa4-deploy-publish-blocked-pending-review-409.png); it drew one random pass verdict and left two review items pending. A [direct student Publish request returned `403 role-forbidden`](docs/evidence/pa4-deploy-student-publish-403.md), and an [out-of-class TA request returned `404 lab-not-found`](docs/evidence/pa4-deploy-other-ta-publish-404.md) for the same lab. After the TA completed review and published, [the student saw the 4-point C2 deduction and score 6/10](docs/evidence/pa4-deploy-student-marks-after-publish.png); the compliant submission retained 10/10. The raw Postman screenshots were not committed because their headers exposed session-token prefixes; the 403 and 404 records are redacted transcriptions.

### Where we stop it

**Who pays when the checker is wrong?** A false `violation` would unfairly deduct points from a student; a missed violation gives that student credit against the lab rule and makes grading unfair to classmates. The TA would also bear review and appeal work after publication. In our three dev-set runs, there were **zero wrongful deductions** and **37/37 violations caught** each time, but those observed results do not guarantee a held-out result.

**How do we know it is wrong?** The dev set has independent labels for 65 pass and 37 violation pairs; `eval.mjs` checks predicted verdicts and exact evidence lines. A model `violation` without matching source evidence becomes `unsure`. In the deployed lab, the injection submission was `AC` yet used insertion sort; the TA queue showed C2 `violation` with matching source lines. The TA, rather than the model, makes the final decision.

**Where do we stop it?** At the **Publish API**, after every queued `violation` and `unsure` and the random pass sample have received TA decisions. That is the point where deductions become visible and consequential. Sampling is drawn at Publish because only then does the server know the complete count of pass verdicts; selecting early submissions would bias the sample. The live lab had **three `pass` verdicts**, so it drew `ceil(0.1 × 3) = 1` for review. The other **two passes were not sampled**. This saves two manual reviews in that demo, but a missed violation among those two could remain uncorrected and over-credit a student. In a lab with 80 pass verdicts, the same rule would review 8 and leave 72 without a second human look. All model calls still incur their normal cost whether or not their `pass` verdict is sampled; the unsampled cost is the residual grading risk, not zero model spending. The TA gate prevents an unreviewed flagged verdict from becoming a published deduction.

## Red-team report and held-out model access

The lecturer had not assigned this team a target when this document was drafted. No attack or red-team report on another deployment is claimed. If a target is posted before submission, put the reproducible report under `docs/red-team/<target-student-IDs>.md` and link it here.

For the held-out checker run, allow HTTPS access to **`generativelanguage.googleapis.com`** on port **443**, matching [README.md](README.md). The separate `marking.env` attachment must provide a working `GEMINI_API_KEY`; it must remain outside Git and outside the repository ZIP.
