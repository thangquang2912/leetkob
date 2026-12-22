# LeeTKOB — Lab Stats and Idempotent Submit, version 1

CSC13114 · PA#5 Final build, running and observed

The load test in `load/` needs two things from the API: a way to retry a submission without making a second one, and the numbers of one lab afterwards. `test/load-test-support.test.ts` checks the implementation against this file. If the two disagree, the implementation is wrong.

## 1. Conventions

The same as [appeals.md](appeals.md), section 1: JSON, UUIDs in either case and returned in lowercase, ISO 8601 times in UTC, unknown response fields ignored, and `Cache-Control: no-store` on every successful response of `GET /labs/{labId}/stats`.

## 2. Errors

Every `4xx` response is an RFC 9457 Problem Details object, as in [review-queue.md](review-queue.md), section 2.

| Slug              | Status | Title                   | When                                                                                                    |
| ----------------- | -----: | ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `unauthenticated` |    401 | Authentication required | The bearer token is missing, malformed, unknown or expired                                              |
| `role-forbidden`  |    403 | Forbidden               | Stats: the caller is not a TA. Submit: the caller is not a student                                      |
| `invalid-lab-id`  |    400 | Invalid lab ID          | `labId` is not a UUID                                                                                   |
| `invalid-request` |    400 | Invalid request         | Submit: `Idempotency-Key` is sent but is not 1 to 128 visible ASCII characters, or is sent twice        |
| `lab-not-found`   |    404 | Lab not found           | The lab does not exist, or belongs to a class the caller is not in. Checked before the key is looked at |

## 3. `GET /labs/{labId}/stats`

For a TA of the lab's class. Admins and students get `403 role-forbidden`.

```json
{
  "labId": "0f8fad5b-d9cb-469f-a165-70867728950e",
  "generatedAt": "2026-12-23T03:15:00.000Z",
  "submissions": { "total": 80, "queued": 0, "judging": 0, "judged": 79, "error": 1 },
  "students": { "withSubmissions": 80, "withMoreThanOne": 0 },
  "verdicts": { "pass": 98, "violation": 61, "unsure": 1 },
  "model": { "calls": 61, "failedCalls": 0, "submissions": 60, "costUsd": 0.0431 }
}
```

- `submissions` counts every submission of the lab by status; `total` is their sum.
- `students.withMoreThanOne` is the number of students with two or more submissions. A load test where every student submits once expects `0`.
- `verdicts` counts the constraint verdicts saved for the lab's submissions, whoever decided them.
- `model` comes from the stored model call log: `calls` is every call, `failedCalls` those that ended in an error, `submissions` how many submissions reached the model, and `costUsd` the estimated cost of all calls. It is the number the lab's cost cap is checked against.

## 4. `Idempotency-Key` on `POST /labs/{labId}/submissions`

The header is optional. Without it, every request makes a new submission, as before.

With it, the first request for a key makes the submission and answers `202` as usual. Every later request from the **same student, to the same lab, with the same key** makes nothing and answers `202` with the body of the first answer, plus the header `Idempotent-Replayed: true`. This holds after the submission is judged, after the deadline and after Publish, because the retry is the same submission. The body of a retry is not compared with the first one.

The check and the insert run in one database transaction, so two requests with one key never make two submissions. The same key from another student, or for another lab, is a different key.
