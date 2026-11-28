import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createCheckerFromEnv } from '../../src/checker/from-env.js';
import type { ConstraintCheckerFn } from '../../src/contracts.js';
import { SqliteStore } from '../../src/db/sqlite-store.js';
import { processNextJob, startWorkerLoop } from '../../src/queue/worker-loop.js';
import { judgeCpp } from '../../src/sandbox/runner.js';

describe('real Docker judge in the durable worker', () => {
  it('judges a submission after worker restart once and skips checker for CE', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'leetkob-sandbox-worker-'));
    const dbPath = join(directory, 'queue.db');
    const webStore = new SqliteStore(dbPath);
    let workerStore: SqliteStore | undefined;

    try {
      const ta = webStore.createUser({
        username: 'ta',
        passwordHash: 'test',
        role: 'ta',
        displayName: 'TA'
      });
      const student = webStore.createUser({
        username: 'student',
        passwordHash: 'test',
        role: 'student',
        displayName: 'Student'
      });
      const cls = webStore.createClass({ name: 'Sandbox Class' });
      webStore.addClassMember(cls.classId, ta.userId, 'ta');
      webStore.addClassMember(cls.classId, student.userId, 'student');
      const lab = webStore.createLab({
        classId: cls.classId,
        title: 'Sort',
        statement: 'Sort three numbers.',
        createdBy: ta.userId,
        tests: [{ testIndex: 1, input: '3\n3 1 2\n', expectedOutput: '1 2 3\n' }],
        constraints: [{ id: 'C1', text: 'Do not use `std::sort`.', deduction: 1 }]
      });
      const accepted = webStore.createSubmissionAndEnqueueJob({
        labId: lab.labId,
        studentId: student.userId,
        sourceCode: readFileSync(join(process.cwd(), 'test/sandbox/attacks/normal.cpp'), 'utf8')
      });
      expect(webStore.getSubmissionById(accepted.submissionId)?.status).toBe('queued');

      // The web process persists the job while no worker process exists.
      workerStore = new SqliteStore(dbPath);
      const checker = vi.fn<ConstraintCheckerFn>(await createCheckerFromEnv({ MODEL_OFF: '1' }));
      const dependencies = {
        store: workerStore,
        judgeCpp,
        checkConstraints: checker,
        pollIntervalMs: 20,
        samplePassRate: 0
      };
      const worker = startWorkerLoop(dependencies);
      try {
        const deadline = Date.now() + 10_000;
        while (webStore.getSubmissionById(accepted.submissionId)?.status !== 'judged') {
          if (Date.now() > deadline)
            throw new Error('Docker worker did not finish the queued job.');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      } finally {
        await worker.stop();
      }

      expect(webStore.getSubmissionById(accepted.submissionId)?.judgeVerdict).toBe('AC');
      expect(webStore.listConstraintVerdictsBySubmission(accepted.submissionId)).toEqual([
        expect.objectContaining({
          constraintId: 'C1',
          verdict: 'violation',
          decidedBy: 'hard_rule'
        })
      ]);
      expect(checker).toHaveBeenCalledTimes(1);

      const restartedWorker = startWorkerLoop(dependencies);
      await restartedWorker.stop();
      expect(webStore.listConstraintVerdictsBySubmission(accepted.submissionId)).toHaveLength(1);
      expect(checker).toHaveBeenCalledTimes(1);

      const invalid = webStore.createSubmissionAndEnqueueJob({
        labId: lab.labId,
        studentId: student.userId,
        sourceCode: 'int main( {'
      });
      expect(await processNextJob(dependencies)).toBe(true);
      expect(webStore.getSubmissionById(invalid.submissionId)?.judgeVerdict).toBe('CE');
      expect(webStore.listConstraintVerdictsBySubmission(invalid.submissionId)).toHaveLength(0);
      expect(checker).toHaveBeenCalledTimes(1);
    } finally {
      workerStore?.close();
      webStore.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
