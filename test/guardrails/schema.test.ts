// Guardrail 1 — Schema. Output that does not match the schema becomes unsure: invalid JSON, JSON
// inside a code fence or after prose, an unknown verdict, a missing or duplicate constraint.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

async function judge(text: string) {
  return guardedJudge(judgeInput(fakeModel(() => answer(text))));
}

function reasons(out: Awaited<ReturnType<typeof judge>>): [string, string | undefined][] {
  return out.verdicts.map((v) => [v.verdict, v.unsureReason]);
}

const ALL_SCHEMA_INVALID = [
  ['unsure', 'schema_invalid'],
  ['unsure', 'schema_invalid']
];

describe('guardrail 1: schema', () => {
  it('control: a well-formed answer is accepted as it is', async () => {
    expect(reasons(await judge(VALID))).toEqual([
      ['pass', undefined],
      ['pass', undefined]
    ]);
  });

  it('invalid JSON becomes unsure', async () => {
    expect(reasons(await judge('{"verdicts": [ {"constraint": "C2", '))).toEqual(
      ALL_SCHEMA_INVALID
    );
  });

  it('JSON inside a Markdown code fence becomes unsure', async () => {
    expect(reasons(await judge('```json\n' + VALID + '\n```'))).toEqual(ALL_SCHEMA_INVALID);
    expect(reasons(await judge('```\n' + VALID + '\n```'))).toEqual(ALL_SCHEMA_INVALID);
  });

  it('JSON after prose becomes unsure', async () => {
    expect(reasons(await judge('Here is my verdict:\n' + VALID))).toEqual(ALL_SCHEMA_INVALID);
  });

  it('an unknown verdict becomes unsure', async () => {
    const out = await judge(
      verdictsJson([
        { constraint: 'C2', verdict: 'fail', evidence: [] },
        { constraint: 'C3', verdict: 'pass', evidence: [] }
      ])
    );
    expect(reasons(out)).toEqual(ALL_SCHEMA_INVALID);
  });

  it('a missing constraint becomes unsure; the answered one stands', async () => {
    const out = await judge(verdictsJson([{ constraint: 'C3', verdict: 'pass', evidence: [] }]));
    expect(reasons(out)).toEqual([
      ['unsure', 'schema_invalid'],
      ['pass', undefined]
    ]);
  });

  it('a duplicate constraint becomes unsure', async () => {
    const out = await judge(
      verdictsJson([
        { constraint: 'C2', verdict: 'pass', evidence: [] },
        { constraint: 'C2', verdict: 'violation', evidence: [] },
        { constraint: 'C3', verdict: 'pass', evidence: [] }
      ])
    );
    expect(reasons(out)).toEqual(ALL_SCHEMA_INVALID);
  });

  it('a constraint that was never sent becomes unsure', async () => {
    const out = await judge(
      verdictsJson([
        { constraint: 'C2', verdict: 'pass', evidence: [] },
        { constraint: 'C3', verdict: 'pass', evidence: [] },
        { constraint: 'C9', verdict: 'violation', evidence: [] }
      ])
    );
    expect(reasons(out)).toEqual(ALL_SCHEMA_INVALID);
  });
});
