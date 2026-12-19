// Contract tests for docs/contract/appeals.md: the error each refused request must name, the order
// of the checks, and what an accepted or rejected appeal does to the student's published mark.

import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type StudentSubmissionDto } from '../src/app.js';
import { seedTestAccounts } from '../src/cli/seed-accounts.js';
import type { ConstraintCheckerFn, SandboxJudgeFn } from '../src/contracts.js';
import { SqliteStore } from '../src/db/sqlite-store.js';
import type { ProblemDetails } from '../src/errors.js';
import { processNextJob } from '../src/queue/worker-loop.js';
import type { LabAppealDto } from '../src/services/appeal.service.js';
import type { ReviewQueuePageDto } from '../src/types.js';
import type { AppealDto } from '../src/utils/appeal-mapper.js';

const PASSWORD = 'test-password-2026';
const EVIDENCE = { line: 1, text: 'int main() { return 0; }' };
const MESSAGE = 'My function calls itself on line 8.';

const acceptAll: SandboxJudgeFn = () =>
  Promise.resolve({ verdict: 'AC', testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 1 }] });

function checkerReturning(verdict: 'pass' | 'violation'): ConstraintCheckerFn {
  return () =>
    Promise.resolve({
      verdicts: [
        { constraintId: 'C1', verdict, evidence: [EVIDENCE], decidedBy: 'hard_rule' },
        { constraintId: 'C2', verdict, evidence: [EVIDENCE], decidedBy: 'model' }
      ],
      callLogs: [],
      totalCostUsd: 0
    });
}

describe('Appeals API', () => {
  let tempDir: string;
  let store: SqliteStore;
  let app: FastifyInstance;
  let labId: string;
  /** student1 complies; student2 breaks C1 (-2) and C2 (-4). */
  let compliantId: string;
  let violatingId: string;
  let student1Id: string;
  const tokens: Record<string, string> = {};

  function build(appealReopenEnabled?: boolean): FastifyInstance {
    return buildApp({
      store,
      verifyToken: (token) => store.getPrincipalByToken(token),
      passSample: { rate: 0, random: () => 0 },
      ...(appealReopenEnabled !== undefined ? { appealReopenEnabled } : {})
    });
  }

  function call(
    method: 'GET' | 'POST',
    url: string,
    who?: string,
    payload?: object
  ): Promise<LightMyRequestResponse> {
    return app.inject({
      method,
      url,
      ...(who !== undefined ? { headers: { authorization: `Bearer ${tokens[who] ?? ''}` } } : {}),
      ...(payload !== undefined ? { payload } : {})
    });
  }

  function expectProblem(res: LightMyRequestResponse, status: number, slug: string): void {
    expect(res.statusCode).toBe(status);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const body = res.json<ProblemDetails>();
    expect(body.type).toBe(`https://leetkob.example/problems/${slug}`);
    expect(body.status).toBe(status);
  }

  async function submit(who: string, verdict: 'pass' | 'violation'): Promise<string> {
    const res = await call('POST', `/labs/${labId}/submissions`, who, {
      sourceCode: `${EVIDENCE.text}\n`
    });
    await processNextJob({
      store,
      judgeCpp: acceptAll,
      checkConstraints: checkerReturning(verdict)
    });
    return res.json<{ submissionId: string }>().submissionId;
  }

  async function reviewAndPublish(): Promise<void> {
    const queue = await call('GET', `/labs/${labId}/review-queue?pageSize=100`, 'ta1');
    for (const item of queue.json<ReviewQueuePageDto>().items) {
      await call('POST', `/labs/${labId}/review-queue/${item.reviewId}/decision`, 'ta1', {
        verdict: 'violation',
        evidence: [EVIDENCE]
      });
    }
    expect((await call('POST', `/labs/${labId}/publish`, 'ta1')).statusCode).toBe(200);
  }

  function appeal(
    who: string | undefined,
    submissionId: string,
    payload: object = { constraintId: 'C2', message: MESSAGE }
  ): Promise<LightMyRequestResponse> {
    return call('POST', `/submissions/${submissionId}/appeals`, who, payload);
  }

  async function openedAppealId(): Promise<string> {
    await reviewAndPublish();
    const res = await appeal('student2', violatingId);
    expect(res.statusCode).toBe(201);
    return res.json<AppealDto>().appealId;
  }

  function decide(appealId: string, decision: string, reason = 'Because.', who = 'ta1') {
    return call('POST', `/appeals/${appealId}/decision`, who, { decision, reason });
  }

  function reopen(appealId: string, reason = 'Looking again.', who = 'ta1') {
    return call('POST', `/appeals/${appealId}/reopen`, who, { reason });
  }

  async function view(who: string, submissionId: string): Promise<StudentSubmissionDto> {
    const single = (
      await call('GET', `/submissions/${submissionId}`, who)
    ).json<StudentSubmissionDto>();
    // The list is what the student page polls; it must never disagree with the single view.
    const list = (await call('GET', `/labs/${labId}/submissions`, who)).json<{
      submissions: StudentSubmissionDto[];
    }>();
    expect(list.submissions).toEqual([single]);
    return single;
  }

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-appeals-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));
    const seeded = seedTestAccounts(store, PASSWORD);
    student1Id = seeded.student1Id;
    app = build();
    for (const name of ['admin', 'ta1', 'ta2', 'student1', 'student2']) {
      const res = await call('POST', '/auth/login', undefined, {
        username: name,
        password: PASSWORD
      });
      tokens[name] = res.json<{ token: string }>().token;
    }
    const created = await call('POST', '/labs', 'ta1', {
      classId: seeded.classAId,
      title: 'Appeals lab',
      statement: 'Print 0.',
      tests: [{ testIndex: 1, input: '\n', expectedOutput: '0\n' }],
      constraints: [
        { id: 'C1', text: 'Do not use std::sort.', deduction: 2 },
        { id: 'C2', text: 'Use recursion you wrote yourself.', deduction: 4 }
      ]
    });
    labId = created.json<{ labId: string }>().labId;
    compliantId = await submit('student1', 'pass');
    violatingId = await submit('student2', 'violation');
  });

  afterEach(async () => {
    await app.close();
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  describe('POST /submissions/{submissionId}/appeals', () => {
    it('refuses an appeal before Publish with 409, the same for a violation and for a pass', async () => {
      const onViolation = await appeal('student2', violatingId);
      expectProblem(onViolation, 409, 'lab-not-published');

      // Same answer for a constraint that passed and one that does not exist: no verdict leaks.
      const onPass = await appeal('student1', compliantId);
      expectProblem(onPass, 409, 'lab-not-published');
      const onUnknown = await appeal('student2', violatingId, {
        constraintId: 'C99',
        message: MESSAGE
      });
      expectProblem(onUnknown, 409, 'lab-not-published');
      expect(onPass.json<ProblemDetails>().detail).toBe(onViolation.json<ProblemDetails>().detail);
      expect(store.listAppealsByLab(labId)).toEqual([]);
    });

    it("refuses another student's submission exactly like an unknown one (404)", async () => {
      await reviewAndPublish();
      const unknownId = randomUUID();
      const others = await appeal('student1', violatingId);
      const unknown = await appeal('student1', unknownId);
      expectProblem(others, 404, 'submission-not-found');
      expectProblem(unknown, 404, 'submission-not-found');
      const strip = (res: LightMyRequestResponse, id: string) => res.body.replaceAll(id, '<id>');
      expect(strip(others, violatingId)).toBe(strip(unknown, unknownId));
      expect(store.listAppealsByLab(labId)).toEqual([]);
    });

    it('checks token, role, path, ownership, body and lab state in the contract order', async () => {
      expectProblem(await appeal(undefined, 'not-a-uuid', {}), 401, 'unauthenticated');
      expectProblem(await appeal('ta1', 'not-a-uuid', {}), 403, 'role-forbidden');
      expectProblem(await appeal('admin', violatingId), 403, 'role-forbidden');
      expectProblem(await appeal('student2', 'not-a-uuid', {}), 400, 'invalid-request');
      expectProblem(await appeal('student1', violatingId, {}), 404, 'submission-not-found');
      expectProblem(await appeal('student2', violatingId, {}), 400, 'invalid-request');
    });

    it.each([
      ['no constraintId', { message: MESSAGE }],
      ['no message', { constraintId: 'C2' }],
      ['a blank message', { constraintId: 'C2', message: '   ' }],
      ['a message over 2000 characters', { constraintId: 'C2', message: 'x'.repeat(2001) }]
    ])('refuses a body with %s (400)', async (_name, payload) => {
      await reviewAndPublish();
      expectProblem(await appeal('student2', violatingId, payload), 400, 'invalid-request');
    });

    it('refuses a constraint that was not deducted (422) and a second appeal (409)', async () => {
      const appealId = await openedAppealId();
      expectProblem(await appeal('student1', compliantId), 422, 'constraint-not-deducted');
      expectProblem(
        await appeal('student2', violatingId, { constraintId: 'C99', message: MESSAGE }),
        422,
        'constraint-not-deducted'
      );
      expectProblem(await appeal('student2', violatingId), 409, 'appeal-already-exists');
      // Still refused once decided: only a TA can bring a rejected appeal back.
      await decide(appealId, 'reject');
      expectProblem(await appeal('student2', violatingId), 409, 'appeal-already-exists');
    });

    it('accepts an appeal for 7 days after Publish, then refuses it (FAQ-13)', async () => {
      await reviewAndPublish();
      const publishedDaysAgo = (days: number) => {
        const db = new DatabaseSync(join(tempDir, 'leetkob.db'));
        db.prepare('UPDATE labs SET published_at = ? WHERE lab_id = ?').run(
          new Date(Date.now() - days * 86_400_000).toISOString(),
          labId
        );
        db.close();
      };
      publishedDaysAgo(7.01);
      expectProblem(await appeal('student2', violatingId), 409, 'appeal-window-closed');
      publishedDaysAgo(6.99);
      expect((await appeal('student2', violatingId)).statusCode).toBe(201);
    });

    it('opens an appeal, which alone does not change the mark', async () => {
      await reviewAndPublish();
      expect((await view('student2', violatingId)).finalScore).toBe(4);
      const res = await appeal('student2', violatingId.toUpperCase());
      expect(res.statusCode).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      const created = res.json<AppealDto>();
      expect(created).toMatchObject({
        constraintId: 'C2',
        status: 'open',
        message: MESSAGE,
        decision: null,
        events: [{ action: 'opened', actor: 'Student 2 (Class A)', reason: MESSAGE }]
      });
      const after = await view('student2', violatingId);
      expect(after.finalScore).toBe(4);
      const appeals = new Map(after.deductions?.map((d) => [d.constraintId, d.appeal]));
      expect(appeals).toEqual(
        new Map([
          ['C1', null],
          ['C2', created]
        ])
      );
      expect(after.deductions?.some((d) => d.waived)).toBe(false);
    });
  });

  describe('POST /appeals/{appealId}/decision and /reopen', () => {
    it('a rejected appeal keeps the mark and shows its reason to the student', async () => {
      const appealId = await openedAppealId();
      const res = await decide(appealId, 'reject', '  Those calls are never reached.  ');
      expect(res.statusCode).toBe(200);
      const after = await view('student2', violatingId);
      expect(after.finalScore).toBe(4);
      const c2 = after.deductions?.find((d) => d.constraintId === 'C2');
      expect(c2?.waived).toBe(false);
      expect(c2?.appeal?.status).toBe('rejected');
      expect(c2?.appeal?.decision).toMatchObject({
        decidedBy: 'TA Class A',
        reason: 'Those calls are never reached.'
      });
    });

    it('reject, reopen, accept: the published mark changes and all four steps are kept', async () => {
      const appealId = await openedAppealId();
      await decide(appealId, 'reject', 'No.');
      const reopened = await reopen(appealId);
      expect(reopened.statusCode).toBe(200);
      expect(reopened.json<AppealDto>()).toMatchObject({ status: 'open', decision: null });
      expect((await view('student2', violatingId)).finalScore).toBe(4);

      const accepted = await decide(appealId, 'accept', 'The recursion is there.');
      expect(accepted.statusCode).toBe(200);

      const after = await view('student2', violatingId);
      expect(after.finalScore).toBe(8); // only C1 (-2) still counts
      const c2 = after.deductions?.find((d) => d.constraintId === 'C2');
      expect(c2).toMatchObject({ deduction: 4, waived: true });
      expect(c2?.appeal?.decision?.reason).toBe('The recursion is there.');
      expect(c2?.appeal?.events.map((e) => [e.action, e.actor, e.reason])).toEqual([
        ['opened', 'Student 2 (Class A)', MESSAGE],
        ['rejected', 'TA Class A', 'No.'],
        ['reopened', 'TA Class A', 'Looking again.'],
        ['accepted', 'TA Class A', 'The recursion is there.']
      ]);
      for (const event of c2?.appeal?.events ?? []) {
        expect(new Date(event.createdAt).toISOString()).toBe(event.createdAt);
      }
      // The other student's mark is untouched.
      expect((await view('student1', compliantId)).finalScore).toBe(10);
    });

    it('allows only the status changes of the contract', async () => {
      const appealId = await openedAppealId();
      expectProblem(await reopen(appealId), 409, 'appeal-not-rejected');
      await decide(appealId, 'reject');
      expectProblem(await decide(appealId, 'accept'), 409, 'appeal-not-open');
      await reopen(appealId);
      await decide(appealId, 'accept');
      expectProblem(await decide(appealId, 'reject'), 409, 'appeal-not-open');
      expectProblem(await reopen(appealId), 409, 'appeal-not-rejected');
      // A refused change leaves no event behind.
      expect(store.getAppealById(appealId)?.events).toHaveLength(4);
    });

    it('refuses the student, a TA of another class and a decision without a reason', async () => {
      const appealId = await openedAppealId();
      const url = `/appeals/${appealId}/decision`;
      expectProblem(await call('POST', url, undefined, {}), 401, 'unauthenticated');
      for (const who of ['student2', 'admin']) {
        expectProblem(await decide(appealId, 'accept', 'Mine.', who), 403, 'role-forbidden');
        expectProblem(await reopen(appealId, 'Mine.', who), 403, 'role-forbidden');
      }
      expectProblem(await decide(appealId, 'accept', 'x', 'ta2'), 404, 'appeal-not-found');
      expectProblem(await reopen(appealId, 'x', 'ta2'), 404, 'appeal-not-found');
      expectProblem(await decide(randomUUID(), 'accept'), 404, 'appeal-not-found');
      expectProblem(await decide('not-a-uuid', 'accept'), 400, 'invalid-request');
      expectProblem(await decide(appealId, 'accept', '  '), 400, 'invalid-request');
      expectProblem(await decide(appealId, 'maybe'), 400, 'invalid-request');
      expectProblem(await reopen(appealId, ''), 400, 'invalid-request');
      expect(store.getAppealById(appealId)?.status).toBe('open');
    });

    it('refuses to reopen when the deployment switches reopening off', async () => {
      const appealId = await openedAppealId();
      await decide(appealId, 'reject');
      await app.close();
      app = build(false);
      expectProblem(await reopen(appealId), 409, 'appeal-reopen-not-allowed');
      expect(store.getAppealById(appealId)?.status).toBe('rejected');
    });
  });

  describe('marks after Publish', () => {
    async function pendingReviewIds(): Promise<string[]> {
      const queue = await call('GET', `/labs/${labId}/review-queue?pageSize=100`, 'ta1');
      return queue.json<ReviewQueuePageDto>().items.map((item) => item.reviewId);
    }

    function review(reviewId: string, verdict: 'pass' | 'violation') {
      return call('POST', `/labs/${labId}/review-queue/${reviewId}/decision`, 'ta1', {
        verdict,
        evidence: [EVIDENCE]
      });
    }

    it('a review decision can change before Publish but is final after it', async () => {
      const [first = ''] = await pendingReviewIds();
      expect((await review(first, 'pass')).statusCode).toBe(200);
      expect((await review(first, 'violation')).statusCode).toBe(200);
      await reviewAndPublish();
      expectProblem(await review(first, 'pass'), 409, 'review-decision-final');
      expect((await view('student2', violatingId)).finalScore).toBe(4);
    });

    it('a submission with undecided items in a published lab shows no mark until they are decided', async () => {
      await reviewAndPublish();
      // The API refuses this submission; labs published by an earlier release can still hold one.
      const lateId = store.createSubmissionAndEnqueueJob({
        labId,
        studentId: student1Id,
        sourceCode: `${EVIDENCE.text}\n`
      }).submissionId;
      await processNextJob({
        store,
        judgeCpp: acceptAll,
        checkConstraints: checkerReturning('violation')
      });
      const lateView = async () =>
        (await call('GET', `/submissions/${lateId}`, 'student1')).json<StudentSubmissionDto>();
      const [first = '', second = ''] = await pendingReviewIds();

      expect(await lateView()).toMatchObject({ deductions: null, finalScore: null });
      expectProblem(await appeal('student1', lateId), 422, 'constraint-not-deducted');
      expect((await review(first, 'violation')).statusCode).toBe(200);
      expect(await lateView()).toMatchObject({ deductions: null, finalScore: null });
      expect((await review(second, 'violation')).statusCode).toBe(200);
      expect((await lateView()).finalScore).toBe(4);
      expect((await appeal('student1', lateId)).statusCode).toBe(201);
    });
  });

  describe('GET /labs/{labId}/appeals', () => {
    it('gives the TA what is needed to decide, and the mark after the decision', async () => {
      const appealId = await openedAppealId();
      const list = async () =>
        (await call('GET', `/labs/${labId}/appeals`, 'ta1')).json<{ appeals: LabAppealDto[] }>()
          .appeals;
      expect(await list()).toEqual([
        expect.objectContaining({
          appealId,
          submissionId: violatingId,
          studentUsername: 'student2',
          constraintId: 'C2',
          constraintText: 'Use recursion you wrote yourself.',
          deduction: 4,
          evidence: [EVIDENCE],
          sourceCode: `${EVIDENCE.text}\n`,
          finalScore: 4
        })
      ]);
      await decide(appealId, 'accept');
      expect((await list())[0]?.finalScore).toBe(8);
    });

    it('refuses a student, a bad ID and a TA of another class', async () => {
      expectProblem(await call('GET', `/labs/${labId}/appeals`, 'student2'), 403, 'role-forbidden');
      expectProblem(await call('GET', '/labs/nope/appeals', 'ta1'), 400, 'invalid-lab-id');
      expectProblem(await call('GET', `/labs/${labId}/appeals`, 'ta2'), 404, 'lab-not-found');
    });
  });
});
