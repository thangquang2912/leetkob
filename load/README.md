# Load test

`run.mjs` logs in 80 student accounts, then sends 80 submissions to a new lab at the same moment, waits up to 14 minutes for every result, and prints a report. It needs Node 24 and nothing else. The sandbox and the model stay on: these are real submissions.

## Run it

The accounts and their passwords are in the Load test section of `ACCESS.md`.

```sh
docker build -t leetkob-load load
docker run --rm \
  -e BASE_URL=https://leetkob.site \
  -e TA_PASSWORD='<load-ta password>' \
  -e STUDENT_PASSWORD='<load-student password>' \
  leetkob-load
```

| Variable           | Default         | Meaning                                                                    |
| ------------------ | --------------- | -------------------------------------------------------------------------- |
| `BASE_URL`         | (required)      | The site to test                                                           |
| `TA_USER`          | `load-ta`       | The TA that creates the lab and reads the results                          |
| `TA_PASSWORD`      | (required)      |                                                                            |
| `STUDENT_PREFIX`   | `load-student-` | Students are `<prefix>01` to `<prefix>80`                                  |
| `STUDENT_PASSWORD` | (required)      | All load students share one password                                       |
| `STUDENTS`         | `80`            |                                                                            |
| `LAB_ID`           | (none)          | Reuse a lab instead of creating one. Earlier runs then count as duplicates |
| `TIMEOUT_MIN`      | `14`            | Hard stop while waiting for results                                        |

## What it does

1. `load-ta` creates a new lab with three tests, a hard-rule constraint (no `std::sort`) and a model constraint (recursive merge sort), so each run starts empty.
2. All students log in first, so the burst is only submissions.
3. All 80 `POST /labs/{labId}/submissions` start together. Each carries an `Idempotency-Key` of `<run>-<username>`; a 429, a 5xx or a network error is retried with the same key, so a retry never makes a second submission ([contract](../docs/contract/lab-stats.md)). The solutions rotate between four programs: merge sort, `std::sort`, insertion sort and a wrong answer.
4. It reads the TA's submission list every 2 seconds until every accepted submission is `judged` or `error`.
5. It prints the report, then the same numbers as one `JSON {...}` line: when the first and last request were sent, accepted, failed by status, retried by status, final results, duplicates, p50 and p95 from submit to result (server times), when the queue drained, and the model calls and cost from `GET /labs/{labId}/stats`.

The exit code is `0` when all 80 were accepted and reached a final result with no duplicates, `1` otherwise, and `2` when the run could not start.

The results of our runs go in `RESULT.md`, next to this file.
