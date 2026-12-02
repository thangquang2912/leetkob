// Guardrail 4 — Cost cap per lab. When the cap is reached, the remaining constraints become unsure,
// and the TA sees why: the reason reaches the TA's review queue through the API.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { createConstraintChecker } from '../../src/checker/pipeline.js';
import { seedTestAccounts, type SeededAccountsSummary } from '../../src/cli/seed-accounts.js';
import type { SandboxJudgeFn } from '../../src/contracts.js';
import { SqliteStore } from '../../src/db/sqlite-store.js';
import { processNextJob } from '../../src/queue/worker-loop.js';
import type { ReviewQueuePageDto } from '../../src/types.js';
import { answer, fakeModel, forbidNetwork, verdictsJson } from './fake-model.js';

const PASSWORD = 'test-password-2026';
const COST_PER_CALL = 0.6;
const LAB_CAP = 1.0;

const acceptAll: SandboxJudgeFn = () =>
  Promise.resolve({ verdict: 'AC', testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 1 }] });

interface ReviewItem {
  readonly submissionId: string;
  readonly constraintId?: string;
  readonly verdict?: string;
  readonly decidedBy?: string;
  readonly unsureReason?: string | null;
  readonly modelReason?: string | null;
}

describe('guardrail 4: cost cap per lab', () => {
  let tempDir: string;
  let store: SqliteStore;
  let app: FastifyInstance;
  let seeded: SeededAccountsSummary;

  beforeEach(() => {
    forbidNetwork();
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-costcap-'));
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

  it('stops calling the model once the lab reaches its cap and tells the TA why', async () => {
    const ta = await login('ta1');
    const student = await login('student1');

    const created = await app.inject({
      method: 'POST',
      url: '/labs',
      headers: { authorization: `Bearer ${ta}` },
      payload: {
        classId: seeded.classAId,
        title: 'Cost cap lab',
        statement: 'Read n integers and print them sorted.',
        tests: [{ testIndex: 1, input: '1\n1\n', expectedOutput: '1\n' }],
        constraints: [
          { id: 'C1', text: 'Do not call a library sort function: `std::sort`.', deduction: 3 },
          { id: 'C2', text: 'Sort with a merge sort you wrote yourself.', deduction: 4 }
        ]
      }
    });
    expect(created.statusCode).toBe(201);
    const labId = created.json<{ labId: string }>().labId;

    const submissionIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({
        method: 'POST',
        url: `/labs/${labId}/submissions`,
        headers: { authorization: `Bearer ${student}` },
        payload: { sourceCode: `int a[4];\nint main() { return ${String(i)}; }\n` }
      });
      expect(res.statusCode).toBe(202);
      submissionIds.push(res.json<{ submissionId: string }>().submissionId);
    }

    const model = fakeModel(() =>
      answer(verdictsJson([{ constraint: 'C2', verdict: 'pass', evidence: [] }]), COST_PER_CALL)
    );
    const checkConstraints = await createConstraintChecker({ client: model, timeoutMs: 2_000 });
    for (let i = 0; i < 3; i++) {
      await processNextJob({
        store,
        judgeCpp: acceptAll,
        checkConstraints,
        labCostCapUsd: LAB_CAP,
        randomFn: () => 0.99
      });
    }

    // $0 and $0.60 were below the $1.00 cap; after $1.20 the third submission gets no model call.
    expect(model.calls).toHaveLength(2);

    const queue = await app.inject({
      method: 'GET',
      url: `/labs/${labId}/review-queue?pageSize=100`,
      headers: { authorization: `Bearer ${ta}` }
    });
    expect(queue.statusCode).toBe(200);
    const items = queue.json<ReviewQueuePageDto>().items as readonly ReviewItem[];
    const capped = items.find(
      (it) => it.submissionId === submissionIds[2] && it.constraintId === 'C2'
    );
    expect(capped).toMatchObject({ verdict: 'unsure', unsureReason: 'cost_cap' });
    expect(capped?.modelReason).toMatch(/cost cap reached/i);
    expect(capped?.modelReason).toContain('$1.20');
    expect(capped?.modelReason).toContain('$1.00');

    // The ban-list constraint of the capped submission is still decided by the hard rule.
    const verdicts = store.listConstraintVerdictsBySubmission(submissionIds[2] ?? '');
    expect(verdicts.find((v) => v.constraintId === 'C1')).toMatchObject({
      verdict: 'pass',
      decidedBy: 'hard_rule'
    });
  });
});
