# AI-LOG.md — LeeTKOB

This file tracks assistant usage across project milestones (`PA#2`–`PA#5`), including what was kept, what was changed, what was rejected, and what was written or verified by hand.

## Model Provider, Data Privacy & Cost Declaration

- **Product LLM feature (PA#3 deployment)**: Google Gemini (`gemini-3.1-flash-lite`), with a **$1.00 USD per-lab** estimated-cost cap enforced by the worker (`80 × (1,200 × $0.25 + 250 × $1.50) / 1,000,000 = $0.054 USD` for 80 submissions at our expected prompt/output token budget, matching [README.md](README.md)). The original committed dev-set run used `gemini-2.5-flash-lite`; see its recorded quota failures and unchanged metrics in `eval/runs/pa3-dev-run`.
- **Data leaving our system**: The lab statement, TA constraints, and `Accepted` C++ source without submission/account metadata. The code stripper removes comments and blanks string contents before a model call, so identity in those locations is removed; student identifiers written as C++ variable or function names are not currently anonymized. Students are informed at submission time.
- **PA#2 model cost**: **$0.00 USD** (all PA#2 endpoints and contract tests run against deterministic in-memory fixtures; no live LLM calls are made in unit/contract tests or CI).

---

## 2026-11-11 — CI quality gate workflow and branch protection setup (PA#2)

Tool: Antigravity (Gemini)
Asked for: A GitHub Actions workflow `.github/workflows/ci.yml` running lint, format check, typecheck, and tests on Node 24 LTS for `main` and tag `pa2`.
Kept: The four parallel jobs (`lint`, `format`, `typecheck`, `tests`) pinned to Node 24 with `npm ci` and the exact four `npm` scripts from `README.md`.
Changed: Removed `paths-ignore: ['**.md', 'docs/**']` from the pull_request trigger so all four required status checks always execute and report on documentation-only pull requests.
Rejected: A suggested `|| true` / `continue-on-error: true` fallback on the `format` job during initial setup, because a check that cannot fail defeats the branch protection gate. Added a rule to `AGENTS.md` (`Never` section) banning `paths-ignore` and `continue-on-error` on required CI jobs.
By hand: Configured GitHub branch protection rules on `main` (require PR, require all 4 checks, include administrators) and verified the blocked PR gate.

## 2026-11-11 — `GET /labs/{labId}/review-queue` contract specification (PA#2)

Tool: Antigravity (Gemini)
Asked for: Draft `docs/contract/review-queue.md` following the IA#3 `CONTRACT.md` five-section structure for the TA review queue endpoint.
Kept: The five-section layout (`Conventions`, `Errors`, `Resources`, `Endpoints`, `Versioning and Change Policy`), RFC 9457 Problem Details schema, and the 6-step verification order.
Changed: Unified cross-class TA access (`ta` of Class B requesting a Class A lab) with non-existent `labId` under `404 lab-not-found` instead of returning `403`, so the API never leaks the existence of another class's lab. Added deterministic tie-breaking (`queuedAt` ascending, then `reviewId` ascending).
Rejected: Cursor-based pagination for `review-queue`; replaced with explicit 1-based `page` (`1..1000000`) and `pageSize` (`1..100`, default `20`) returning `{ items, page, pageSize, total, hasNext }` and documented snapshot shift behaviour under `Cache-Control: no-store`.
By hand: Reviewed field rules, error slugs, and verification precedence against the class project brief.

## 2026-11-11 — Fastify 5 endpoint implementation and query parser (PA#2)

Tool: Antigravity (Gemini)
Asked for: Implement `GET /labs/:labId/review-queue` in `src/app.ts` with token authentication, role/ownership checks, pagination validation, and RFC 9457 error responses.
Kept: Dependency-injected `buildApp({ store, verifyToken })` architecture, seed store in `src/store.ts`, and `sendProblem` helper in `src/errors.ts`.
Changed: Replaced Fastify's default `request.query` object coercion with raw query parsing via `URLSearchParams(rawQuery)` and strict regex `/^[1-9][0-9]*$/`, and split `try/catch` around store calls after `eslint` (`@typescript-eslint/return-await`) flagged unawaited `sendProblem` returns inside a `try` block. Fastify's default parser allowed `page=01`, `page=1.0`, and duplicate `?page=1&page=2` without error. Recorded this failure mode in `AGENTS.md` (`Never` section).
Rejected: Reading `.env` tokens directly inside `src/app.ts` at module import time; moved environment token loading exclusively to `src/server.ts` so tests can inject isolated ephemeral tokens per run.
By hand: Verified error response headers (`WWW-Authenticate: Bearer` on `401`, `application/problem+json` on all `4xx`/`5xx`, `Cache-Control: no-store` on `200`).

## 2026-11-11 — Contract test suite and deliberate contract break (PA#2)

Tool: Antigravity (Gemini)
Asked for: Write Vitest contract tests in `test/review-queue.contract.test.ts` using `fastify.inject()` covering all error types, verification order, class isolation, tie-breaking order, and pagination edges.
Kept: The 5-part test suite structure and `assertProblemDetails` helper checking `type`, `title`, `status`, `detail`, `instance`, and verifying no stack trace or internal DB string leaks on `500 internal-error`.
Changed: Added explicit precedence tests sending requests that simultaneously violate multiple rules (e.g., missing token + bad UUID + `page=0`) to prove the server halts at the exact step dictated by the contract.
Rejected: Mocking the route handler or bypassing authentication middleware in pagination tests; every test goes through the full HTTP injection pipeline with 4 distinct test principals (`taClassA`, `taClassB`, `student`, `admin`).
By hand: Executed the deliberate contract break in commit `9a7f156` on PR #2 (changing `DEFAULT_PAGE_SIZE` from `20` to `21` in `src/app.ts` without touching tests or contract) to confirm CI failed red (`run 42947353221`), then restored `20` to turn CI green.

## 2026-11-28 — SQLite WAL store, job queue, and separate worker (PA#3)

Tool: Antigravity (Gemini)
Asked for: Implement the SQLite WAL schema, job queue, separate worker loop (`src/worker.ts`), and queue tests covering worker restart and idempotent evaluation (`test/queue.test.ts`).
Kept: Normalized SQLite schema (`src/db/schema.ts`), transactional evaluation/publish storage, `requeueRunningJobs()` on worker startup, and deterministic `processNextJob()` tests.
Changed: Tightened `startWorkerLoop` stop checks (`isStopping`) and stub parameters to pass ESLint `strictTypeChecked`, and added Node 24 `process.loadEnvFile` support with empty-string fallback protection in `src/config/env.ts` and `src/worker.ts` after verifying that blank keys in `.env` evaluate to `''` instead of falling back to defaults.
Rejected: Running judge/checker evaluation synchronously inside the HTTP request handler; kept a separate `judge_jobs` table and standalone worker process so worker restarts judge each submission exactly once.
By hand: Wrote `claimNextQueuedJob()` in `src/db/sqlite-store.ts` using `BEGIN IMMEDIATE` to atomically claim queued jobs and transition submission status inside one transaction.

## 2026-11-28 — Layered REST API, FAQ enforcement, and React + Vite SPA (PA#3)

Tool: Antigravity (Gemini)
Asked for: Refactor the backend into layered routes/controllers/services, add `seed-accounts` CLI and E2E API tests (`test/e2e-flow.test.ts`), and build a modular React + TypeScript + Vite SPA under `web/`.
Kept: Layered Fastify routes/controllers/services preserving the PA#2 `GET /labs/:labId/review-queue` contract, RFC 9457 error handling, student privacy rules (`FAQ-02`, `FAQ-06`, `FAQ-08`, `FAQ-09`, `FAQ-11`, `FAQ-12`), static asset traversal hardening (`test/ui.test.ts`), and Vite build into `dist/public`.
Changed: Pinned `vite@^6` and `@vitejs/plugin-react@^4.3.4` after an initial `ERESOLVE` peer conflict with `vitest@3.2.7`; converted controller handlers to arrow properties to satisfy `@typescript-eslint/unbound-method`; added an inline SVG favicon in `web/index.html` and reset the editor textarea on lab switch in `web/src/pages/StudentLabPage.tsx` after headless Playwright caught a `/favicon.ico` 404 console error and stale code state; enriched `GET /labs` with `className` and TA-only `pendingReviewCount` (omitted for students per `FAQ-08`).
Rejected: Two earlier UI approaches — (1) serving the entire frontend from a single inline HTML/JS file, replaced with a modular React + TypeScript + Vite SPA separated into `pages/`, `components/`, `services/`, and `context/`; (2) exposing raw 36-character UUIDs across cards/dropdowns and an "Open Lab by UUID" sidebar input, replaced with instant search-by-lab-name, compact `#xxxxxxxx` submission tags, and a `Copy Link` button for direct URL testing. Also deferred soft-delete and post-open lab editing (`FAQ-07`) out of PA#3 scope.
By hand: Directed the architecture split, UI redesign direction, and scope boundaries; verified all 6 role journeys, zero visible UUIDs, and zero console/page errors via Playwright and `npm test` (38/38 passing).

## 2026-11-29 — Japan East deployment and live model verification (PA#3)

Tool: Codex (GPT-6), with human-run Azure Portal and SSH steps.
Asked for: Move the working deployment to a VM whose outbound Gemini requests are permitted, verify the real judge and semantic checker, and prepare the PA#3 handoff.
Kept: The separate API and worker services, Nginx reverse proxy on port 80, Docker C++ sandbox, and existing SQLite database and test accounts. A public health request returned HTTP 200. A new student submission reached `judged` / `AC`, with TA-facing `C1: pass [hard_rule]` and `C2: pass [model]`; the screenshot is in `docs/evidence/pa3-live-model-pass.png`.
Changed: Moved from the East Asia VM, where the Gemini API returned `FAILED_PRECONDITION` for user location, to Japan East. Updated the checker default to `gemini-3.1-flash-lite` in commit `eae0694`, after the older model returned HTTP 404 for new users. Stopped and deallocated the old VM after migration.
Rejected: Treating `AC` alone or a model-off `unsure` result as proof that the semantic LLM worked; the live TA view explicitly shows `[model]` for C2. Did not modify the dev-set labels or hide the original run's HTTP 429 failures.
By hand: The VM owner created the replacement VM, connected by SSH, migrated the database, tested the live submission and TA view, and deallocated the old host. The actual Gemini key remains only in the worker's host environment and is not in this repository.

## 2026-11-29 — Own checker cases and honest handoff (PA#3)

Tool: Codex (GPT-6).
Asked for: Finish the hand-in files, provide six independently labelled cases, and check that all sample C++ programs are accepted by the Docker judge before using their semantic labels.
Kept: The lecturer's untouched `eval/dev-set`, the original committed real-model call log and evaluator output, the model-off checker interface, and the nine sandbox attacks already in CI.
Changed: Added `eval/custom-cases` with six C++17 solutions and twelve labelled pairs, including a comment-only banned-name trap and an injection comment. Compiled and ran every solution against both TA tests inside the sandbox image; all produced the expected outputs. A model-off checker run emitted a valid prediction file with zero wrongful deductions; six semantic pairs remained `unsure`, as designed. Updated `README.md`, `PA3.md`, and the self-assessment with the live deployment and the original 67.6% recall / 18.6% unsure figures.
Rejected: Changing ground-truth labels or predictions to force `eval.mjs` exit code 0. The model-off own-case evaluator exits 1 for low recall, while its prediction file remains valid; exit 2 would mean malformed output.
By hand: Reviewed each solution's algorithm, line-number evidence, and input/output fixtures against the labels. A screen recording and the final `pa3` tag CI run still require completion before the final hand-in.

## 2026-12-01 — Custom cases and required real-model eval gate (PA#4)

Tool: Antigravity (Gemini), directed and reviewed by the team member responsible for Steps 1–2.
Asked for: Expand the team dataset to at least ten labelled cases before checker edits; add a real-model `eval` job and a required check; diagnose the genuinely blocked [PR #12](https://github.com/thangquang2912/leetkob/pull/12).
Kept: The untouched published dev set, the separate team custom cases, predictions produced inside CI, `eval.mjs` as a failing gate, and owner review for CI, tests, and eval data.
Changed: The custom dataset was expanded to 12 solutions / 24 pairs in `35f7e0e` before the checker fixes. The `eval` job and CODEOWNERS were added in `89a9b29`. On the red PR, three custom violations became `unsure` because C++ `\n` evidence was decoded as a newline inside model JSON. Commit `c1fc5c2` fixed generic JSON control-escape handling and added an offline regression test; `9c2f281` later avoided false deductions from sanitized empty string literals.
Rejected: Editing labels or custom `.cpp` files to turn the red gate green; committing predictions for CI to read; suppressing failure with `continue-on-error` or `|| true`; exposing secrets to fork PRs with `pull_request_target`.
By hand: The teammate compiled and ran all 12 custom solutions, reviewed their labels, configured the GitHub secret and required check, and retained the red PR/run as evidence. The later three-run analysis excluded an older run made before the key replacement.

## 2026-12-02 — Five guardrails and the human Publish gate (PA#4)

Tool: Claude Code, directed and reviewed by the team member responsible for Steps 3–4.
Asked for: Make schema, evidence, timeout, cost cap, and no-model-deduction guardrails independently testable with fake-model calls; draw a random 10% pass sample at Publish and reject direct unauthorized or premature Publish requests.
Kept: Hard rules before model calls; a TA-controlled deduction; server-side Publish authorization; fake-model tests with no network; and a fixed-seed test for uniform pass sampling.
Changed: Commit `88b86ab` updated a PA#3 test that expected a model-supplied deduction field to invalidate the whole answer; PA#4 requires the field to change nothing, while the verdict is still checked. The E2E tests now expect the first Publish to draw pass samples and return 409, then require TA review before a later Publish. Prior PA#3 call logs were replayed before tightening evidence matching; 21 recorded evidence entries were unaffected.
Rejected: An initial timeout fake-model helper that could not make its test fail when the guardrail was removed; the teammate replaced it with a raw client that reproduced the bug. A claim that lint was green based only on the last output line was rejected when CI found the error; `dab866b` fixed it and exit codes became the verification source.
By hand: The teammate removed each guardrail or Publish protection in turn and confirmed the corresponding test failed. The code and tests are in commits `4c3c8c2`, `92f8a2e`, `09b7b57`, `dda8a8d`, `88b86ab`, `53b4c8d`, and `d9b0d92`.

## 2026-12-02 — Deployment verification, repeated eval analysis, and hand-in documents (PA#4)

Tool: Codex (GPT-6), with human-run browser, Postman, GitHub Actions, and VM commands.
Asked for: Explain and check the production tests, preserve evidence, compare three real-model CI artifacts, and draft `PA4.md`, this log, and the self-assessment.
Kept: Human-observed deployment results and unmodified CI artifacts. The student saw `judged` / `AC` while constraint marks remained hidden before Publish; the TA saw an injection solution classified C2 `violation`; premature Publish returned HTTP 409 and drew one sampled pass; after TA review and Publish, the student saw the TA-configured four-point deduction.
Changed: Excluded the older `run_1.zip` after the team identified it as pre-key-replacement. The final comparison uses only `run_2.zip`, `run_3.zip`, and `run_4.zip`: 0/102 dev-set verdict changes, 100% recall, 0% unsure, and 0 wrongful deductions on all three. The report separates model-spend estimates from an actual provider invoice.
Rejected: Calling a student-visible `AC` result proof of semantic-model success; a separate TA view and the injection review item show `[model]`. The Postman screenshot with a visible bearer-token prefix was not copied into Git; its 404 result is described without publishing token material. No red-team result is claimed before a target is assigned.
By hand: The user redeployed and checked the live VM, submitted the C++ programs, exercised the TA flow and direct API requests, reran CI with the new key, and supplied screenshots, artifacts, and the URLs for attempts 5, 6, and 7 of run `46817344838`. GitHub Actions showed success for all three on Head SHA `9b6eef60fd8fddaccc307c16bcda257ff7c47237`.

## 2026-12-15 — HTTPS deployment, `GET /version`, one-command deploy and rollback (PA#5)

Tool: Claude Code, directed by the member responsible for deployment and appeals.
Asked for: HTTPS on `leetkob.site`, the running commit at `/version` and in the page footer, and one command each to deploy a release and to go back.
Kept: The version endpoint and footer, a database backup before each deploy, and a rollback that goes through the same quality gates and sandbox tests as a deploy (PR #16).
Changed: The assistant first kept `deploy.sh` and `rollback.sh` only inside the checkout. Our rollback drill caught it: after we deployed `pa4`, which is older than those scripts, the VM answered `rollback.sh: No such file or directory`, so there was no way back. PR #17 installs both tools in `/usr/local/sbin`.
Rejected: The first drill as evidence. The assistant's steps had us check out the new commit before the first deploy, so `releases.log` recorded the wrong previous release. We repeated the drill, and [its record](docs/evidence/pa5-rollback-drill.md) has the times and log lines.
By hand: Bought the domain, set the DNS records, the static IP and the firewall rule, ran certbot and every command on the VM. The first certificate covered only the Azure name; opening `leetkob.site` in a browser showed the warning, and we reissued it for all three names.

## 2026-12-19 — Appeals, live results and the product owners' FAQ (PA#5)

Tool: Claude Code, directed by the member responsible for deployment and appeals.
Asked for: Appeals for students and TAs with a contract, tests and pages; then a check of the whole product against the product owners' FAQ.
Kept: The contract in `docs/contract/appeals.md`, an append-only history of who, when and why, and polling instead of a push channel (PR #19).
Changed: The assistant built appeals before it had read the FAQ, so they had no time limit. Reading the FAQ caught that (FAQ-13, 7 days) and two older faults: Publish ignored the deadline (FAQ-12), and every submission was reviewed instead of only the latest (FAQ-02). Commit `6b38d8a` changed the contract and tests first, and six tests failed until `3b39cab` fixed the code. While building appeals we also found that a TA could still change a decision after Publish, and that a submission judged after Publish showed 10/10 before any review; `8199825` fixed both.
Rejected: Letting a TA change a published mark by hand, which FAQ-12 also allows. Only the appeal route exists, and `PA5.md` records that as a difference from the FAQ.
By hand: Opened and merged the PR, deployed `f26a935`, and decided to keep the TA's Reopen button, which `PA5.md` explains with FAQ-12 and FAQ-14.

## 2026-12-20 — Walkthrough script and accounts for marking (PA#5)

Tool: Claude Code, directed by the member responsible for deployment and appeals.
Asked for: A script of the six marking steps with two sample C++ programs, and separate accounts for the markers.
Kept: The script in `docs/walkthrough/`, checked first in Chrome against a local server with a fake judge and model, then on `leetkob.site` with the real sandbox and Gemini; and `deploy/marking-accounts.sh`, which prints random passwords once and stores only their hashes.
Changed: The demo accounts are no longer reused for marking, because `PA3.md` published their default password. The same script has an option that locks them.
Rejected: The assistant's first version of step 6. It copied student 2's submission ID to the clipboard and then had us copy a second command, which overwrote the ID. The automated local check never used the clipboard, so it missed this; running the steps by hand on the live site caught it. The script now prints the ID and asks for it last.
By hand: Created the accounts on the VM and ran all six steps on `leetkob.site` at commit `3a8fdc3`. Both C++ samples were judged `AC`, and the marks, the appeal history and the 409 and 404 refusals matched the script.

## 2026-12-20 — Structured logs, manual OpenTelemetry traces, metrics, and Alloy config (PA#5)

Tool: Antigravity (Gemini Helium), directed by the member responsible for observability and final release.
Asked for: Implement PR B (`feat/pa5-observability`) with `pino` JSON logs that never leak secrets or code, manual OpenTelemetry traces connected across the SQLite queue, metrics with a 60-second SLO bucket and API-side DB gauges, offline tests, and a token-free Grafana Alloy config.
Kept: `src/observability/` (`logger.ts`, `trace-context.ts`, `metrics.ts`, `telemetry.ts`), the additive `job_trace_contexts` table in `src/db/schema.ts`, manual spans across API and worker (`queue.wait`, `sandbox.judge`, `hard_rules`, `model.call`, `db.save_verdict`), `observability/alloy/config.alloy`, `observability/alloy/alloy.env.example`, `observability/README.md`, and the three offline tests (`test/observability-redaction.test.ts`, `test/observability-tracing.test.ts`, `test/observability-metrics.test.ts`).
Changed: Installing unpinned OpenTelemetry packages failed with `ERESOLVE` (`@opentelemetry/sdk-trace-base@2.12.2` conflicted with `@opentelemetry/exporter-*-otlp-http@0.303.0` on `@opentelemetry/api`); pinned the compatible v2 set (`@opentelemetry/api@1.9.1`, SDK `2.12.2`, OTLP HTTP exporters `0.223.3`) and `pino@10.4.0` to match Fastify 5. Replaced a dynamic `import('@opentelemetry/api')` inside Fastify's `onRequest` hook with a synchronous top-level import. Removed duplicate unit words from OTel metric names (for example `queue.oldest_job_age` with unit `s` instead of `queue.oldest_job_age_seconds`) so Prometheus/Mimir does not emit `_seconds_seconds` or `_usd_usd`. Fixed strict checks caught locally (`FastifyBaseLogger` typing, narrowing `judgeResult.verdict` before the `db.save_verdict` callback, `dataPointType` in the metrics test, and `response.json<T>()` in the tracing test).
Rejected: Logging raw error messages from `src/checker/gemini-client.ts` (which include `bodyText.slice(0, 300)`), using `submissionId` as a Loki label, and changing worker concurrency or `requeueRunningJobs()` before Load test 1. Also rejected the assistant's first draft of `test/observability-tracing.test.ts`, which called `store.createSession(token, userId)` instead of `(userId, token)` and failed `npm test` with `FOREIGN KEY constraint failed`.
By hand: Kept Grafana Cloud credentials out of chat and Git, reviewed the scope so worker concurrency stayed at 1 for Load test 1, and ran `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test` (21 files, 187 tests passed), and `npm run build:api`. Grafana Cloud dashboards, alert firing evidence, Viewer access checks, and real measured cost for an 80-submission lab will be added after deploying PR B and running the load tests.

## 2026-12-22 — Load test client, idempotent submit and lab stats (PA#5)

Tool: Claude Code, directed by the member responsible for deployment and appeals, on behalf of the member responsible for the load test.
Asked for: Everything the load test needs before its first run: 80 accounts, a way to retry without duplicates, the lab's model calls and cost, and a client in a container.
Kept: `src/cli/load-accounts.ts` with `deploy/load-accounts.sh`, the `Idempotency-Key` header stored in the new `submission_requests` table, `GET /labs/{labId}/stats` with its contract in `docs/contract/lab-stats.md`, and `load/run.mjs` with `load/Dockerfile`, which has no dependencies and needs no mounted files.
Changed: The plan had the client poll each of the 80 submissions. It reads the TA's submission list instead, one request every 2 seconds, which also gives the server's submit and judge times for p50 and p95 and shows duplicates per student. The idempotency table is new rather than a column on `submissions`, because the schema only adds tables and `CREATE TABLE IF NOT EXISTS` cannot add a column to the live database.
Rejected: Changing worker concurrency in the same change. The first run measures one worker, and `startWorkerLoop` requeues every running job when it starts, so several loops in one process would judge a submission twice; that fix waits for the result of the first run.
By hand: Ran `npm run lint`, `npm run format:check`, `npm run typecheck` and `npm test` locally. The client has not yet run against `leetkob.site`.

## 2026-12-23 — Load test runs, concurrent worker, deploy guard and the post-mortem (PA#5)

Tool: Claude Code, directed by the member responsible for deployment and appeals, on behalf of the member responsible for the load test and post-mortem.
Asked for: Run the load test twice on the live site, change what saturated first, write `load/RESULT.md`, and write the post-mortem of the wrong release deployed on 22 December.
Kept: `WORKER_CONCURRENCY` claim loops with a separate `SANDBOX_CONCURRENCY` limit (`src/queue/worker-loop.ts`, `src/worker.ts`, `test/worker-concurrency.test.ts`); the two checks in `deploy/deploy.sh` that refuse a VM-local branch and an older release; `load/RESULT.md`; the post-mortem and its evidence file.
Changed: The incident itself started with the assistant: it gave `sudo leetkob-deploy main` in chat, and on the VM `main` was a stale local branch 30 commits behind, so a PA#4 build went live. Its first post-mortem draft said `git branch -vv` showed the stale branch at 22:33:37; the journal showed git had refused to run then ("dubious ownership"), so the timeline was corrected to about 22:45, after the redeploy. While editing `worker-loop.ts` its script inserted the new code at the top of the file and then duplicated the imports; we rebuilt the file from `git show HEAD` and re-ran typecheck. Reading run 2's worker log, it first counted 6 sandboxes running at once; the logged `durationMs` includes the wait for a sandbox slot, and `docker events` showed at most 2 starting together, so RESULT.md cites the container events instead.
Rejected: Calling `requeueRunningJobs()` in each loop, which would requeue jobs another loop was judging (two tests fail when it is put back). A third change after run 2: the remaining limit is Gemini's per-minute quota, and we did not have time to measure a fix before the deadline.
By hand: Ran both load tests from a laptop and took the screenshots and `top` readings during each run, checked the deploy guard on the VM, read the alert history and emails, and created the Grafana rule that alerts on missing metrics (post-mortem follow-up 3), then made it fire by stopping Alloy for 8 minutes. Production model: `gemini-3.1-flash-lite` (`/etc/leetkob/worker.env`). Measured cost of one 80-submission lab, from `GET /labs/{labId}/stats`, which sums the logged cost of each model call: $0.0410 (run 1) and $0.0356 (run 2), 60 model calls each. `npm run lint`, `format:check`, `typecheck` and `npm test` (205 tests) passed before PR #23.

## 2026-12-23 — Grafana Cloud dashboards, alert fixes, Viewer trace lookup and config export (PA#5)

Tool: Antigravity (Gemini), directed and verified by the member responsible for observability and final release.
Asked for: Fix the SLO and queue alert rules before Load test 1, route notifications to a team email contact point, let the Grafana `Viewer` role inspect full trace waterfalls without Explore access, export the dashboards and alert rules cleanly into the repository, and complete `PA5.md` §4–5 and `SELF_ASSESSMENT_REPORT.md`.
Kept: Exported dashboard definitions (`observability/dashboards/leetkob-overview.json` and `observability/dashboards/submission-lookup.json`), the three-rule export (`observability/alerts/alert-rules.yaml`), the `leetkob-alerts` email contact point, the embedded Tempo `Trace Waterfall` panel driven by a `trace_id` dashboard variable, and the updated `PA5.md` §4–5 and `SELF_ASSESSMENT_REPORT.md`.
Changed: The first SLO alert rule (`SLO: Judge latency > 60s`) falsely fired from 21 December 17:29:30 to 22 December 21:42:30 with `{"A":"NaN","B":0,"D":"NaN"}` whenever there were zero submissions in the 1-hour window, and no team notification was delivered because alerts were not routed to an email contact point. Inspecting Grafana's alert history before Load test 1 caught both faults. We changed the rule to instant queries with `clamp_min(..., 1)` and `or vector(0)` on the numerator, condition `$B >= 10 && $A < 0.95`, `for: 1m`, and `noDataState: OK`, then routed all alerts in folder `alert` to `leetkob-alerts` and verified delivery with `TestAlert` (22 Dec 16:37:04 UTC) before Load test 1 fired both SLO and Queue alerts for real at 17:11:30 UTC. For `Viewer` trace lookup, Grafana's default Tempo link pointed to `/explore`, which redirected `Viewer` users back to the home page; we added a `trace_id` text variable, a `Trace Waterfall` panel (`queryType: "traceId"`), and a `Trace ID` data link pointing back to `/d/tr978g2/submission-lookup`.
Rejected: Using the 21–22 December `NaN` false firing as alert evidence, keeping `noDataState: Alerting` on the SLO/queue rules, sending `Viewer` users to `/explore`, and recording the walkthrough video before tagging and deploying `pa5`.
By hand: Built and updated the dashboards, alert rules, and email contact point in Grafana Cloud; verified `TestAlert` email delivery; signed in with the read-only `Viewer` account from `ACCESS.md` to confirm both `Submission Logs` and the 6-span `Trace Waterfall` for submission `a02297f2-98af-40a3-9596-9ef0d3defafa` (`traceId` `12032bcfdf7d8a0c621a495e84101a72`); checked every exported JSON/YAML file for secrets; and ran `npm run lint`, `npm run format:check`, `npm run typecheck`, and `npm test`.

## 2027-01-01 — TA review screen: split queue, C++ colours and Publish checks (PA#6)

Tool: Claude Code, directed by the member responsible for the load test and post-mortem.
Asked for: A plan to make the UI simple and good-looking without much extra code, and then the plan's first part, the TA review screen (PR #26).
Kept: The queue as a list with one open item beside it (`ReviewQueuePanel.tsx`, `ReviewItemCard.tsx`), C++ colours and a code box that opens at the first evidence line (`CodeViewer.tsx`, with `prism-react-renderer` as the only new dependency), the row of Publish checks (`PublishGate.tsx`, `publishGate.ts`), and 7 tests of the two pure functions in `test/ta-review-ui.test.ts`. No API, database or permission change.
Changed: Trying the assistant's first versions in a browser with sample data showed three layout faults that lint, typecheck and the tests had not: the decision buttons were below the visible part of the page, a long code line widened the whole page at a window size matching 125% zoom, and the tabs did the same on a phone. The buttons now stick to the bottom of the window, and long lines and tabs scroll inside their own box. The plan also first said Prism uses `innerHTML`, which our test bans in `web/src`; reading the package showed that code only loads languages for Markdown and never runs for C++.
Rejected (by the assistant, in its plan): Tailwind or a component library, because nearly all the JSX would have to be rewritten, and Monaco or CodeMirror, because they are heavy and students mostly paste code. Disabling the Publish button while a check is open: the server draws the 10% sample of passes only when Publish is pressed, and it must stay the one that decides.
Checked by the assistant: `npm run lint` (which does not cover `web/`), `npm run format:check`, `npm run typecheck`, `npm test` (212 tests) and the build passed, and so did the six CI checks on PR #26. It ran the six steps of `docs/walkthrough/` on a local build of the PR with the real sandbox and `MODEL_OFF=1`; student 1's mark and step 6 were checked through the API only. It did not try the new screen with live Gemini verdicts or on `leetkob.site`, which still ran `pa5`.
By hand: Set the goal of a simple, good-looking UI with little code, and chose to split the work into four commits after reading the assistant's report. Read the code of the split queue (`ReviewQueuePanel.tsx`, `ReviewItemCard.tsx`, `reviewQueue.ts`) and of the code viewer (`CodeViewer.tsx`), but not yet the Publish checks. Went through all six steps of `docs/walkthrough/` on the new screen.
