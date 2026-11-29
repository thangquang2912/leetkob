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
