// Several worker loops in one process: every job is claimed by exactly one loop and judged once,
// starting the loops does not take back a job one of them is running, and the sandbox limit holds.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConstraintCheckerFn, SandboxJudgeFn } from '../src/contracts.js';
import { SqliteStore } from '../src/db/sqlite-store.js';
import { limitConcurrency, startWorkerLoop } from '../src/queue/worker-loop.js';

const passAll: ConstraintCheckerFn = () =>
  Promise.resolve({
    verdicts: [{ constraintId: 'C1', verdict: 'pass', evidence: [], decidedBy: 'hard_rule' }],
    callLogs: [],
    totalCostUsd: 0
  });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('worker concurrency', () => {
  let tempDir: string;
  let store: SqliteStore;
  let labId: string;
  let studentId: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-concurrency-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));
    const ta = store.createUser({
      username: 'ta',
      passwordHash: 'hash',
      role: 'ta',
      displayName: 'TA'
    });
    const student = store.createUser({
      username: 'student',
      passwordHash: 'hash',
      role: 'student',
      displayName: 'Student'
    });
    studentId = student.userId;
    const cls = store.createClass({ name: 'A' });
    store.addClassMember(cls.classId, ta.userId, 'ta');
    store.addClassMember(cls.classId, studentId, 'student');
    labId = store.createLab({
      classId: cls.classId,
      title: 'Lab',
      statement: 'Print 0.',
      createdBy: ta.userId,
      tests: [{ testIndex: 1, input: '', expectedOutput: '0\n' }],
      constraints: [{ id: 'C1', text: 'Do not call `std::sort`.', deduction: 1 }]
    }).labId;
  });

  afterEach(() => {
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  function enqueue(count: number): string[] {
    return Array.from(
      { length: count },
      (_, i) =>
        store.createSubmissionAndEnqueueJob({ labId, studentId, sourceCode: `// ${String(i)}` })
          .submissionId
    );
  }

  async function waitUntil(done: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !done(); i++) {
      await sleep(10);
    }
    expect(done()).toBe(true);
  }

  it('judges every submission exactly once with four loops, using four worker IDs', async () => {
    const ids = enqueue(12);
    const judged = new Map<string, number>();
    const judge: SandboxJudgeFn = async (request) => {
      judged.set(request.sourceCode, (judged.get(request.sourceCode) ?? 0) + 1);
      await sleep(20);
      return { verdict: 'AC', testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 1 }] };
    };

    const handle = startWorkerLoop({
      store,
      judgeCpp: judge,
      checkConstraints: passAll,
      workerId: 'w',
      concurrency: 4,
      pollIntervalMs: 5
    });
    await waitUntil(() => ids.every((id) => store.getSubmissionById(id)?.status === 'judged'));
    await handle.stop();

    expect(judged.size).toBe(12);
    expect([...judged.values()].every((n) => n === 1)).toBe(true);
    const workers = new Set(ids.map((id) => store.getJobBySubmissionId(id)?.workerId));
    expect(workers).toEqual(new Set(['w-1', 'w-2', 'w-3', 'w-4']));
  });

  it('runs jobs side by side: four slow jobs take about as long as one', async () => {
    const ids = enqueue(4);
    const judge: SandboxJudgeFn = async () => {
      await sleep(200);
      return { verdict: 'AC', testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 1 }] };
    };
    const started = Date.now();
    const handle = startWorkerLoop({
      store,
      judgeCpp: judge,
      checkConstraints: passAll,
      concurrency: 4,
      pollIntervalMs: 5
    });
    await waitUntil(() => ids.every((id) => store.getSubmissionById(id)?.status === 'judged'));
    await handle.stop();
    expect(Date.now() - started).toBeLessThan(700);
  });

  it('puts back a job left running by a crash once, at start, and judges it once', async () => {
    const [leftOver] = enqueue(1);
    expect(store.claimNextQueuedJob('crashed-worker')?.submissionId).toBe(leftOver);

    let calls = 0;
    const judge: SandboxJudgeFn = async () => {
      calls++;
      await sleep(20);
      return { verdict: 'AC', testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 1 }] };
    };
    const handle = startWorkerLoop({
      store,
      judgeCpp: judge,
      checkConstraints: passAll,
      concurrency: 3,
      pollIntervalMs: 5
    });
    await waitUntil(() => store.getSubmissionById(leftOver ?? '')?.status === 'judged');
    await sleep(50);
    await handle.stop();
    expect(calls).toBe(1);
  });

  it('never lets more calls run than the limit, and runs them all', async () => {
    let running = 0;
    let most = 0;
    const limited = limitConcurrency(async (n: number) => {
      running++;
      most = Math.max(most, running);
      await sleep(10);
      running--;
      return n * 2;
    }, 2);
    const results = await Promise.all(Array.from({ length: 9 }, (_, i) => limited(i)));
    expect(results).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
    expect(most).toBe(2);
  });

  it('frees its slot when a call fails', async () => {
    const limited = limitConcurrency(
      (fail: boolean) => (fail ? Promise.reject(new Error('boom')) : Promise.resolve('ok')),
      1
    );
    await expect(limited(true)).rejects.toThrow('boom');
    await expect(limited(false)).resolves.toBe('ok');
  });
});
