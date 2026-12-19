# PA#5 — Final build, running and observed

LeeTKOB · CSC13114 · team 23120353, 23120394, 23120396

**Draft, 19 December 2026.** Sections 1 and 2 are finished and describe the live deployment.
Section 3 is built and tested but not deployed yet. Sections 4 to 8 are not done yet and say so.

| Section                   | Rubric criterion | Status                                              |
| ------------------------- | ---------------- | --------------------------------------------------- |
| 1. Public URL and version | 1                | Live on `e2b6a40`; the `pa5` tag does not exist yet |
| 2. Deploy and roll back   | 1                | Done and rehearsed on the production VM             |
| 3. FAQ entries we rely on | 2                | Built and tested; not deployed yet                  |
| 4. Observability tools    | 3                | Not done                                            |
| 5. SLO and alert          | 3                | Not done                                            |
| 6. Load test              | 4                | Not done                                            |
| 7. Post-mortem            | 5                | Not done                                            |
| 8. Walkthrough recording  | fallback         | Not done; recorded after the `pa5` tag              |

## 1. Public URL and version endpoint

- **Application:** <https://leetkob.site>
- **Version endpoint:** <https://leetkob.site/version>. It returns the full commit hash, the tag,
  the deployed ref and the deploy time. The footer of every page shows the short commit hash, and
  the tag when there is one.
- **Health check:** <https://leetkob.site/health>
- **Fallback name for the same server:** <https://leetkob.japaneast.cloudapp.azure.com>

On 19 December 2026 the version endpoint returned:

```json
{
  "commit": "e2b6a40d6c755973bb26867bbf0519bfecd8c744",
  "shortCommit": "e2b6a40",
  "tag": null,
  "ref": "e2b6a40d6c755973bb26867bbf0519bfecd8c744",
  "builtAt": "2026-12-14T18:27:53.726Z"
}
```

`tag` is `null` because this commit is not tagged. To check the final release, compare `commit`
with the output of `git rev-parse "pa5^{commit}"`.

Plain HTTP redirects to HTTPS. The Let's Encrypt certificate is valid until 14 March 2027, after
the marking window closes. The server is one Azure VM in Japan East (Ubuntu 24.04, 2 vCPU, 4 GiB):
Nginx terminates TLS, the API listens on loopback only, and a separate worker runs the C++ sandbox.

The accounts for every role go in `ACCESS.md`, which we hand in with the submission zip and never
commit. That file is not written yet.

## 2. Deploy and roll back

Both commands run on the VM over SSH. The full guide, including a new VM from scratch, is
[deploy/README.md](deploy/README.md).

### Deploy

```bash
sudo leetkob-deploy pa5
```

The argument is any tag, commit or remote branch such as `origin/main`.
[The script](deploy/deploy.sh) backs up the database, checks out that revision, and runs its
[release steps](deploy/release.sh): lint, format check, type check, tests, build, and the sandbox
attack tests. It starts the services only if all of those pass, then records the release for
`/version` and for rollback. The site is down while this runs.

### Go back to the previous release

```bash
sudo leetkob-rollback --list   # show the release history
sudo leetkob-rollback          # redeploy the release before the running one
```

[The rollback](deploy/rollback.sh) goes through the same backup and checks as a deploy. To return
to an older release, run `sudo leetkob-deploy <tag-or-commit>`.

We rehearsed this on production on 15 December 2026: we deployed `pa4`, and one
`leetkob-rollback` brought `e2b6a40` back in 1 min 19 s. The commands, times and log lines are in
[the drill record](docs/evidence/pa5-rollback-drill.md).

### Where each environment's configuration lives

| Environment | Configuration                                                                                                                                                                | Secrets                                                  |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Production  | `/etc/leetkob/api.env` and `/etc/leetkob/worker.env` on the VM, from [these](deploy/api.env.example) [templates](deploy/worker.env.example); [Nginx site](deploy/nginx.conf) | `GEMINI_API_KEY`, only in `worker.env` (root, mode 0600) |
| CI          | [.github/workflows/ci.yml](.github/workflows/ci.yml)                                                                                                                         | `GEMINI_API_KEY` as a GitHub Actions secret              |
| Local       | `.env`, from [.env.example](.env.example)                                                                                                                                    | `.env` is git-ignored                                    |

## 3. Product owners' FAQ entries we rely on

| Entry          | What our deployment does                                                                                                                                        | Where                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| FAQ-01         | A student cannot read another student's submission.                                                                                                             | [end-to-end test](test/e2e-flow.test.ts)                        |
| FAQ-02, FAQ-06 | Students see the statement, the constraints, the deductions and the review notice, but never the test data.                                                     | [lab.service.ts](src/services/lab.service.ts)                   |
| FAQ-03         | A submission after the lab's deadline is refused with `deadline-passed`.                                                                                        | [submission.service.ts](src/services/submission.service.ts)     |
| FAQ-05         | Source code over 64 KB is refused with `submission-too-large`.                                                                                                  | [submission.service.ts](src/services/submission.service.ts)     |
| FAQ-08, FAQ-11 | Before Publish, a student sees the judge result but no constraint verdict, evidence or deduction. After Publish, they see only the violations the TA confirmed. | [student-mapper.ts](src/utils/student-mapper.ts)                |
| FAQ-09         | A TA who confirms a violation must give at least one evidence line.                                                                                             | [review-queue.service.ts](src/services/review-queue.service.ts) |
| FAQ-12         | Publish is refused with `publish-blocked` while a queued verdict is unreviewed. Publishing twice does not change the first result.                              | [review-queue.service.ts](src/services/review-queue.service.ts) |

**Live updates.** The student and TA pages ask the server for changes every 1.5 seconds while a
submission is `queued` or `judging`, and every 5 seconds otherwise. Judge status, published marks,
new appeals and decisions appear without a reload. We chose polling over a push channel because it
needs no long-lived connections through Nginx, and a few seconds' delay is acceptable here.

### Appeals

The rules, errors and endpoints are in [the appeals contract](docs/contract/appeals.md), checked by
[its tests](test/appeals.contract.test.ts).

- After Publish, a student can appeal each deduction on their own submission once.
- A TA of the class accepts or rejects it, and must give a reason. The student sees the reason.
- An accepted appeal waives the deduction, so the published mark changes immediately. The deduction
  stays visible, with who changed it, when and why.
- A TA can reopen a rejected appeal and decide again. Every earlier step stays in the history.
- A published deduction cannot be changed any other way.

**Reopening: FAQ entry still to be cited.** We have not yet checked which entry covers it.
`APPEAL_REOPEN_ENABLED=0` in `/etc/leetkob/api.env` turns reopening off.

The two refusals in the walkthrough:

| Attempt                                        | Response                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------- |
| A student appeals before Publish               | `409`, type `lab-not-published`. The form on the student's page shows it. |
| A student appeals another student's submission | `404`, type `submission-not-found`, the same as for an unknown ID         |

The pages never show a student someone else's submission, so the second one needs a direct request.
`TOKEN` is the `token` that `POST /auth/login` returns for student 1, and `SUBMISSION_ID` is student
2's submission (hover over the short ID on either page to see the full one):

```bash
curl -i -X POST "https://leetkob.site/submissions/$SUBMISSION_ID/appeals" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"constraintId":"C1","message":"Not my submission."}'
```

## 4. Observability tools

Not done. The deployment has no searchable logs, dashboard or traces to link to yet.

## 5. Service level objective and alert

Not done. No objective is measured and no alert exists yet.

## 6. Load test

Not done. There is no `load/` folder or `load/RESULT.md` yet, so there is no command to run.

## 7. Incident post-mortem

Not done. It will be in `docs/postmortem/`.

## 8. Walkthrough recording

Not done. The rubric asks for a recording made after the `pa5` tag, so the link is added last.
