// Shared fake model for the guardrail tests. No guardrail test may reach the network: every test
// file stubs fetch to throw, and the model is this in-memory fake.

import { vi } from 'vitest';
import type {
  GuardedJudgeInput,
  ModelCallRequest,
  ModelCallResponse,
  ModelClient
} from '../../src/checker/guarded-call.js';

export interface FakeModel extends ModelClient {
  readonly calls: ModelCallRequest[];
}

export function fakeModel(
  respond: (req: ModelCallRequest) => Promise<ModelCallResponse> | ModelCallResponse
): FakeModel {
  const calls: ModelCallRequest[] = [];
  return {
    model: 'fake-model',
    calls,
    call: async (req) => {
      calls.push(req);
      return respond(req);
    }
  };
}

export function answer(text: string, costUsd = 0.0001): ModelCallResponse {
  return {
    text,
    providerRequestId: 'fake-request',
    model: 'fake-model',
    promptTokens: 100,
    outputTokens: 20,
    costUsd
  };
}

export function forbidNetwork(): void {
  vi.stubGlobal('fetch', () => {
    throw new Error('guardrail tests must not open a network connection');
  });
}

/** A small submission: line 4 holds a code line, line 3 a comment that the stripper removes. */
export const ORIGINAL_LINES = [
  '#include <cstdio>',
  'int a[8];',
  '// std::sort(a, a + 8); is what a lazy student would write',
  'void order(int n) { for (int i = 0; i + 1 < n; i++) if (a[i] > a[i + 1]) { int t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; } }',
  'int main() { order(8); }   // done'
];
export const STRIPPED_LINES = [
  '#include <cstdio>',
  'int a[8];',
  '',
  ORIGINAL_LINES[3] ?? '',
  'int main() { order(8); }'
];

export function judgeInput(
  client: ModelClient,
  overrides: Partial<GuardedJudgeInput> = {}
): GuardedJudgeInput {
  return {
    client,
    solution: 'lab/sub',
    system: 'system',
    user: 'user',
    constraintIds: ['C2', 'C3'],
    strippedLines: STRIPPED_LINES,
    originalLines: ORIGINAL_LINES,
    timeoutMs: 2_000,
    ...overrides
  };
}

export function verdictsJson(verdicts: readonly Record<string, unknown>[]): string {
  return JSON.stringify({ verdicts });
}
