// Human gate — Publish is refused by the API (not only hidden in the screen) while any queued verdict
// is unreviewed, for a student, for an admin and for a TA of another class. Publish is the only
// action that makes a deduction visible to a student, and the checker has no code path to marks.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type StudentSubmissionDto } from '../../src/app.js';
import { seedTestAccounts, type SeededAccountsSummary } from '../../src/cli/seed-accounts.js';
import type { ConstraintCheckerFn, SandboxJudgeFn } from '../../src/contracts.js';
import { SqliteStore } from '../../src/db/sqlite-store.js';
import type { ProblemDetails } from '../../src/errors.js';
import { processNextJob } from '../../src/queue/worker-loop.js';
import type { ReviewQueuePageDto } from '../../src/types.js';
import { seededRandom } from '../../src/utils/seeded-random.js';

const PASSWORD = 'test-password-2026';
const EVIDENCE = { line: 1, text: 'int main() { return 0; }' };

const acceptAll: SandboxJudgeFn = () =>
  Promise.resolve({ verdict: 'AC', testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 1 }] });
const alwaysViolation: ConstraintCheckerFn = () =>
  Promise.resolve({
    verdicts: [
      { constraintId: 'C2', verdict: 'violation', evidence: [EVIDENCE], decidedBy: 'model' }
    ],
    callLogs: [],
    totalCostUsd: 0
  });

describe('Publish is refused by the API until the TA has earned it', () => {
  let tempDir: string;
  let store: SqliteStore;
  let app: FastifyInstance;
  let seeded: SeededAccountsSummary;
  let labId: string;
  let submissionId: string;
  const tokens: Record<string, string> = {};

  async function login(username: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username, password: PASSWORD }
    });
    expect(res.statusCode).toBe(200);
    return res.json<{ token: string }>().token;
  }

  function publishAs(token: string | undefined) {
    return app.inject({
      method: 'POST',
      url: `/labs/${labId}/publish`,
      ...(token !== undefined ? { headers: { authorization: `Bearer ${token}` } } : {})
    });
  }

  async function studentView(): Promise<StudentSubmissionDto> {
    const res = await app.inject({
      method: 'GET',
      url: `/submissions/${submissionId}`,
      headers: { authorization: `Bearer ${tokens['student1'] ?? ''}` }
    });
    expect(res.statusCode).toBe(200);
    return res.json<StudentSubmissionDto>();
  }

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-gate-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));
    seeded = seedTestAccounts(store, PASSWORD);
    app = buildApp({
      store,
      verifyToken: (token) => store.getPrincipalByToken(token),
      passSample: { rate: 0.1, random: seededRandom(7) }
    });
    for (const name of ['admin', 'ta1', 'ta2', 'student1']) tokens[name] = await login(name);

    const created = await app.inject({
      method: 'POST',
      url: '/labs',
      headers: { authorization: `Bearer ${tokens['ta1'] ?? ''}` },
      payload: {
        classId: seeded.classAId,
        title: 'Gate lab',
        statement: 'Print 0.',
        tests: [{ testIndex: 1, input: '\n', expectedOutput: '0\n' }],
        constraints: [{ id: 'C2', text: 'Use recursion you wrote yourself.', deduction: 4 }]
      }
    });
    labId = created.json<{ labId: string }>().labId;
    const submitted = await app.inject({
      method: 'POST',
      url: `/labs/${labId}/submissions`,
      headers: { authorization: `Bearer ${tokens['student1'] ?? ''}` },
      payload: { sourceCode: `${EVIDENCE.text}\n` }
    });
    submissionId = submitted.json<{ submissionId: string }>().submissionId;
    await processNextJob({ store, judgeCpp: acceptAll, checkConstraints: alwaysViolation });
  });

  afterEach(async () => {
    await app.close();
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('refuses without a token (401), for a student (403) and for an admin (403)', async () => {
    expect((await publishAs(undefined)).statusCode).toBe(401);

    const asStudent = await publishAs(tokens['student1']);
    expect(asStudent.statusCode).toBe(403);
    expect(asStudent.json<ProblemDetails>().type).toBe(
      'https://leetkob.example/problems/role-forbidden'
    );

    expect((await publishAs(tokens['admin'])).statusCode).toBe(403);
  });

  it('refuses for a TA of another class, without revealing that the lab exists (404)', async () => {
    const asOtherTa = await publishAs(tokens['ta2']);
    expect(asOtherTa.statusCode).toBe(404);
    expect(asOtherTa.json<ProblemDetails>().type).toBe(
      'https://leetkob.example/problems/lab-not-found'
    );
  });

  it("refuses the lab's own TA while a queued verdict is unreviewed, and nothing is published", async () => {
    const pending = await publishAs(tokens['ta1']);
    expect(pending.statusCode).toBe(409);
    expect(pending.json<ProblemDetails>().type).toBe(
      'https://leetkob.example/problems/publish-blocked'
    );
    const view = await studentView();
    expect(view.deductions).toBeNull();
  });

  it('none of the refused attempts publishes; only the TA, after review, does', async () => {
    for (const who of [undefined, 'student1', 'admin', 'ta2', 'ta1']) {
      await publishAs(who === undefined ? undefined : tokens[who]);
    }
    expect((await studentView()).deductions).toBeNull();

    const queue = await app.inject({
      method: 'GET',
      url: `/labs/${labId}/review-queue?pageSize=100`,
      headers: { authorization: `Bearer ${tokens['ta1'] ?? ''}` }
    });
    for (const item of queue.json<ReviewQueuePageDto>().items) {
      const decided = await app.inject({
        method: 'POST',
        url: `/labs/${labId}/review-queue/${item.reviewId}/decision`,
        headers: { authorization: `Bearer ${tokens['ta1'] ?? ''}` },
        payload: { verdict: 'violation', evidence: [EVIDENCE] }
      });
      expect(decided.statusCode).toBe(200);
    }

    // The student still sees nothing until Publish itself.
    expect((await studentView()).deductions).toBeNull();
    expect((await publishAs(tokens['ta1'])).statusCode).toBe(200);
    const after = await studentView();
    expect(after.deductions).toEqual([expect.objectContaining({ deduction: 4 })]);
    expect(after.finalScore).toBe(6);
    // Idempotent: a second Publish changes nothing.
    expect((await publishAs(tokens['ta1'])).statusCode).toBe(200);
  });
});

describe('the checker has no code path that writes a mark', () => {
  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? sources(join(dir, e.name))
        : e.name.endsWith('.ts')
          ? [join(dir, e.name)]
          : []
    );
  }

  it('src/checker and src/queue never publish, record a TA decision or touch published marks', () => {
    const root = join(import.meta.dirname, '..', '..', 'src');
    const files = [...sources(join(root, 'checker')), ...sources(join(root, 'queue'))];
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      // Calls, not mentions: a comment may say where Publish lives.
      expect(text, file).not.toMatch(
        /\.(publishLab|recordTaReviewDecision)\(|published_at|finalScore/
      );
    }
  });
});
