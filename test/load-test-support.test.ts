// What the load test relies on: one submission per Idempotency-Key however often a client retries
// (docs/contract/lab-stats.md, section 4), the TA's lab stats, and the load-test accounts.

import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createLoadAccounts, LOAD_CLASS, LOAD_TA } from '../src/cli/load-accounts.js';
import { seedTestAccounts } from '../src/cli/seed-accounts.js';
import type { ConstraintCheckerFn, SandboxJudgeFn } from '../src/contracts.js';
import { SqliteStore } from '../src/db/sqlite-store.js';
import type { ProblemDetails } from '../src/errors.js';
import { processNextJob } from '../src/queue/worker-loop.js';
import type { LabStatsDto } from '../src/services/lab.service.js';

const PASSWORD = 'test-password-2026';
const SOURCE = 'int main() { return 0; }\n';

const acceptAll: SandboxJudgeFn = () =>
  Promise.resolve({ verdict: 'AC', testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 1 }] });

const modelSaysPass: ConstraintCheckerFn = () =>
  Promise.resolve({
    verdicts: [
      { constraintId: 'C1', verdict: 'pass', evidence: [], decidedBy: 'hard_rule' },
      { constraintId: 'C2', verdict: 'unsure', evidence: [], decidedBy: 'model' }
    ],
    callLogs: [
      {
        timestamp: new Date().toISOString(),
        solution: SOURCE,
        constraintsSent: ['C2'],
        prompt: 'prompt',
        model: 'test-model',
        providerRequestId: null,
        promptTokens: 100,
        outputTokens: 20,
        latencyMs: 5,
        estimatedCostUsd: 0.0025
      },
      {
        timestamp: new Date().toISOString(),
        solution: SOURCE,
        constraintsSent: ['C2'],
        prompt: 'prompt',
        model: 'test-model',
        providerRequestId: null,
        promptTokens: 100,
        outputTokens: 0,
        latencyMs: 5,
        estimatedCostUsd: 0.0005,
        error: 'timeout'
      }
    ],
    totalCostUsd: 0.003
  });

describe('load test support', () => {
  let tempDir: string;
  let store: SqliteStore;
  let app: FastifyInstance;
  let labId: string;
  let classBLabId: string;
  const tokens: Record<string, string> = {};

  function call(
    method: 'GET' | 'POST',
    url: string,
    who?: string,
    payload?: object,
    headers: Record<string, string> = {}
  ): Promise<LightMyRequestResponse> {
    return app.inject({
      method,
      url,
      headers: {
        ...headers,
        ...(who !== undefined ? { authorization: `Bearer ${tokens[who] ?? ''}` } : {})
      },
      ...(payload !== undefined ? { payload } : {})
    });
  }

  function submit(who: string, key?: string, sourceCode = SOURCE) {
    return call(
      'POST',
      `/labs/${labId}/submissions`,
      who,
      { sourceCode },
      key !== undefined ? { 'idempotency-key': key } : {}
    );
  }

  function expectProblem(res: LightMyRequestResponse, status: number, slug: string): void {
    expect(res.statusCode).toBe(status);
    expect(res.json<ProblemDetails>().type).toBe(`https://leetkob.example/problems/${slug}`);
  }

  async function createLab(who: string, classId: string): Promise<string> {
    const res = await call('POST', '/labs', who, {
      classId,
      title: 'Load lab',
      statement: 'Print 0.',
      tests: [{ testIndex: 1, input: '\n', expectedOutput: '0\n' }],
      constraints: [
        { id: 'C1', text: 'Do not use `std::sort`.', deduction: 2 },
        { id: 'C2', text: 'Sort with a recursive merge sort.', deduction: 4 }
      ]
    });
    expect(res.statusCode).toBe(201);
    return res.json<{ labId: string }>().labId;
  }

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-load-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));
    const seeded = seedTestAccounts(store, PASSWORD);
    app = buildApp({ store, verifyToken: (token) => store.getPrincipalByToken(token) });
    for (const name of ['admin', 'ta1', 'ta2', 'student1', 'student2']) {
      const res = await call('POST', '/auth/login', undefined, {
        username: name,
        password: PASSWORD
      });
      tokens[name] = res.json<{ token: string }>().token;
    }
    labId = await createLab('ta1', seeded.classAId);
    classBLabId = await createLab('ta2', seeded.classBId);
  });

  afterEach(async () => {
    await app.close();
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  describe('Idempotency-Key on POST /labs/{labId}/submissions', () => {
    it('answers a retry with the first submission and makes nothing new', async () => {
      const first = await submit('student1', 'run-1-student1');
      const retry = await submit('student1', 'run-1-student1');
      expect(first.statusCode).toBe(202);
      expect(retry.statusCode).toBe(202);
      expect(first.headers['idempotent-replayed']).toBeUndefined();
      expect(retry.headers['idempotent-replayed']).toBe('true');
      expect(retry.json()).toEqual(first.json());
      expect(store.listSubmissionsByLab(labId)).toHaveLength(1);
      expect(store.getQueueMetrics().depth).toBe(1);
    });

    it('still answers a retry after the job ran, and does not queue it again', async () => {
      const first = await submit('student1', 'k1');
      await processNextJob({ store, judgeCpp: acceptAll, checkConstraints: modelSaysPass });
      const retry = await submit('student1', 'k1');
      expect(retry.statusCode).toBe(202);
      expect(retry.json<{ submissionId: string }>().submissionId).toBe(
        first.json<{ submissionId: string }>().submissionId
      );
      expect(store.getQueueMetrics().depth).toBe(0);
      expect(store.listSubmissionsByLab(labId)).toHaveLength(1);
    });

    it('keeps keys apart per student and per lab', async () => {
      await submit('student1', 'same-key');
      const other = await submit('student2', 'same-key');
      expect(other.headers['idempotent-replayed']).toBeUndefined();
      expect(store.listSubmissionsByLab(labId)).toHaveLength(2);
    });

    it('makes a new submission for a new key, and for no key at all', async () => {
      await submit('student1', 'a');
      await submit('student1', 'b');
      await submit('student1');
      await submit('student1');
      expect(
        store.listSubmissionsByLab(labId, store.getUserByUsername('student1')?.userId)
      ).toHaveLength(4);
    });

    it('refuses a key that is empty, too long or not visible ASCII, and stores nothing', async () => {
      for (const key of ['', 'x'.repeat(129), 'has space', 'tiếng-việt']) {
        expectProblem(await submit('student1', key), 400, 'invalid-request');
      }
      expect(store.listSubmissionsByLab(labId)).toHaveLength(0);
    });

    it('checks the lab before the key, so a key never reveals another class', async () => {
      const res = await call(
        'POST',
        `/labs/${classBLabId}/submissions`,
        'student1',
        { sourceCode: SOURCE },
        { 'idempotency-key': 'k' }
      );
      expectProblem(res, 404, 'lab-not-found');
    });
  });

  describe('GET /labs/{labId}/stats', () => {
    it('counts submissions, students, verdicts and model calls for the TA of the class', async () => {
      await submit('student1', 'k1');
      await submit('student1', 'k1');
      await submit('student1', 'k2');
      await submit('student2', 'k1');
      await processNextJob({ store, judgeCpp: acceptAll, checkConstraints: modelSaysPass });

      const res = await call('GET', `/labs/${labId.toUpperCase()}/stats`, 'ta1');
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = res.json<LabStatsDto>();
      expect(body.labId).toBe(labId);
      expect(Number.isNaN(Date.parse(body.generatedAt))).toBe(false);
      expect(body.submissions).toEqual({ total: 3, queued: 2, judging: 0, judged: 1, error: 0 });
      expect(body.students).toEqual({ withSubmissions: 2, withMoreThanOne: 1 });
      expect(body.verdicts).toEqual({ pass: 1, violation: 0, unsure: 1 });
      expect(body.model.calls).toBe(2);
      expect(body.model.failedCalls).toBe(1);
      expect(body.model.submissions).toBe(1);
      expect(body.model.costUsd).toBeCloseTo(0.003, 10);
    });

    it('gives zeros for a lab with no submissions', async () => {
      const body = (await call('GET', `/labs/${labId}/stats`, 'ta1')).json<LabStatsDto>();
      expect(body.submissions.total).toBe(0);
      expect(body.model).toEqual({ calls: 0, failedCalls: 0, submissions: 0, costUsd: 0 });
    });

    it('refuses students and admins, the TA of another class, bad ids and no token', async () => {
      expectProblem(await call('GET', `/labs/${labId}/stats`, 'student1'), 403, 'role-forbidden');
      expectProblem(await call('GET', `/labs/${labId}/stats`, 'admin'), 403, 'role-forbidden');
      expectProblem(await call('GET', `/labs/${labId}/stats`, 'ta2'), 404, 'lab-not-found');
      expectProblem(await call('GET', `/labs/${randomUUID()}/stats`, 'ta1'), 404, 'lab-not-found');
      expectProblem(await call('GET', '/labs/not-a-uuid/stats', 'ta1'), 400, 'invalid-lab-id');
      expectProblem(await call('GET', `/labs/${labId}/stats`), 401, 'unauthenticated');
    });
  });

  describe('load-test accounts', () => {
    it('puts the TA and every student in their own class, with working passwords', async () => {
      const accounts = createLoadAccounts(store, 3);
      expect(accounts.taUsername).toBe(LOAD_TA);
      expect(accounts.studentUsernames).toEqual([
        'load-student-01',
        'load-student-02',
        'load-student-03'
      ]);
      expect(accounts.taPassword).not.toBe(accounts.studentPassword);
      const logins = [
        [accounts.taUsername, accounts.taPassword],
        ...accounts.studentUsernames.map((u) => [u, accounts.studentPassword])
      ];
      for (const [username, password] of logins) {
        const res = await call('POST', '/auth/login', undefined, { username, password });
        expect(res.statusCode).toBe(200);
        const classes = await app.inject({
          method: 'GET',
          url: '/classes',
          headers: { authorization: `Bearer ${res.json<{ token: string }>().token}` }
        });
        expect(classes.json<{ classes: { name: string }[] }>().classes.map((c) => c.name)).toEqual([
          LOAD_CLASS
        ]);
      }
    });

    it('sets new passwords when run again, so the old ones stop working', async () => {
      const first = createLoadAccounts(store, 1);
      const second = createLoadAccounts(store, 1);
      expect(second.studentPassword).not.toBe(first.studentPassword);
      const old = await call('POST', '/auth/login', undefined, {
        username: 'load-student-01',
        password: first.studentPassword
      });
      expect(old.statusCode).toBe(401);
    });
  });
});
