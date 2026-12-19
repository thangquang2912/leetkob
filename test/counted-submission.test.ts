// FAQ-02, FAQ-03 and FAQ-12 of the product owners: only a student's latest submission counts, and
// marks are published only once the deadline has passed and every counted submission is judged.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type StudentSubmissionDto } from '../src/app.js';
import { seedTestAccounts } from '../src/cli/seed-accounts.js';
import { SqliteStore } from '../src/db/sqlite-store.js';
import type { ProblemDetails } from '../src/errors.js';
import { processNextJob } from '../src/queue/worker-loop.js';
import type { ReviewQueuePageDto } from '../src/types.js';

const PASSWORD = 'test-password-2026';
const EVIDENCE = { line: 1, text: 'int main() { return 0; }' };

describe('counted submission and Publish conditions', () => {
  let tempDir: string;
  let store: SqliteStore;
  let app: FastifyInstance;
  let classId: string;
  const tokens: Record<string, string> = {};

  function call(method: 'GET' | 'POST', url: string, who: string, payload?: object) {
    return app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${tokens[who] ?? ''}` },
      ...(payload !== undefined ? { payload } : {})
    });
  }

  async function createLab(deadline: string | null): Promise<string> {
    const res = await call('POST', '/labs', 'ta1', {
      classId,
      title: 'Counted lab',
      statement: 'Print 0.',
      deadline,
      tests: [{ testIndex: 1, input: '\n', expectedOutput: '0\n' }],
      constraints: [{ id: 'C1', text: 'Do not use std::sort.', deduction: 3 }]
    });
    return res.json<{ labId: string }>().labId;
  }

  async function submit(labId: string, who: string): Promise<string> {
    const res = await call('POST', `/labs/${labId}/submissions`, who, {
      sourceCode: `${EVIDENCE.text}\n`
    });
    expect(res.statusCode).toBe(202);
    return res.json<{ submissionId: string }>().submissionId;
  }

  async function judge(judgeVerdict: 'AC' | 'WA', constraint: 'pass' | 'violation' = 'pass') {
    await processNextJob({
      store,
      judgeCpp: () =>
        Promise.resolve({
          verdict: judgeVerdict,
          testResults: [{ testIndex: 1, verdict: judgeVerdict, timeMs: 1 }]
        }),
      checkConstraints: () =>
        Promise.resolve({
          verdicts: [
            {
              constraintId: 'C1',
              verdict: constraint,
              evidence: constraint === 'violation' ? [EVIDENCE] : [],
              decidedBy: 'hard_rule'
            }
          ],
          callLogs: [],
          totalCostUsd: 0
        })
    });
  }

  async function queue(labId: string) {
    return (await call('GET', `/labs/${labId}/review-queue`, 'ta1')).json<ReviewQueuePageDto>();
  }

  async function mark(submissionId: string, who: string) {
    const res = await call('GET', `/submissions/${submissionId}`, who);
    const { counted, deductions, finalScore } = res.json<StudentSubmissionDto>();
    return { counted, deductions: deductions?.length ?? null, finalScore };
  }

  async function expectPublishRefused(labId: string, slug: string): Promise<string> {
    const res = await call('POST', `/labs/${labId}/publish`, 'ta1');
    expect(res.statusCode).toBe(409);
    const problem = res.json<ProblemDetails>();
    expect(problem.type).toBe(`https://leetkob.example/problems/${slug}`);
    return problem.detail;
  }

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-counted-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));
    classId = seedTestAccounts(store, PASSWORD).classAId;
    app = buildApp({
      store,
      verifyToken: (token) => store.getPrincipalByToken(token),
      passSample: { rate: 0.1, random: () => 0 }
    });
    for (const username of ['ta1', 'student1', 'student2']) {
      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { username, password: PASSWORD }
      });
      tokens[username] = res.json<{ token: string }>().token;
    }
  });

  afterEach(async () => {
    await app.close();
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('the latest submission counts whatever its verdict: an AC replaced by a WA gets 0', async () => {
    const labId = await createLab(null);
    const first = await submit(labId, 'student1');
    await judge('AC', 'violation');
    expect((await queue(labId)).total).toBe(1);

    // The replaced submission leaves the queue at once, even before the new one is judged.
    const second = await submit(labId, 'student1');
    expect((await queue(labId)).total).toBe(0);
    await judge('WA');

    expect((await call('POST', `/labs/${labId}/publish`, 'ta1')).statusCode).toBe(200);
    expect(await mark(first, 'student1')).toEqual({
      counted: false,
      deductions: null,
      finalScore: null
    });
    expect(await mark(second, 'student1')).toEqual({ counted: true, deductions: 0, finalScore: 0 });
    const appeal = await call('POST', `/submissions/${first}/appeals`, 'student1', {
      constraintId: 'C1',
      message: 'This one was replaced.'
    });
    expect(appeal.json<ProblemDetails>().type).toContain('constraint-not-deducted');
  });

  it('one student does not replace the submission of another, nor the same student in another lab', async () => {
    const labId = await createLab(null);
    const otherLabId = await createLab(null);
    for (const [lab, who] of [
      [labId, 'student1'],
      [labId, 'student2'],
      [otherLabId, 'student1']
    ] as const) {
      await submit(lab, who);
      await judge('AC', 'violation');
    }
    expect((await queue(labId)).total).toBe(2);
    expect((await queue(otherLabId)).total).toBe(1);
  });

  it('samples passes from counted submissions only', async () => {
    const labId = await createLab(null);
    await submit(labId, 'student1');
    await judge('AC', 'pass');
    const latest = await submit(labId, 'student1');
    await judge('AC', 'pass');
    // One counted pass, so the sample is that one; `random` at 0 would draw the oldest.
    await expectPublishRefused(labId, 'publish-blocked');
    expect((await queue(labId)).items.map((i) => i.submissionId)).toEqual([latest]);
  });

  it('refuses Publish until the deadline has passed (FAQ-12)', async () => {
    const deadline = new Date(Date.now() + 3_600_000).toISOString();
    const labId = await createLab(deadline);
    await submit(labId, 'student1');
    await judge('WA');
    expect(await expectPublishRefused(labId, 'deadline-not-passed')).toContain(deadline);

    const db = new DatabaseSync(join(tempDir, 'leetkob.db'));
    db.prepare('UPDATE labs SET deadline = ? WHERE lab_id = ?').run(
      new Date(Date.now() - 1000).toISOString(),
      labId
    );
    db.close();
    expect((await call('POST', `/labs/${labId}/publish`, 'ta1')).statusCode).toBe(200);
  });

  it('refuses Publish while a counted submission waits for the judge (FAQ-03)', async () => {
    const labId = await createLab(null);
    await submit(labId, 'student1');
    expect(await expectPublishRefused(labId, 'publish-blocked')).toContain(
      '1 submission(s) are still being judged'
    );
    await judge('WA');
    expect((await call('POST', `/labs/${labId}/publish`, 'ta1')).statusCode).toBe(200);
  });

  it('a published lab takes no more submissions, so a published mark is never replaced', async () => {
    const labId = await createLab(null);
    const only = await submit(labId, 'student1');
    await judge('WA');
    await call('POST', `/labs/${labId}/publish`, 'ta1');
    const late = await call('POST', `/labs/${labId}/submissions`, 'student1', { sourceCode: 'x' });
    expect(late.statusCode).toBe(409);
    expect(late.json<ProblemDetails>().type).toBe(
      'https://leetkob.example/problems/lab-already-published'
    );
    expect((await mark(only, 'student1')).finalScore).toBe(0);
  });
});
