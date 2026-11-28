# AI-LOG.md — LeeTKOB

This file tracks assistant usage across project milestones (`PA#2`–`PA#5`), including what was kept, what was changed, what was rejected, and what was written or verified by hand.

## Model Provider, Data Privacy & Cost Declaration

- **Product LLM feature (from PA#3 onwards)**: Google Gemini (`gemini-2.5-flash`), capped at **$5.00 USD / month** on a dedicated project.
- **Data leaving our system**: Only the lab problem statement, the TA's declared constraints, and the student's `Accepted` C++ source code with comments, student names, and student IDs stripped before calling the model. Students are informed at submission time.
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

## 2026-11-28 — Hard rules: syntax-aware ban-list checker (PA#3, TV3)

Tool: Claude Code (Claude Opus 5.5)
Asked for: Tests first for the ban-list hard rules (traps included), then a checker that decides every "Do not use / Do not call" constraint from the code's syntax, for any problem.
Kept: tree-sitter-cpp parse; ban names taken only from backticks; resolution through `std::`, `using namespace`, `using std::x`, namespace aliases, used macros, and the student's own declarations; a generic test over every ban-list pair of the dev set (no problem or solution named).
Changed: The first version refused to decide any file with a tree-sitter parse error. A dev-set solution that uses a loop macro as a statement produced a small local ERROR node and was left undecided, which the dev-set test caught. Leaves inside ERROR nodes are still scanned, so we now refuse only when more than 20% of the file fails to parse. Also: a bare `using std::sort;` line was counted as a call; it now only maps the name, and the call that follows is the evidence. An own `gcd` inside a namespace no longer hides `std::gcd` called outside that namespace (scope-aware declarations).
Rejected: Installing the `tree-sitter-cpp` npm package: it runs a native `node-gyp-build` step and pulls the native `tree-sitter` peer, which breaks `npm ci` in the offline checker image. We vendor its `.wasm` (hash in `assets/grammars/README.md`) and load it with `web-tree-sitter`. Rejected any regex/text search, because comments and strings would count as code.
By hand: Read every trap and disguised dev-set solution to list the patterns (macro, alias, member `.rbegin()`, typedef, `goto`), then checked that no rule names a dev-set id. Found that Windows `core.autocrlf=true` changed the working-copy SHA-256 of `eval.mjs`/`labels.jsonl`; added `.gitattributes` (`eval/dev-set/** -text`, LF elsewhere).

## 2026-11-28 — Limits: schema, timeout, evidence check, code stripper (PA#3, TV3)

Tool: Claude Code (Claude Opus 5.5)
Asked for: Fake-model tests for "off-schema → unsure" and "timeout → unsure", a stripper that removes comments and identity but keeps line numbers.
Kept: Strict schema (exact keys; any extra field such as `deduction` or `score` fails), `AbortController` timeout, violation evidence checked against the stripped line and reported with the original line, cost-cap check before the call, `fetch` stubbed to throw in every limit test.
Changed: Removing an inline `/* ... */` comment left a double space and the stripper test failed; we fixed the stripper (drop the blank after an inline comment) instead of relaxing the expected line. A provider error is mapped to `unsure` with reason `schema_invalid` rather than adding a new value to the shared `UnsureReason` contract, so TV2's store did not have to change.
Rejected: Keeping string literal contents in the prompt: names, student IDs and injected instructions can sit in strings as well as comments, so their contents are blanked.
By hand: Checked that Vietnamese diacritics in comments do not shift tree-sitter offsets (the stripper test includes them).

## 2026-11-28 — Model call, checker CLI, Docker image, dev-set run (PA#3, TV3)

Tool: Claude Code (Claude Opus 5.5)
Asked for: Gemini client with request id, tokens and cost per call; the pipeline (hard rules first, then one guarded call per submission); the checker command, `Dockerfile.checker`, `MODEL_OFF=1`; one real run on the dev set; at least five own cases.
Kept: Structured output (`responseMimeType` + schema, temperature 0), key in the `x-goog-api-key` header only, call log with `providerRequestId`, `constraintsSent` and `hardRuleDecided`, CLI that reads only `statement.md` and `constraints.json`, image defaulting to `MODEL_OFF=1` and running as `node`.
Changed: (1) The first full run lost 16 calls: the free tier allows 20 requests per day per model, and the client retried every 429 with a fixed 2/4/8 s backoff. The client now reads `quotaId`/`retryDelay`, fails fast on a per-day quota and waits the given delay on a per-minute one; the committed run uses `gemini-2.5-flash-lite` and still had 18 calls refused, which the run README reports. (2) `docker build` failed after `main` changed `npm run build` to also build the Vite web app; the image now runs `npm run build:api`. (3) The hand-written example output in the custom `fast-power` statement was wrong (`49` for 10^15 mod 1e9+7); the BigInt generator for the tests gave `993000007`.
Rejected: Putting several submissions into one model call to fit the free quota: the worker judges one submission at a time, and one submission's code must never be judged in the context of another's. The system prompt stays generic, and a test checks it names no `problem/sNN` id. Rejected passing the API key through `.env.example`: a key was pasted there by mistake and moved to the git-ignored `.env` before any commit.
By hand: Verified all six custom solutions are Accepted with `g++ -std=c++17 -O2` in `gcc:13` with `--network none`; ran the checker image with `--network none --memory 512m --pids-limit 64 -e MODEL_OFF=1` on the dev set (valid file, 0 wrongful deductions); checked the call log (every answered call has a request id, no prompt contains a comment or a dev-set id, no hard-rule-decided constraint was sent). Process note: the three parts were first committed together by mistake and were split into hard-rules / limits / model-call commits before the model-call part was finished.
