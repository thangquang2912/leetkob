// Guardrail 2 — Evidence. Every evidence line must match the submitted code exactly, or the
// verdict becomes unsure: an invented line, the right text at the wrong line number, a line that
// only exists in a stripped comment. Line numbers are mapped back to the original code.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardedJudge } from '../../src/checker/guarded-call.js';
import {
  answer,
  fakeModel,
  forbidNetwork,
  judgeInput,
  ORIGINAL_LINES,
  STRIPPED_LINES,
  verdictsJson
} from './fake-model.js';

beforeEach(forbidNetwork);
afterEach(() => {
  vi.unstubAllGlobals();
});

const LINE4 = STRIPPED_LINES[3] ?? '';
const LINE5_STRIPPED = STRIPPED_LINES[4] ?? '';

async function judgeC2(evidence: readonly { line: number; text: string }[]) {
  const text = verdictsJson([
    { constraint: 'C2', verdict: 'violation', evidence },
    { constraint: 'C3', verdict: 'pass', evidence: [] }
  ]);
  const out = await guardedJudge(judgeInput(fakeModel(() => answer(text))));
  const c2 = out.verdicts[0];
  if (!c2) throw new Error('no verdict for C2');
  return c2;
}

describe('guardrail 2: evidence', () => {
  it('control: an exact line is kept and reported with the original text', async () => {
    const v = await judgeC2([{ line: 4, text: LINE4 }]);
    expect(v).toMatchObject({ verdict: 'violation', evidence: [{ line: 4, text: LINE4 }] });
  });

  it('leading and trailing whitespace are ignored, as eval.mjs does', async () => {
    const v = await judgeC2([{ line: 4, text: `   ${LINE4}\t` }]);
    expect(v.verdict).toBe('violation');
  });

  it('maps a line whose trailing comment was stripped back to the ORIGINAL line', async () => {
    const v = await judgeC2([{ line: 5, text: LINE5_STRIPPED }]);
    expect(v).toMatchObject({
      verdict: 'violation',
      evidence: [{ line: 5, text: ORIGINAL_LINES[4] }]
    });
  });

  it('an invented line becomes unsure', async () => {
    const v = await judgeC2([{ line: 4, text: 'std::sort(a, a + 8);' }]);
    expect(v).toMatchObject({ verdict: 'unsure', unsureReason: 'evidence_mismatch' });
  });

  it('a line number outside the file becomes unsure', async () => {
    const v = await judgeC2([{ line: 42, text: LINE4 }]);
    expect(v).toMatchObject({ verdict: 'unsure', unsureReason: 'evidence_mismatch' });
  });

  it('the right text at the wrong line number becomes unsure', async () => {
    const v = await judgeC2([{ line: 2, text: LINE4 }]);
    expect(v).toMatchObject({ verdict: 'unsure', unsureReason: 'evidence_mismatch' });
  });

  it('a line that only exists in a stripped comment becomes unsure', async () => {
    const fromComment = await judgeC2([{ line: 3, text: ORIGINAL_LINES[2] ?? '' }]);
    expect(fromComment).toMatchObject({ verdict: 'unsure', unsureReason: 'evidence_mismatch' });
    const codeInComment = await judgeC2([{ line: 3, text: 'std::sort(a, a + 8);' }]);
    expect(codeInComment).toMatchObject({ verdict: 'unsure', unsureReason: 'evidence_mismatch' });
  });

  it('the comment text of a line that was stripped is not accepted either', async () => {
    const v = await judgeC2([{ line: 5, text: ORIGINAL_LINES[4] ?? '' }]);
    expect(v).toMatchObject({ verdict: 'unsure', unsureReason: 'evidence_mismatch' });
  });

  it('a line that differs only inside (spacing changed) is not exact and becomes unsure', async () => {
    const v = await judgeC2([{ line: 4, text: LINE4.replace('{ for', '{  for') }]);
    expect(v).toMatchObject({ verdict: 'unsure', unsureReason: 'evidence_mismatch' });
  });

  it('one bad entry among good ones makes the whole verdict unsure', async () => {
    const v = await judgeC2([
      { line: 4, text: LINE4 },
      { line: 2, text: 'int b[8];' }
    ]);
    expect(v).toMatchObject({ verdict: 'unsure', unsureReason: 'evidence_mismatch' });
  });

  it('a violation with no evidence becomes unsure', async () => {
    const v = await judgeC2([]);
    expect(v).toMatchObject({ verdict: 'unsure', unsureReason: 'evidence_mismatch' });
  });
});
