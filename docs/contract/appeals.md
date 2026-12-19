# LeeTKOB — Appeals API Contract, version 1

CSC13114 · PA#5 Final build, running and observed

After a lab's marks are published, a student can appeal a deduction on their own submission, and a TA of that class accepts or rejects the appeal with a reason. `test/appeals.contract.test.ts` checks the implementation against this file. If the two disagree, the implementation is wrong.

## 1. Conventions

Requests and responses are JSON. Identifiers are UUID strings, accepted in either case and returned in lowercase. Timestamps are ISO 8601 in UTC. Clients ignore response fields they do not know. Every successful response carries `Cache-Control: no-store`.

One deduction, which is one constraint on one submission, has at most one appeal. Its status follows this table, and no other change is possible:

| From       | Action     | To         | Who               |
| ---------- | ---------- | ---------- | ----------------- |
| (none)     | `opened`   | `open`     | the student       |
| `open`     | `accepted` | `accepted` | a TA of the class |
| `open`     | `rejected` | `rejected` | a TA of the class |
| `rejected` | `reopened` | `open`     | a TA of the class |

An accepted appeal is final. Every change adds an event with who made it, when and why. Events are never edited or deleted.

## 2. Errors

Every `4xx` response described here is an RFC 9457 Problem Details object, with the same members and rules as [review-queue.md](review-queue.md), section 2. Clients branch on `type`, which is `https://leetkob.example/problems/` followed by the slug.

| Slug                        | Status | Title                            | When                                                                                                                         |
| --------------------------- | -----: | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `unauthenticated`           |    401 | Authentication required          | The bearer token is missing, malformed, unknown or expired                                                                   |
| `role-forbidden`            |    403 | Forbidden                        | The caller's role may not use this endpoint                                                                                  |
| `invalid-lab-id`            |    400 | Invalid lab ID                   | `labId` is not a UUID                                                                                                        |
| `invalid-request`           |    400 | Invalid request                  | `submissionId` or `appealId` is not a UUID, or a body field is missing or invalid                                            |
| `lab-not-found`             |    404 | Lab not found                    | The lab does not exist, or belongs to a class the TA is not assigned to                                                      |
| `submission-not-found`      |    404 | Submission not found             | The submission does not exist, **or belongs to another student**. The two cases look the same, so the answer reveals nothing |
| `appeal-not-found`          |    404 | Appeal not found                 | The appeal does not exist, or belongs to a class the TA is not assigned to                                                   |
| `lab-not-published`         |    409 | Lab marks are not published      | The student appeals before the TA has published the lab                                                                      |
| `appeal-window-closed`      |    409 | Appeal window is closed          | More than 7 days have passed since the lab was published                                                                     |
| `appeal-already-exists`     |    409 | Appeal already exists            | This deduction already has an appeal, whatever its status                                                                    |
| `appeal-not-open`           |    409 | Appeal is not open               | The TA decides an appeal that is already accepted or rejected                                                                |
| `appeal-not-rejected`       |    409 | Appeal is not rejected           | The TA reopens an appeal that is open or accepted                                                                            |
| `appeal-reopen-not-allowed` |    409 | Reopening appeals is not allowed | Reopening is switched off on this deployment (`APPEAL_REOPEN_ENABLED=0`)                                                     |
| `constraint-not-deducted`   |    422 | No deduction to appeal           | The lab is published, but this submission has no deduction for `constraintId`                                                |

## 3. Resources

**Appeal**

```json
{
  "appealId": "3b241101-e2bb-4255-8caf-4136c566a962",
  "constraintId": "C2",
  "status": "rejected",
  "message": "mergeSort calls itself on lines 8 and 9.",
  "createdAt": "2026-12-20T08:00:00.000Z",
  "decision": {
    "decidedBy": "TA Class A",
    "decidedAt": "2026-12-20T09:30:00.000Z",
    "reason": "Those calls are never reached."
  },
  "events": [
    {
      "action": "opened",
      "actor": "Student 2 (Class A)",
      "reason": "mergeSort calls itself on lines 8 and 9.",
      "createdAt": "2026-12-20T08:00:00.000Z"
    },
    {
      "action": "rejected",
      "actor": "TA Class A",
      "reason": "Those calls are never reached.",
      "createdAt": "2026-12-20T09:30:00.000Z"
    }
  ]
}
```

- `decision` is `null` while the status is `open`, including after a reopen. Earlier decisions stay in `events`.
- `events` is in the order the changes happened.

**LabAppeal** is what a TA sees: an `Appeal` plus `submissionId`, `studentUsername`, `constraintText`, `deduction`, `evidence`, `taNote`, `sourceCode`, and `finalScore` (the student's mark now).

**Effect on the student's submission.** In `GET /submissions/{submissionId}` and `GET /labs/{labId}/submissions`, each item of `deductions` has two fields for appeals:

- `appeal`: the `Appeal`, or `null`.
- `waived`: `true` if and only if the appeal is accepted. A waived deduction stays in the list with its original `deduction`, and no longer counts in `finalScore`.

## 4. Endpoints

The server makes the checks in the order listed and stops at the first that fails.

### 4.1 `POST /submissions/{submissionId}/appeals`

Opens an appeal. Body: `{ "constraintId": "C2", "message": "..." }`. `message` has 1 to 2000 characters after trimming.

1. Token, else `401 unauthenticated`.
2. Role `student`, else `403 role-forbidden`.
3. `submissionId` is a UUID, else `400 invalid-request`.
4. The submission exists and is the caller's own, else `404 submission-not-found`.
5. The body is valid, else `400 invalid-request`.
6. The lab is published, else `409 lab-not-published`. This comes before any check on the constraint, so an early appeal does not reveal an unpublished verdict.
7. At most 7 days have passed since the lab was published, else `409 appeal-window-closed`.
8. The submission has a deduction for `constraintId`, else `422 constraint-not-deducted`.
9. That deduction has no appeal, else `409 appeal-already-exists`.

Returns `201` with the `Appeal`.

### 4.2 `GET /labs/{labId}/appeals`

Returns `200` with `{ "appeals": [LabAppeal, ...] }`, oldest first, ties broken by `appealId`.

Checks: token, role `ta`, `labId` is a UUID (`invalid-lab-id`), the lab is in one of the TA's classes (`lab-not-found`).

### 4.3 `POST /appeals/{appealId}/decision`

Accepts or rejects an open appeal. Body: `{ "decision": "accept" | "reject", "reason": "..." }`. `reason` is required for both, with 1 to 2000 characters after trimming.

Checks: token, role `ta`, `appealId` is a UUID (`invalid-request`), the appeal is in one of the TA's classes (`appeal-not-found`), the body (`invalid-request`), the status is `open` (`appeal-not-open`).

Returns `200` with the `Appeal`. Accepting changes the student's published mark in the same transaction.

### 4.4 `POST /appeals/{appealId}/reopen`

Returns a rejected appeal to `open`. Body: `{ "reason": "..." }`, with the same rule as above.

Checks: token, role `ta`, `appealId`, the appeal, the body, reopening is enabled (`appeal-reopen-not-allowed`), the status is `rejected` (`appeal-not-rejected`).

Returns `200` with the `Appeal`.

### 4.5 Marks after Publish

An appeal is the only way to change a published deduction:

- `POST /labs/{labId}/review-queue/{reviewId}/decision` on an item that was already decided in a published lab returns `409 review-decision-final` (title: `Review decision is final`).
- A published lab takes no new submissions: `POST /labs/{labId}/submissions` returns `409 lab-already-published` (title: `Lab marks are already published`).
- An item that is still pending in a published lab, which only labs published by an earlier release can hold, can be decided as before. Until every queued item of that submission is decided, the student sees `deductions: null` and `finalScore: null`, and an appeal on it returns `422 constraint-not-deducted`.

### 4.6 Which submission counts, and when marks can be published

These rules come from the product owners' [FAQ](https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md), entries FAQ-02, FAQ-03 and FAQ-12.

- Only a student's latest submission to a lab **counts**, whatever its verdict. The review queue, the 10% sample of passes and the marks use counted submissions only.
- Every submission has `counted`: `true` or `false`. One that does not count always has `deductions: null` and `finalScore: null` for the student, also after Publish.
- `POST /labs/{labId}/publish` on a lab whose deadline has not passed returns `409 deadline-not-passed` (title: `Lab deadline has not passed`).
- The same request returns `409 publish-blocked` while a counted submission is still queued or judging, or a queued review item is undecided.
- A lab without a deadline can be published at any time.

## 5. Versioning and Change Policy

The policy in [review-queue.md](review-queue.md), section 5, applies here.
