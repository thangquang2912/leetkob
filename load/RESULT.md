# Load test results

Two runs of [`run.mjs`](run.mjs) against the public deployment, from a laptop outside the VM, with the container from [`Dockerfile`](Dockerfile). The sandbox and the model were on for both: every submission was compiled, run in a fresh Docker container and, unless the `std::sort` hard rule decided it, sent to Gemini.

Times are UTC as the script and the server print them; add 7 hours for Vietnam time.

|                                      | Run 1 (before)                                      | Run 2 (after)                                       |
| ------------------------------------ | --------------------------------------------------- | --------------------------------------------------- |
| Date and time                        | 22 Dec 2026, 17:09:12 UTC                           | 22 Dec 2026, 18:01:07 UTC                           |
| URL                                  | https://leetkob.site                                | https://leetkob.site                                |
| Commit (from `/version`)             | `1dca075`                                           | `3bf7788`                                           |
| Worker                               | 1 job at a time                                     | `WORKER_CONCURRENCY=6`, `SANDBOX_CONCURRENCY=2`     |
| Run id / lab                         | `5577acec` / `29b27efa-1b2d-4e36-9fc2-ff5e0659ed01` | `b744a3ce` / `b382e24c-51a4-4a7f-8049-a667e9c8f75e` |
| Sent                                 | 80 from 80 accounts in 0.02 s                       | 80 from 80 accounts in 0.02 s                       |
| Accepted (202)                       | 80                                                  | 80                                                  |
| Failed / retried, by status          | none / none                                         | none / none                                         |
| Final result                         | 80 (judged 80, error 0)                             | 80 (judged 80, error 0)                             |
| Duplicates                           | 0                                                   | 0                                                   |
| Submit → result p50                  | 252.16 s                                            | **111.83 s**                                        |
| Submit → result p95                  | 458.18 s                                            | **173.28 s**                                        |
| Submit → result max                  | 466.21 s                                            | 231.93 s                                            |
| Queue drained after                  | 468.01 s                                            | **234.22 s**                                        |
| Reached the model                    | 60 submissions, 60 calls                            | 60 submissions, 60 calls                            |
| Failed model calls                   | 2 (both 60 s timeouts)                              | 10 (6 timeouts, 4 HTTP 429)                         |
| Model cost (from `/labs/{id}/stats`) | $0.0410                                             | $0.0356                                             |
| Verdicts                             | pass 59, violation 59, unsure 2                     | pass 57, violation 53, unsure 10                    |

20 of the 80 submissions use `std::sort`; the hard rule decides those and they never reach the model, which is why 60 reach it.

## Run 1: what saturated first

Command:

```sh
docker build -t leetkob-load load
docker run --rm --env-file load.env leetkob-load
```

`load.env` holds `BASE_URL`, `TA_PASSWORD` and `STUDENT_PASSWORD`; it is not in the repository.

The full report:

```text
URL / version      https://leetkob.site  1dca075
Sent               80 submissions from 80 accounts in 0.02 s
Accepted (202)     80
Failed, by status  {}
Retried, by status {}
Final result       80   (judged 80, error 0, not final 0)
Duplicates         0 students with more than one submission (80 in the lab)
Submit -> result   p50 252.16 s, p95 458.18 s, max 466.21 s
Queue drained      468.01 s after the first submission
Model              60 submissions reached the model, 60 calls (2 failed), $0.0410
Verdicts           {"pass":59,"violation":59,"unsure":2}
```

![Queue depth and oldest job age rising during run 1](img/run1-dashboard-queue-rising.png)

**The single judge worker saturated first, and it spent most of its time waiting for the model.** The evidence:

- **The worker was always busy.** The queue stayed above zero for the whole 468 s. The worker log shows one job at a time from the first claim (17:09:12.831) to the last save (17:17:00.486).
- **The VM was not.** `top` at 17:13:32, in the middle of the run, shows the 2 vCPUs 78% idle and 2789 MiB of memory available, with no swap in use ([screenshot](img/run1-top-1713utc.png)).
- **The time went to the model.** Added up from the worker log, 80 sandbox runs took 95.3 s (p50 1.17 s, p95 1.31 s). The 58 successful model calls took 250.7 s (p50 1.9 s, p95 16.7 s, max 58.7 s). The 2 failed calls waited the full 60 s each. While one call waited, all 79 jobs behind it waited too: the progress counter stopped at 31/80, 35/80 and 67/80, at the same times as the slowest calls.
- **No rate limit.** There was no HTTP 429 from Gemini.
- **Both alerts fired.**
  - "Queue: Oldest job waiting > 60s" reached 130 s.
  - "SLO: Judge latency > 60s" reached 61.6% within 60 s across 29 submissions, against a 95% target.
  - The emails arrived at 17:12 UTC ([rules firing](img/run1-alert-rules-firing.png), [SLO email](img/run1-email-slo-firing.png)).

**The `unsure` results.** The 2 `unsure` verdicts come from the 2 model timeouts (`MODEL_TIMEOUT_MS=60000`): after a timeout, the pipeline marks that constraint `unsure` and sends it to a TA. The cost cap did not play a part: the whole lab cost $0.041 against a $1 cap.

## The change made because of run 1

Commit [`f79a5f7`](https://github.com/thangquang2912/leetkob/commit/f79a5f7) "Run several worker jobs at once, with a separate sandbox limit", merged in [PR #23](https://github.com/thangquang2912/leetkob/pull/23).

- **Several jobs at once.** The worker process runs `WORKER_CONCURRENCY` claim loops at the same time. Each job is still claimed in its own SQLite transaction, so two loops never take the same job.
- **A separate sandbox limit.** C++ runs are capped by `SANDBOX_CONCURRENCY`, so a model call that waits no longer holds up the sandbox. On this 2 vCPU VM we use 6 loops and 2 sandboxes: each sandbox container gets one CPU.
- **Tests.** Five tests in `test/worker-concurrency.test.ts`:
  - 12 jobs over 4 loops are each judged exactly once;
  - slow jobs overlap;
  - a crashed job is requeued once;
  - the sandbox limit is never exceeded;
  - a failed run frees its slot.

## Run 2: after the change

![Queue depth peaking at 56 and draining, during run 2](img/run2-dashboard-queue-draining.png)

The full report is in [this screenshot](img/run2-output.png):

```text
URL / version      https://leetkob.site  3bf7788
Sent               80 submissions from 80 accounts in 0.02 s
Accepted (202)     80
Failed, by status  {}
Retried, by status {}
Final result       80   (judged 80, error 0, not final 0)
Duplicates         0 students with more than one submission (80 in the lab)
Submit -> result   p50 111.83 s, p95 173.28 s, max 231.93 s
Queue drained      234.22 s after the first submission
Model              60 submissions reached the model, 60 calls (10 failed), $0.0356
Verdicts           {"pass":57,"violation":53,"unsure":10}
```

**The change halved every number.** p50 fell from 252 s to 112 s, p95 from 458 s to 173 s, and the queue drained in 234 s instead of 468 s. The worker log shows six worker ids, `worker-548006-1` to `-6`, claiming jobs from the first second.

**The next limit is the model provider, not the VM.**

- **Gemini rate-limited us.**
  - With up to 6 calls in flight, 4 calls ended with HTTP 429. That was after our client had already retried each one 3 times with back-off: those 4 calls failed after 32–54 s.
  - Another 6 calls timed out at 60 s.
  - 9 of the 50 successful calls took more than 20 s. The p95 of successful calls rose from 16.7 s in run 1 to 57.7 s. The "Model Calls" and "Model Call Latency" panels show both effects ([screenshot](img/run2-dashboard-model.png)).
- **The sandbox kept up.** `docker events` shows one or two containers starting each second, never more than the limit of 2 ([screenshot](img/run2-docker-events.png)). The last sandbox run ended at 18:04:02. The last result was saved at 18:05:01, after a 60 s model timeout.
- **CPU was briefly busy, memory never was.**
  - At 18:03:09, while sandboxes started back to back, both CPUs were 6–12% idle with 30–35% I/O wait ([screenshot](img/run2-top-1803utc.png)).
  - 48 seconds later the VM was idle again.
  - Available memory stayed at about 2.7 GiB.

**The SLO is still missed.** p95 is 173 s, against a target of 95% within 60 s.

**The alerts.** From Grafana's alert history ([screenshot](img/alert-history-runs-1-2.png)), in UTC:

| Rule                            | Run 1                                                | Run 2                                                                                                      |
| ------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Queue: Oldest job waiting > 60s | pending 17:10:30, firing 17:11:30, resolved 17:17:30 | pending 18:02:30, firing 18:03:30, resolved 18:04:30 ([resolved email](img/run2-email-queue-resolved.png)) |
| SLO: Judge latency > 60s        | pending 17:10:30, firing 17:11:30                    | still firing: its 1-hour window holds both runs                                                            |

In run 1 the queue alert fired for 6 minutes. In run 2 it fired for 1 minute.

**The `unsure` results.** All 10 `unsure` verdicts come from the 10 failed model calls (6 timeouts and 4 rate limits). They wait for a TA in the review queue, as the human gate requires. The cost cap again played no part: $0.036 against $1.

## What we did not change

We did not make a third change before the deadline. The next step would be to limit the number of model calls in flight on its own, below the provider's per-minute quota, the same way the sandbox is limited, or to move to a paid quota. Fewer loops would not help: with 1 loop, run 1 already took 468 s.
