# LeeTKOB — C++ Lab Constraint Review & Grading Harness

CSC13114 · Class Project (`PA#2` — Harness and Quality Gate)

LeeTKOB assists C++ programming lab teaching assistants (TAs) by checking `Accepted` student submissions against structural hard rules and semantic LLM constraints, routing every `violation`, every `unsure` verdict, and a random 10% sample of `pass` verdicts into the TA's human-gated review queue before marks are published.

---

## 1. Requirements & One-Command Quality Checks

- **Pinned Node.js version**: **Node.js 24 LTS** (`.nvmrc` pinned to `24`, `engines.node` set to `>=24.0.0 <25.0.0`).
- **Install dependencies from lockfile**:

```bash
npm ci
```

- **Run the four required quality gate checks** (identical locally and in `.github/workflows/ci.yml`):

```bash
npm run lint
npm run format:check
npm run typecheck
npm test
```

All four commands run once and exit with status code `0` on a clean checkout.

---

## 2. Assistant Permissions (Three-Tier Policy)

Our team enforces a strict three-tier permission boundary for AI coding assistants (referenced from [`AGENTS.md`](./AGENTS.md)):

| Tier          | Scope                             | What the assistant may / may not do                                                                                                                                                                                                                                                                                                                                       |
| ------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Allowed**   | Read & local task edits           | Read repository files; create or edit source files, contract docs, and tests within the assigned task scope; run `npm run lint`, `npm run format:check`, `npm run typecheck`, and `npm test` locally.                                                                                                                                                                     |
| **Ask first** | Dependencies, CI & external calls | Add, remove, or upgrade packages in `package.json`; modify `.github/workflows/ci.yml` or repository/branch protection settings; make any network call to external or paid APIs; run `git push` or tag releases.                                                                                                                                                           |
| **Never**     | Secrets, sandbox & test integrity | **Never** commit `.env` or real secrets/tokens to Git history or logs; **never** pass model API keys (`GEMINI_API_KEY`) into the C++ execution sandbox; **never** call a live LLM in unit or contract tests; **never** edit tests, eval data, or ground-truth labels just to make a check pass; **never** bypass required checks (`--no-verify` or force-push to `main`). |

---

## 3. Environment Variables, Secrets & Model Spending Cap

### Environment Variables (`.env.example`)

Copy `.env.example` to `.env` for local demo runs (`.env` is git-ignored):

```bash
cp .env.example .env
```

All variables in [`.env.example`](./.env.example) are committed without values. No live API key, password, or bearer token is stored anywhere in the working tree or Git history.

### Model Provider, Spending Cap & Cost per Lab

- **Model provider & model**: Google Gemini API, free tier. Default `gemini-2.5-flash`; the committed
  dev-set run used **`gemini-2.5-flash-lite`** (`GEMINI_MODEL`), because the free tier allows only
  **20 requests per day per model** and `gemini-2.5-flash` had used its quota.
- **Spending cap**: the key belongs to a project with **no billing account**, so spending cannot go
  above **$0**; the free-tier quota is the hard cap. On top of it, `LAB_COST_CAP_USD` (default `1`)
  stops model calls for a lab once its estimated cost reaches the cap (constraints become `unsure`
  with `cost_cap`). The key is only on the server and in the local `.env`; it is never in the
  browser, the sandbox or the repository.
- **Cost of one lab of 80 submissions** (one model call per submission covers all of its semantic
  constraints; ban-list constraints never reach the model), measured from the call log at the
  paid-tier list price:

  | Model                   | Avg tokens per call (in / out incl. thinking) | Price per 1M (in / out) | Per call                               | **80 submissions**         |
  | ----------------------- | --------------------------------------------- | ----------------------- | -------------------------------------- | -------------------------- |
  | `gemini-2.5-flash-lite` | 995 / 783 (21 calls, `eval/runs/pa3-dev-run`) | $0.10 / $0.40           | 995×0.10/10⁶ + 783×0.40/10⁶ = $0.00041 | **80 × $0.00041 ≈ $0.033** |
  | `gemini-2.5-flash`      | 974 / 986 (1 measured call)                   | $0.30 / $2.50           | 974×0.30/10⁶ + 986×2.50/10⁶ = $0.00276 | **80 × $0.00276 ≈ $0.22**  |

  On the free tier the real cost is **$0**, but 80 calls exceed the 20 requests/day limit: a full
  lab needs a billed project (about $0.03 with flash-lite) or the remaining submissions stay
  `unsure` for the TA.

- **PA#2 model cost**: **$0.00 USD**. In PA#2, both local checks and GitHub Actions CI run strictly against deterministic in-memory seed data with zero external model calls.

---

## 4. Endpoint Contract & Architecture

- **Authoritative Contract**: [`docs/contract/review-queue.md`](./docs/contract/review-queue.md) specifies `GET /labs/{labId}/review-queue` (and `/v1/labs/{labId}/review-queue`), including role & class-ownership isolation, query bounds, deterministic tie-breaking pagination (`queuedAt` ascending, then `reviewId` ascending), RFC 9457 Problem Details error catalog, and versioning policy.
- **Contract Tests**: [`test/review-queue.contract.test.ts`](./test/review-queue.contract.test.ts) verifies every status/problem `type`, class isolation (`404 lab-not-found` when a TA accesses another class's lab), verification order precedence, pagination boundaries, and controlled `500 internal-error` handling via `fastify.inject()`.

---

## 5. Constraint Checker (hard rules, then the model)

Every `Accepted` submission goes through `src/checker/pipeline.ts`:

1. **Hard rules first** (`src/checker/hard-rules.ts`). A constraint whose text starts with
   "Do not use" or "Do not call" is a ban list; its backticked names are checked on the
   **tree-sitter syntax tree** of the code: comments, string literals, `#include` and `#if 0` never
   count; `std::`, `using namespace`, `using std::x`, namespace aliases, used macros and the
   student's own declarations (an own `sort`, an own `vector`) are resolved. A decided constraint is
   never sent to the model.
2. **The model** judges the remaining (semantic) constraints in one call per submission. It receives
   only the statement, those constraints and the code with **every comment removed and string
   literals blanked** (`src/checker/strip.ts`, line numbers kept). It answers
   `pass | violation | unsure` with evidence lines and nothing that sets a deduction.
3. **Limits** (`src/checker/guarded-call.ts`): output off the schema, a timeout, a provider error, or
   evidence that does not match the code all become `unsure`; a lab over `LAB_COST_CAP_USD` makes no
   call. Verdicts go to the TA's review queue only; the TA chose the deductions.

### Checker command

One command takes a dataset folder (`problems/<id>/statement.md`, `constraints.json`,
`solutions/<id>/*.cpp`) and writes the prediction file. Nothing per problem is configured.

```bash
npm ci && npm run build:api
MODEL_OFF=1 node dist/cli/checker.js --data eval/dev-set --out predictions.jsonl
node eval/dev-set/eval.mjs --data eval/dev-set --predictions predictions.jsonl
```

Options: `--out <file>|-` (default `-`, stdout), `--call-log <file>`, `--concurrency <n>`,
`--timeout-ms <ms>`. With the model on, `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`) is read
from the environment or a local `.env`.

### Docker image

```bash
docker build -f Dockerfile.checker -t leetkob-checker .
docker run --rm --network none -e MODEL_OFF=1   -v "$PWD/eval/dev-set:/data:ro" leetkob-checker --data /data --out - > predictions.jsonl
```

The image defaults to `MODEL_OFF=1`, runs as the non-root `node` user and needs no network: the
C++ grammar is vendored WASM (`assets/grammars/`).

### Model-off switch

`MODEL_OFF=1` runs the hard rules only: every semantic constraint is written as `unsure`
(`model_off`) and no model client is built, so no network connection is opened. On the dev set it
decides all 55 ban-list pairs with **0 wrongful deductions**.

### Evals

| Run                                              | Folder                                                       | Wrongful | Recall | Unsure |
| ------------------------------------------------ | ------------------------------------------------------------ | -------- | ------ | ------ |
| Real model (`gemini-2.5-flash-lite`), 2026-11-28 | [`eval/runs/pa3-dev-run`](./eval/runs/pa3-dev-run/README.md) | 0        | 67.6%  | 18.6%  |
| Model off, dev set                               | (reproducible with the command above)                        | 0        | 40.5%  | 46.1%  |

In the real run, 18 of 39 model calls were refused by the free tier's daily quota and became
`unsure`; see the run's README. Our own cases are in
[`eval/custom-cases`](./eval/custom-cases/README.md) (same layout, one new problem, six labelled
solutions including a trap and an injection).
