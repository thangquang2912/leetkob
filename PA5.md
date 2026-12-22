# PA#5 — Final build, running and observed

LeeTKOB · CSC13114 · team 23120353, 23120394, 23120396

**Draft, 20 December 2026.** Sections 1 to 3 describe the live deployment. Sections 4 to 8 are not
done yet and say so.

| Section                   | Rubric criterion | Status                                              |
| ------------------------- | ---------------- | --------------------------------------------------- |
| 1. Public URL and version | 1                | Live on `3a8fdc3`; the `pa5` tag does not exist yet |
| 2. Deploy and roll back   | 1                | Done and rehearsed on the production VM             |
| 3. FAQ entries we rely on | 2                | Deployed; all six steps run on the live site        |
| 4. Observability tools    | 3                | Not done                                            |
| 5. SLO and alert          | 3                | Not done                                            |
| 6. Load test              | 4                | Two runs on the live site, `load/RESULT.md`         |
| 7. Post-mortem            | 5                | A real incident on 22 December, fix checked on VM   |
| 8. Walkthrough recording  | fallback         | Script ready; recorded after the `pa5` tag          |

## 1. Public URL and version endpoint

- **Application:** <https://leetkob.site>
- **Version endpoint:** <https://leetkob.site/version>. It returns the full commit hash, the tag,
  the deployed ref and the deploy time. The footer of every page shows the short commit hash, and
  the tag when there is one.
- **Health check:** <https://leetkob.site/health>
- **Fallback name for the same server:** <https://leetkob.japaneast.cloudapp.azure.com>

On 20 December 2026 the version endpoint returned:

```json
{
  "commit": "3a8fdc3de8d352687d72c1102babe5dc0419b49c",
  "shortCommit": "3a8fdc3",
  "tag": null,
  "ref": "origin/main",
  "builtAt": "2026-12-19T17:36:20.490Z"
}
```

`tag` is `null` because this commit is not tagged. To check the final release, compare `commit`
with the output of `git rev-parse "pa5^{commit}"`.

Plain HTTP redirects to HTTPS. The Let's Encrypt certificate is valid until 14 March 2027, after
the marking window closes. The server is one Azure VM in Japan East (Ubuntu 24.04, 2 vCPU, 4 GiB):
Nginx terminates TLS, the API listens on loopback only, and a separate worker runs the C++ sandbox.

The accounts for every role, made only for marking, are in `ACCESS.md`. We hand it in with the
submission zip and never commit it. [deploy/README.md](deploy/README.md) says how they are created.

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

The entries are in the [product owners' FAQ](https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md).

| Entry          | What our deployment does                                                                                                                                                               | Where                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| FAQ-01         | A student cannot read another student's submission.                                                                                                                                    | [end-to-end test](test/e2e-flow.test.ts)                        |
| FAQ-02, FAQ-06 | Students see the statement, the constraints, the deductions and the review notice, but never the test data.                                                                            | [lab.service.ts](src/services/lab.service.ts)                   |
| FAQ-02         | Only a student's latest submission counts, whatever its verdict. The review queue, the 10% sample of passes and the marks ignore replaced submissions.                                 | [counting test](test/counted-submission.test.ts)                |
| FAQ-03         | A submission after the lab's deadline is refused with `deadline-passed`.                                                                                                               | [submission.service.ts](src/services/submission.service.ts)     |
| FAQ-03         | Publish also waits until every counted submission has been judged, because a submission received in time is valid however long the queue is.                                           | [counting test](test/counted-submission.test.ts)                |
| FAQ-05         | Source code over 64 KB is refused with `submission-too-large`.                                                                                                                         | [submission.service.ts](src/services/submission.service.ts)     |
| FAQ-08, FAQ-11 | Before Publish, a student sees the judge result but no constraint verdict, evidence or deduction. After Publish, they see only the violations the TA confirmed.                        | [student-mapper.ts](src/utils/student-mapper.ts)                |
| FAQ-09         | A TA who confirms a violation must give at least one evidence line.                                                                                                                    | [review-queue.service.ts](src/services/review-queue.service.ts) |
| FAQ-12         | Publish is refused with `deadline-not-passed` before the deadline, and with `publish-blocked` while a queued verdict is unreviewed. Publishing twice does not change the first result. | [review-queue.service.ts](src/services/review-queue.service.ts) |
| FAQ-13         | A student can appeal each deduction for 7 days after Publish, with a message. The TA must give a reason to accept or reject.                                                           | [appeal tests](test/appeals.contract.test.ts)                   |
| FAQ-14         | A student gets one appeal per deduction and cannot reopen it. A TA who finds their own mistake can.                                                                                    | [appeal tests](test/appeals.contract.test.ts)                   |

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

### Decisions where the FAQ leaves room, or where we differ

- **Reopening a rejected appeal.** FAQ-14 says a student cannot reopen one, and that a TA can still
  correct the mark later under FAQ-12. Our Reopen button is that correction: only a TA of the class
  has it, and it needs a reason. `APPEAL_REOPEN_ENABLED=0` in `/etc/leetkob/api.env` turns it off.
- **No manual mark change (differs from FAQ-12).** FAQ-12 lets a TA change a published mark through
  an appeal or by hand. We built only the appeal route, so every change after Publish has the
  student's objection and the TA's reason together. The cost: a TA cannot correct a deduction the
  student has not appealed, or add one that was missed.
- **Labs without a deadline.** The FAQ does not cover them. They can be published at any time, and
  publishing closes them, so a later submission never replaces a published mark.

**Checked on the live site.** On 20 December 2026 we ran all six walkthrough steps on
<https://leetkob.site> at commit `3a8fdc3`, with the marking accounts. Student 1 got 10/10. Student 2
got 7/10, with line 28 as evidence, then 10/10 once the appeal had been rejected, reopened and
accepted. Both refusals below came back as described.

**For the walkthrough:** leave the deadline empty when creating the lab, or set one a few minutes
ahead. Publish is refused until it passes, and a lab's deadline cannot be edited afterwards.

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

From any machine with Docker, with the two passwords from the Load test section of `ACCESS.md`:

```sh
docker build -t leetkob-load load
docker run --rm -e BASE_URL=https://leetkob.site \
  -e TA_PASSWORD='<load-ta password>' -e STUDENT_PASSWORD='<load-student password>' leetkob-load
```

It creates a new lab, sends 80 submissions from 80 accounts at once and reports the numbers the
rubric asks for. [load/README.md](load/README.md) explains every variable and step. Retries cannot
create duplicates because each submission carries an `Idempotency-Key`, and the cost comes from
`GET /labs/{labId}/stats`; both are in [docs/contract/lab-stats.md](docs/contract/lab-stats.md).
The accounts are made on the VM with `sudo bash /opt/leetkob/app/deploy/load-accounts.sh`.

**Results: [load/RESULT.md](load/RESULT.md).** We ran the test twice on 22 December (UTC).

- **Both runs.** 80 of 80 submissions were accepted and judged, with no duplicates.
- **Run 1.** The single judge worker saturated first: it waited on the model while the VM stayed
  78% idle. p95 from submit to result was 458 s, and both alerts fired.
- **The change.** Commit `f79a5f7` ([PR #23](https://github.com/thangquang2912/leetkob/pull/23))
  runs 6 jobs at once with at most 2 sandboxes.
- **Run 2.** p95 fell to 173 s and the queue drained in 234 s instead of 468 s. Gemini's rate limit
  and latency became the next limit: 10 failed model calls produced 10 `unsure` verdicts.
- **What it cost.** One 80-submission lab cost $0.036 to $0.041 on `gemini-3.1-flash-lite`.

## 7. Incident post-mortem

[A PA#4 build served leetkob.site for nearly 9 minutes](docs/postmortem/2026-12-22-wrong-release-deployed.md),
a real incident on 22 December 2026: `sudo leetkob-deploy main` deployed the VM's own `main` branch,
30 commits behind GitHub. The fix, commit `185f92b` in
[PR #23](https://github.com/thangquang2912/leetkob/pull/23), makes the deploy script refuse a
VM-local branch and an older release; it was checked on the VM on 23 December. A new alert on missing metrics (follow-up 3) catches a build without telemetry within about 8 minutes; it fired in a drill the same night. Evidence is in
[docs/evidence/2026-12-22-wrong-release.md](docs/evidence/2026-12-22-wrong-release.md).

## 8. Walkthrough recording

Not recorded yet. The rubric asks for a recording made after the `pa5` tag, so the link is added
last. [The script](docs/walkthrough/README.md) (in Vietnamese) has every step, what to type and what
to expect, with two sample programs.
