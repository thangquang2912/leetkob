import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ConstraintCheckerFn, SandboxJudgeFn } from '../src/contracts.js';
import { SqliteStore } from '../src/db/sqlite-store.js';
import { processNextJob, startWorkerLoop } from '../src/queue/worker-loop.js';
import type { ReviewQueuePageDto } from '../src/types.js';

describe('SQLite WAL Queue & Separate Worker', () => {
  let tempDir: string;
  let dbPath: string;
  let webStore: SqliteStore;
  let workerStore: SqliteStore;
  let taId: string;
  let studentId: string;
  let classId: string;
  let labId: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-queue-'));
    dbPath = join(tempDir, 'leetkob.db');
    webStore = new SqliteStore(dbPath);
    workerStore = new SqliteStore(dbPath);

    const ta = webStore.createUser({
      username: 'ta-1',
      passwordHash: 'hash',
      role: 'ta',
      displayName: 'TA One'
    });
    const student = webStore.createUser({
      username: 'student-1',
      passwordHash: 'hash',
      role: 'student',
      displayName: 'Student One'
    });
    taId = ta.userId;
    studentId = student.userId;

    const cls = webStore.createClass({ name: 'CSC13114-A' });
    classId = cls.classId;
    webStore.addClassMember(classId, taId, 'ta');
    webStore.addClassMember(classId, studentId, 'student');

    const lab = webStore.createLab({
      classId,
      title: 'Merge Sort Lab',
      statement: 'Sort an array using merge sort.',
      createdBy: taId,
      tests: [{ testIndex: 1, input: '3\n3 1 2\n', expectedOutput: '1 2 3\n' }],
      constraints: [
        { id: 'C1', text: 'Do not call `std::sort`.', deduction: 3 },
        { id: 'C2', text: 'Implement merge sort recursively.', deduction: 4 }
      ]
    });
    labId = lab.labId;
  });

  afterEach(() => {
    webStore.close();
    workerStore.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('keeps submission queued while worker is stopped, then judges it once worker starts', async () => {
    // 1. Worker is stopped: submit from Web store connection
    const enqueued = webStore.createSubmissionAndEnqueueJob({
      labId,
      studentId,
      sourceCode: '#include <algorithm>\nint main() { return 0; }\n'
    });
    expect(enqueued.status).toBe('queued');

    const beforeJob = webStore.getJobBySubmissionId(enqueued.submissionId);
    const beforeSub = webStore.getSubmissionById(enqueued.submissionId);
    expect(beforeJob?.status).toBe('queued');
    expect(beforeSub?.status).toBe('queued');
    expect(beforeSub?.judgeVerdict).toBeNull();

    // 2. Start separate worker connection
    const judgeCpp = vi.fn<SandboxJudgeFn>().mockResolvedValue({
      verdict: 'AC',
      testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 12 }]
    });
    const checkConstraints = vi.fn<ConstraintCheckerFn>().mockResolvedValue({
      verdicts: [
        {
          constraintId: 'C1',
          verdict: 'violation',
          evidence: [{ line: 1, text: '#include <algorithm>' }],
          decidedBy: 'hard_rule'
        },
        {
          constraintId: 'C2',
          verdict: 'pass',
          evidence: [],
          decidedBy: 'model'
        }
      ],
      callLogs: [
        {
          timestamp: '2026-11-28T10:00:00.000Z',
          solution: enqueued.submissionId,
          constraintsSent: ['C2'],
          prompt: 'stripped prompt',
          model: 'gemini-2.5-flash',
          providerRequestId: 'req-abc-123',
          promptTokens: 100,
          outputTokens: 30,
          latencyMs: 220,
          estimatedCostUsd: 0.0002
        }
      ],
      totalCostUsd: 0.0002
    });

    const loop = startWorkerLoop({
      store: workerStore,
      judgeCpp,
      checkConstraints,
      pollIntervalMs: 15,
      samplePassRate: 0
    });

    // Wait for worker loop to complete the job
    for (let i = 0; i < 40; i++) {
      const current = webStore.getSubmissionById(enqueued.submissionId);
      if (current?.status === 'judged') {
        break;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    await loop.stop();

    expect(judgeCpp).toHaveBeenCalledTimes(1);
    expect(checkConstraints).toHaveBeenCalledTimes(1);

    const afterSub = webStore.getSubmissionById(enqueued.submissionId);
    const afterJob = webStore.getJobBySubmissionId(enqueued.submissionId);
    expect(afterSub?.status).toBe('judged');
    expect(afterSub?.judgeVerdict).toBe('AC');
    expect(afterJob?.status).toBe('done');
    expect(afterJob?.attempts).toBe(1);

    // Deduction is always taken from TA's lab_constraints (3 and 4)
    const verdicts = webStore.listConstraintVerdictsBySubmission(enqueued.submissionId);
    expect(verdicts).toHaveLength(2);
    expect(verdicts.find((v) => v.constraintId === 'C1')?.deduction).toBe(3);
    expect(verdicts.find((v) => v.constraintId === 'C2')?.deduction).toBe(4);

    // Only C1 (violation) enters review queue since samplePassRate is 0 here
    const reviewItems = webStore.listReviewQueueDetailsByLab(labId);
    expect(reviewItems).toHaveLength(1);
    expect(reviewItems[0]?.constraintId).toBe('C1');
    expect(reviewItems[0]?.reason).toBe('violation');
  });

  it('skips constraint checker when submission is not Accepted (WA or CE)', async () => {
    const enqueued = webStore.createSubmissionAndEnqueueJob({
      labId,
      studentId,
      sourceCode: 'int main() { return 0; }'
    });

    const judgeCpp = vi.fn<SandboxJudgeFn>().mockResolvedValue({
      verdict: 'WA',
      testResults: [{ testIndex: 1, verdict: 'WA', timeMs: 8 }]
    });
    const checkConstraints = vi.fn<ConstraintCheckerFn>();

    const processed = await processNextJob({
      store: workerStore,
      judgeCpp,
      checkConstraints
    });

    expect(processed).toBe(true);
    expect(judgeCpp).toHaveBeenCalledTimes(1);
    expect(checkConstraints).not.toHaveBeenCalled();

    const sub = webStore.getSubmissionById(enqueued.submissionId);
    expect(sub?.status).toBe('judged');
    expect(sub?.judgeVerdict).toBe('WA');
    expect(webStore.listConstraintVerdictsBySubmission(enqueued.submissionId)).toHaveLength(0);
    expect(webStore.listReviewQueueDetailsByLab(labId)).toHaveLength(0);
  });

  it('claims a job atomically across workers and stores exactly one verdict set even if judged twice', () => {
    const enqueued = webStore.createSubmissionAndEnqueueJob({
      labId,
      studentId,
      sourceCode: 'int main() { return 0; }'
    });

    // Simulate two workers racing to claim the single queued job
    const claimA = webStore.claimNextQueuedJob('worker-a');
    const claimB = workerStore.claimNextQueuedJob('worker-b');
    expect(claimA).toBeDefined();
    expect(claimB).toBeUndefined();
    expect(claimA?.status).toBe('running');
    expect(claimA?.attempts).toBe(1);

    const verdicts = [
      {
        constraintId: 'C1',
        verdict: 'violation' as const,
        evidence: [{ line: 1, text: 'int main() { return 0; }' }],
        decidedBy: 'hard_rule' as const
      },
      {
        constraintId: 'C2',
        verdict: 'unsure' as const,
        evidence: [],
        decidedBy: 'limit' as const,
        unsureReason: 'timeout' as const
      }
    ];
    const callLogs = [
      {
        timestamp: '2026-11-28T10:05:00.000Z',
        solution: enqueued.submissionId,
        constraintsSent: ['C2'],
        prompt: 'stripped prompt',
        model: 'gemini-2.5-flash',
        providerRequestId: 'req-first',
        promptTokens: 50,
        outputTokens: 10,
        latencyMs: 500,
        estimatedCostUsd: 0.0001
      }
    ];

    // Save first time
    workerStore.saveAcceptedEvaluation({
      jobId: claimA?.jobId ?? '',
      labId,
      submissionId: enqueued.submissionId,
      testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 5 }],
      verdicts,
      reviewEntries: [
        { constraintId: 'C1', reason: 'violation' },
        { constraintId: 'C2', reason: 'unsure' }
      ],
      callLogs
    });

    const firstReviewIds = webStore
      .listReviewQueueDetailsByLab(labId)
      .map((r) => `${r.constraintId}:${r.reviewId}`);

    // Simulate crash recovery where the same job is re-run a second time
    workerStore.saveAcceptedEvaluation({
      jobId: claimA?.jobId ?? '',
      labId,
      submissionId: enqueued.submissionId,
      testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 5 }],
      verdicts,
      reviewEntries: [
        { constraintId: 'C1', reason: 'violation' },
        { constraintId: 'C2', reason: 'unsure' }
      ],
      callLogs
    });

    const secondReviewIds = webStore
      .listReviewQueueDetailsByLab(labId)
      .map((r) => `${r.constraintId}:${r.reviewId}`);

    expect(webStore.listConstraintVerdictsBySubmission(enqueued.submissionId)).toHaveLength(2);
    expect(secondReviewIds).toEqual(firstReviewIds);
    expect(webStore.listLlmCallLogsBySubmission(enqueued.submissionId)).toHaveLength(1);
    expect(webStore.getLabTotalLlmCostUsd(labId)).toBeCloseTo(0.0001, 6);

    // Also verify requeueRunningJobs recovers an interrupted job
    const enqueued2 = webStore.createSubmissionAndEnqueueJob({
      labId,
      studentId,
      sourceCode: 'int main() { return 0; }'
    });
    const interrupted = workerStore.claimNextQueuedJob('worker-crashed');
    expect(interrupted?.submissionId).toBe(enqueued2.submissionId);
    expect(workerStore.requeueRunningJobs()).toBe(1);
    const recoveredJob = webStore.getJobBySubmissionId(enqueued2.submissionId);
    expect(recoveredJob?.status).toBe('queued');
  });

  it('implements PA#2 ReviewQueueStore for buildApp() and enforces class isolation', async () => {
    const enqueued = webStore.createSubmissionAndEnqueueJob({
      labId,
      studentId,
      sourceCode: 'std::sort();'
    });
    await processNextJob({
      store: workerStore,
      judgeCpp: () =>
        Promise.resolve({
          verdict: 'AC',
          testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 4 }]
        }),
      checkConstraints: () =>
        Promise.resolve({
          verdicts: [
            {
              constraintId: 'C1',
              verdict: 'violation',
              evidence: [{ line: 1, text: 'std::sort();' }],
              decidedBy: 'hard_rule'
            },
            {
              constraintId: 'C2',
              verdict: 'pass',
              evidence: [],
              decidedBy: 'model'
            }
          ],
          callLogs: [],
          totalCostUsd: 0
        }),
      samplePassRate: 0
    });

    webStore.createSession(taId, 'tok-ta-a');
    const taB = webStore.createUser({
      username: 'ta-2',
      passwordHash: 'hash',
      role: 'ta',
      displayName: 'TA Two'
    });
    const clsB = webStore.createClass({ name: 'CSC13114-B' });
    webStore.addClassMember(clsB.classId, taB.userId, 'ta');
    webStore.createSession(taB.userId, 'tok-ta-b');

    const app = buildApp({
      store: webStore,
      verifyToken: (token) => webStore.getPrincipalByToken(token)
    });

    const okRes = await app.inject({
      method: 'GET',
      url: `/labs/${labId}/review-queue`,
      headers: { authorization: 'Bearer tok-ta-a' }
    });
    expect(okRes.statusCode).toBe(200);
    const body = okRes.json<ReviewQueuePageDto>();
    expect(body.total).toBe(1);
    expect(body.items[0]?.submissionId).toBe(enqueued.submissionId);
    expect(body.items[0]?.reason).toBe('violation');

    const crossRes = await app.inject({
      method: 'GET',
      url: `/labs/${labId}/review-queue`,
      headers: { authorization: 'Bearer tok-ta-b' }
    });
    expect(crossRes.statusCode).toBe(404);

    await app.close();
  });
});
