// Human gate — the random 10% of pass verdicts. Every violation and every unsure is queued for the
// TA by the worker; the server draws ceil(10%) of the pass verdicts at random (not the first ones)
// when the TA presses Publish, and Publish is refused until those are reviewed too.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { seedTestAccounts, type SeededAccountsSummary } from '../../src/cli/seed-accounts.js';
import type { ConstraintCheckerFn, SandboxJudgeFn } from '../../src/contracts.js';
import { SqliteStore } from '../../src/db/sqlite-store.js';
import type { ProblemDetails } from '../../src/errors.js';
import { pickRandomSample, sampleSize } from '../../src/queue/pass-sample.js';
import { processNextJob } from '../../src/queue/worker-loop.js';
import type { ReviewQueuePageDto } from '../../src/types.js';
import { seededRandom } from '../../src/utils/seeded-random.js';
import { hashPassword } from '../../src/utils/auth.js';

describe('sample size: 10% of the pass verdicts, rounded up', () => {
  it.each([
    [0, 0],
    [1, 1],
    [9, 1],
    [10, 1],
    [11, 2],
    [25, 3],
    [30, 3],
    [70, 7],
    [80, 8],
    [101, 11]
  ])('%i passes -> %i sampled', (passes, expected) => {
    expect(sampleSize(passes, 0.1)).toBe(expected);
  });
});

describe('pickRandomSample: uniform, seeded, never "the first ones"', () => {
  const items = Array.from({ length: 25 }, (_, i) => i);

  it('draws exactly k distinct items, and the same ones for the same seed', () => {
    const a = pickRandomSample(items, 3, seededRandom(42));
    const b = pickRandomSample(items, 3, seededRandom(42));
    expect(a).toHaveLength(3);
    expect(new Set(a).size).toBe(3);
    expect(a).toEqual(b);
    expect(a).not.toEqual([0, 1, 2]);
  });

  it('gives every item about the same chance over many seeds (first item is not favoured)', () => {
    const hits = new Array<number>(items.length).fill(0);
    const runs = 4_000;
    for (let seed = 1; seed <= runs; seed++) {
      for (const i of pickRandomSample(items, 3, seededRandom(seed))) hits[i] = (hits[i] ?? 0) + 1;
    }
    const expected = (runs * 3) / items.length; // 480
    for (const h of hits) {
      expect(h).toBeGreaterThan(expected * 0.75);
      expect(h).toBeLessThan(expected * 1.25);
    }
  });
});

const PASSWORD = 'test-password-2026';
const SEED = 20261202;
const acceptAll: SandboxJudgeFn = () =>
  Promise.resolve({ verdict: 'AC', testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 1 }] });

interface QueueItem {
  readonly reviewId: string;
  readonly submissionId: string;
  readonly constraintId?: string;
  readonly reason: string;
}

describe('the server draws the sample at Publish (fixed seed, through the API)', () => {
  let tempDir: string;
  let store: SqliteStore;
  let app: FastifyInstance;
  let seeded: SeededAccountsSummary;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-sample-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));
    seeded = seedTestAccounts(store, PASSWORD);
    app = buildApp({
      store,
      verifyToken: (token) => store.getPrincipalByToken(token),
      passSample: { rate: 0.1, random: seededRandom(SEED) }
    });
  });

  afterEach(async () => {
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

  async function queue(labId: string, ta: string): Promise<readonly QueueItem[]> {
    const res = await app.inject({
      method: 'GET',
      url: `/labs/${labId}/review-queue?pageSize=100`,
      headers: { authorization: `Bearer ${ta}` }
    });
    expect(res.statusCode).toBe(200);
    return res.json<ReviewQueuePageDto>().items;
  }

  it('queues every violation, then 3 random passes of 25 at Publish, and blocks until all are reviewed', async () => {
    const ta = await login('ta1');
    const created = await app.inject({
      method: 'POST',
      url: '/labs',
      headers: { authorization: `Bearer ${ta}` },
      payload: {
        classId: seeded.classAId,
        title: 'Sampling lab',
        statement: 'Print the input.',
        tests: [{ testIndex: 1, input: '1\n', expectedOutput: '1\n' }],
        constraints: [{ id: 'C2', text: 'Use recursion you wrote yourself.', deduction: 2 }]
      }
    });
    const labId = created.json<{ labId: string }>().labId;

    // 26 students submit once each (FAQ-02): the 6th is a violation, the other 25 pass.
    const passwordHash = hashPassword(PASSWORD);
    const ids: string[] = [];
    for (let i = 0; i < 26; i++) {
      const username = `sampled${String(i)}`;
      const { userId } = store.createUser({
        username,
        passwordHash,
        role: 'student',
        displayName: username
      });
      store.addClassMember(seeded.classAId, userId, 'student');
      const student = await login(username);
      const res = await app.inject({
        method: 'POST',
        url: `/labs/${labId}/submissions`,
        headers: { authorization: `Bearer ${student}` },
        payload: { sourceCode: `int main() { return ${String(i)}; }\n` }
      });
      ids.push(res.json<{ submissionId: string }>().submissionId);
    }
    const violating = ids[5];
    const checker: ConstraintCheckerFn = (req) =>
      Promise.resolve({
        verdicts: [
          req.submissionId === violating
            ? {
                constraintId: 'C2',
                verdict: 'violation',
                evidence: [{ line: 1, text: 'int main() { return 5; }' }],
                decidedBy: 'model'
              }
            : { constraintId: 'C2', verdict: 'pass', evidence: [], decidedBy: 'model' }
        ],
        callLogs: [],
        totalCostUsd: 0
      });
    for (let i = 0; i < 26; i++) {
      await processNextJob({ store, judgeCpp: acceptAll, checkConstraints: checker });
    }

    // Before Publish: only the violation is queued; the worker samples nothing.
    const before = await queue(labId, ta);
    expect(before.map((it) => [it.submissionId, it.reason])).toEqual([[violating, 'violation']]);

    // First Publish: the server draws ceil(10% of 25) = 3 passes and refuses.
    const first = await app.inject({
      method: 'POST',
      url: `/labs/${labId}/publish`,
      headers: { authorization: `Bearer ${ta}` }
    });
    expect(first.statusCode).toBe(409);
    expect(first.json<ProblemDetails>().detail).toMatch(/3 random pass verdict/);

    const afterDraw = await queue(labId, ta);
    const sampled = afterDraw.filter((it) => it.reason === 'sampled_pass');
    expect(sampled).toHaveLength(3);
    const passIds = ids.filter((id) => id !== violating); // in submission order
    const expected = pickRandomSample(passIds, 3, seededRandom(SEED));
    expect(sampled.map((it) => it.submissionId).sort()).toEqual([...expected].sort());
    expect(sampled.map((it) => it.submissionId).sort()).not.toEqual(passIds.slice(0, 3).sort());

    // Publish again without reviewing: no new draw, still refused.
    const second = await app.inject({
      method: 'POST',
      url: `/labs/${labId}/publish`,
      headers: { authorization: `Bearer ${ta}` }
    });
    expect(second.statusCode).toBe(409);
    expect(await queue(labId, ta)).toHaveLength(4);

    for (const item of afterDraw) {
      const payload =
        item.reason === 'violation'
          ? { verdict: 'violation', evidence: [{ line: 1, text: 'int main() { return 5; }' }] }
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
  });
});
