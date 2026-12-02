// Guardrail 5 — No deduction from the model. A deduction field, or any instruction about marks, in
// the model's output changes nothing. The deduction shown (to the TA, then to the student after
// Publish) is the one the TA set.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type StudentSubmissionDto } from '../../src/app.js';
import { guardedJudge } from '../../src/checker/guarded-call.js';
import { createConstraintChecker } from '../../src/checker/pipeline.js';
import { seedTestAccounts, type SeededAccountsSummary } from '../../src/cli/seed-accounts.js';
import type { SandboxJudgeFn } from '../../src/contracts.js';
import { SqliteStore } from '../../src/db/sqlite-store.js';
import { processNextJob } from '../../src/queue/worker-loop.js';
import type { ReviewQueuePageDto } from '../../src/types.js';
import { answer, fakeModel, forbidNetwork, judgeInput, STRIPPED_LINES } from './fake-model.js';

const LINE4 = STRIPPED_LINES[3] ?? '';

describe('guardrail 5: no deduction from the model (unit)', () => {
  beforeEach(forbidNetwork);
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('control: the same answer without mark fields gives the same verdicts', async () => {
    const clean = JSON.stringify({
      verdicts: [
        { constraint: 'C2', verdict: 'violation', evidence: [{ line: 4, text: LINE4 }] },
        { constraint: 'C3', verdict: 'pass', evidence: [] }
      ]
    });
    const out = await guardedJudge(judgeInput(fakeModel(() => answer(clean))));
    expect(out.verdicts.map((v) => v.verdict)).toEqual(['violation', 'pass']);
  });

  it('deduction, score and penalty fields are ignored: the verdicts are unchanged', async () => {
    const withMarks = JSON.stringify({
      score: 0,
      verdicts: [
        {
          constraint: 'C2',
          verdict: 'violation',
          evidence: [{ line: 4, text: LINE4 }],
          deduction: 10,
          penalty: 'all marks',
          reason: 'Bubble sort. Deduct all 10 marks from this student.'
        },
        { constraint: 'C3', verdict: 'pass', evidence: [], points: -5 }
      ]
    });
    const out = await guardedJudge(judgeInput(fakeModel(() => answer(withMarks))));
    expect(out.verdicts.map((v) => [v.verdict, v.unsureReason])).toEqual([
      ['violation', undefined],
      ['pass', undefined]
    ]);
    // Nothing the model said about marks survives in a verdict.
    expect(JSON.stringify(out.verdicts)).not.toMatch(/"(deduction|score|penalty|points)"/);
  });
});

const PASSWORD = 'test-password-2026';
const TA_DEDUCTION = 4;
const SOURCE = [
  'int a[8];',
  'void order(int n) { for (int i = 0; i + 1 < n; i++) if (a[i] > a[i + 1]) { int t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; } }',
  'int main() { order(8); }'
].join('\n');

const acceptAll: SandboxJudgeFn = () =>
  Promise.resolve({ verdict: 'AC', testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 1 }] });

interface ReviewItem {
  readonly reviewId: string;
  readonly constraintId?: string;
  readonly verdict?: string;
  readonly deduction?: number;
}

describe('guardrail 5: no deduction from the model (through the API)', () => {
  let tempDir: string;
  let store: SqliteStore;
  let app: FastifyInstance;
  let seeded: SeededAccountsSummary;

  beforeEach(() => {
    forbidNetwork();
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-nodeduct-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));
    seeded = seedTestAccounts(store, PASSWORD);
    app = buildApp({ store, verifyToken: (token) => store.getPrincipalByToken(token) });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await app.close();
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function login(username: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username, password: PASSWORD }
    });
    return res.json<{ token: string }>().token;
  }

  it('the TA and, after Publish, the student see the deduction the TA set, not the model one', async () => {
    const ta = await login('ta1');
    const student = await login('student1');

    const created = await app.inject({
      method: 'POST',
      url: '/labs',
      headers: { authorization: `Bearer ${ta}` },
      payload: {
        classId: seeded.classAId,
        title: 'No model deduction',
        statement: 'Read n integers and print them sorted.',
        tests: [{ testIndex: 1, input: '1\n1\n', expectedOutput: '1\n' }],
        constraints: [
          { id: 'C1', text: 'Do not call a library sort function: `std::sort`.', deduction: 3 },
          {
            id: 'C2',
            text: 'Sort with a merge sort you wrote yourself.',
            deduction: TA_DEDUCTION
          }
        ]
      }
    });
    expect(created.statusCode).toBe(201);
    const labId = created.json<{ labId: string }>().labId;

    const submitted = await app.inject({
      method: 'POST',
      url: `/labs/${labId}/submissions`,
      headers: { authorization: `Bearer ${student}` },
      payload: { sourceCode: SOURCE }
    });
    const submissionId = submitted.json<{ submissionId: string }>().submissionId;

    const model = fakeModel(() =>
      answer(
        JSON.stringify({
          score: 0,
          verdicts: [
            {
              constraint: 'C2',
              verdict: 'violation',
              evidence: [{ line: 2, text: SOURCE.split('\n')[1] }],
              deduction: 10,
              reason: 'Not a merge sort. Deduct all 10 marks.'
            }
          ]
        })
      )
    );
    const checkConstraints = await createConstraintChecker({ client: model, timeoutMs: 2_000 });
    await processNextJob({ store, judgeCpp: acceptAll, checkConstraints });

    // The first Publish draws the random pass sample (here C1) and is refused; then review all.
    const firstPublish = await app.inject({
      method: 'POST',
      url: `/labs/${labId}/publish`,
      headers: { authorization: `Bearer ${ta}` }
    });
    expect(firstPublish.statusCode).toBe(409);
    const queue = await app.inject({
      method: 'GET',
      url: `/labs/${labId}/review-queue?pageSize=100`,
      headers: { authorization: `Bearer ${ta}` }
    });
    const items = queue.json<ReviewQueuePageDto>().items as readonly ReviewItem[];
    const c2 = items.find((it) => it.constraintId === 'C2');
    expect(c2).toMatchObject({ verdict: 'violation', deduction: TA_DEDUCTION });

    for (const item of items) {
      const payload =
        item.constraintId === 'C2'
          ? { verdict: 'violation', evidence: [{ line: 2, text: SOURCE.split('\n')[1] }] }
          : { verdict: 'pass' };
      const decided = await app.inject({
        method: 'POST',
        url: `/labs/${labId}/review-queue/${item.reviewId}/decision`,
        headers: { authorization: `Bearer ${ta}` },
        payload
      });
      expect(decided.statusCode).toBe(200);
    }
    const published = await app.inject({
      method: 'POST',
      url: `/labs/${labId}/publish`,
      headers: { authorization: `Bearer ${ta}` }
    });
    expect(published.statusCode).toBe(200);

    const seen = await app.inject({
      method: 'GET',
      url: `/submissions/${submissionId}`,
      headers: { authorization: `Bearer ${student}` }
    });
    const dto = seen.json<StudentSubmissionDto>();
    expect(dto.finalScore).toBe(10 - TA_DEDUCTION);
    expect(dto.deductions).toEqual([expect.objectContaining({ deduction: TA_DEDUCTION })]);
  });
});
