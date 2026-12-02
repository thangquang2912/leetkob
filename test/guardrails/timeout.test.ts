// Guardrail 3 — Timeout. A call that runs out of time becomes unsure, and the request is aborted.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelCallResponse, ModelClient } from '../../src/checker/guarded-call.js';
import { guardedJudge } from '../../src/checker/guarded-call.js';
import { answer, fakeModel, forbidNetwork, judgeInput, verdictsJson } from './fake-model.js';

beforeEach(forbidNetwork);
afterEach(() => {
  vi.unstubAllGlobals();
});

const VALID = verdictsJson([
  { constraint: 'C2', verdict: 'pass', evidence: [] },
  { constraint: 'C3', verdict: 'pass', evidence: [] }
]);

describe('guardrail 3: timeout', () => {
  it('control: an answer inside the time limit is used', async () => {
    const out = await guardedJudge(
      judgeInput(
        fakeModel(() => answer(VALID)),
        { timeoutMs: 500 }
      )
    );
    expect(out.verdicts.map((v) => v.verdict)).toEqual(['pass', 'pass']);
    expect(out.callLog?.error).toBeUndefined();
  });

  it('a model that never answers in time: every constraint unsure, request aborted, no cost', async () => {
    let aborted = false;
    const slow = fakeModel(
      (req) =>
        new Promise<ModelCallResponse>((resolve) => {
          req.signal.addEventListener('abort', () => {
            aborted = true;
          });
          setTimeout(() => {
            resolve(answer(VALID));
          }, 5_000);
        })
    );
    const started = Date.now();
    const out = await guardedJudge(judgeInput(slow, { timeoutMs: 50 }));
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(aborted).toBe(true);
    expect(out.verdicts.map((v) => [v.verdict, v.unsureReason])).toEqual([
      ['unsure', 'timeout'],
      ['unsure', 'timeout']
    ]);
    expect(out.callLog).toMatchObject({ error: 'timeout', providerRequestId: null });
    expect(out.costUsd).toBe(0);
  });

  it('a client that rejects at once when aborted is still reported as a timeout', async () => {
    // A plain (non-async) client whose promise rejects synchronously inside the abort listener.
    const abortable: ModelClient = {
      model: 'fake-model',
      call: (req) =>
        new Promise<ModelCallResponse>((_resolve, reject) => {
          req.signal.addEventListener('abort', () => {
            reject(new Error('This operation was aborted'));
          });
        })
    };
    const out = await guardedJudge(judgeInput(abortable, { timeoutMs: 30 }));
    expect(out.verdicts.map((v) => [v.verdict, v.unsureReason])).toEqual([
      ['unsure', 'timeout'],
      ['unsure', 'timeout']
    ]);
  });
});
