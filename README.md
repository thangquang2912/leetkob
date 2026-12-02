# LeeTKOB — C++ Lab Constraint Review & Grading Harness

CSC13114 · Class Project (`PA#3` — Deployed C++ judge and constraint review)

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

All variables in [`.env.example`](./.env.example) are committed without values. No live API key, cloud credential, or bearer token is stored in the repository. The deliberately public, disposable demo-account password appears in [`PA3.md`](./PA3.md) so the marker can sign in.

### Model Provider, Spending Cap & Cost per Lab

- **Deployed model**: Google Gemini Developer API — `gemini-3.1-flash-lite`, configured only on the worker through `/etc/leetkob/worker.env`. `MODEL_OFF=1` disables all model calls.
- **Model host (for held-out marking proxy)**: `generativelanguage.googleapis.com` (HTTPS over port `443`, default base URL `https://generativelanguage.googleapis.com`, configurable via `GEMINI_BASE_URL`).
- **Per-lab guardrail**: `LAB_COST_CAP_USD=1` in the worker environment. The checker records estimated token cost per call and returns `unsure` when a limit prevents a decision. See [`PA3.md`](./PA3.md) for the real dev-set run and deployment evidence.
- **Estimated cost per lab (80 Accepted submissions)**: at 1,200 input and 250 output tokens per call, `80 × (1,200 × $0.25 + 250 × $1.50) / 1,000,000 = $0.054` at the [published paid text rates](https://ai.google.dev/gemini-api/docs/pricing) as of November 2026. Thinking tokens count as output, so real usage may be higher; hard rules avoid some calls. The free tier, when available, bills $0 for those calls. Azure VM charges are separate.
- **PA#2 model cost**: **$0.00 USD**. In PA#2, both local checks and GitHub Actions CI run strictly against deterministic in-memory seed data with zero external model calls.

---

## 4. Endpoint Contract & Architecture

- **Authoritative Contract**: [`docs/contract/review-queue.md`](./docs/contract/review-queue.md) specifies `GET /labs/{labId}/review-queue` (and `/v1/labs/{labId}/review-queue`), including role & class-ownership isolation, query bounds, deterministic tie-breaking pagination (`queuedAt` ascending, then `reviewId` ascending), RFC 9457 Problem Details error catalog, and versioning policy.
- **Contract Tests**: [`test/review-queue.contract.test.ts`](./test/review-queue.contract.test.ts) verifies every status/problem `type`, class isolation (`404 lab-not-found` when a TA accesses another class's lab), verification order precedence, pagination boundaries, and controlled `500 internal-error` handling via `fastify.inject()`.

---

## 5. PA#3 checker and deployment

Build the checker image once, then run the **same command** on any dataset in the published layout.
This example uses the dev set with the model off; it needs no API key or network access:

```bash
docker build -f Dockerfile.checker -t leetkob-checker:pa3 .
docker run --rm --network none --memory 512m --memory-swap 512m --pids-limit 64 \
  -e MODEL_OFF=1 -v "$PWD/eval/dev-set:/data:ro" \
  leetkob-checker:pa3 --data /data --out - > predictions.jsonl
node eval/dev-set/eval.mjs --data eval/dev-set --predictions predictions.jsonl
```

`eval.mjs` exits `1` if the measured thresholds fail, and `2` if the prediction file is invalid.
The checker command produces a valid prediction file even with the model off; semantic constraints
then become `unsure`. The same image accepts another dataset mounted at `/data`, with no manual
per-problem configuration. For a real-model CLI run, set `MODEL_OFF=0` and supply the key only to
the trusted checker process, never to the untrusted C++ sandbox. The committed real-model run and
its unedited evaluator output are in [`eval/runs/pa3-dev-run`](./eval/runs/pa3-dev-run/README.md).

For the PA#4 held-out run, supply `marking.env` as a separate Classroom attachment beside the
repository ZIP, never inside the ZIP or Git. The checker image defaults to `MODEL_OFF=1`, so the
file needs both `GEMINI_API_KEY=<a valid grading key>` and `MODEL_OFF=0` on separate lines. Use this
environment file only with the trusted checker container, never the student C++ sandbox.

The Ubuntu VM deployment, service files, test accounts, health checks, and release instructions
are documented in [`deploy/README.md`](./deploy/README.md). The public PA#3 handoff is
[`PA3.md`](./PA3.md). Docker sandbox tests run separately with `npm run test:sandbox`; the
GitHub Actions `sandbox-tests` job builds the image and runs those attacks on each PR, `main`,
and the `pa3` / `pa4` tags.

In addition, the GitHub Actions `eval` job runs the built checker with the live model secret
(`GEMINI_API_KEY`) against both `eval/dev-set` and `eval/custom-cases` and enforces `eval.mjs`
exit code `0` as a required gate on `main` (fork PRs without repository secrets fail the `eval`
gate safely after an offline `MODEL_OFF=1` check until reviewed on an internal branch).
[`.github/CODEOWNERS`](./.github/CODEOWNERS) requires owner review for changes under `.github/`,
`test/`, and `eval/`.
