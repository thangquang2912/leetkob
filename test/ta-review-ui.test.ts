import { describe, expect, it } from 'vitest';
import type { UnsureReason } from '../src/contracts.js';
import { publishChecks, type PublishGateInput } from '../web/src/utils/publishGate.js';
import { resolveSelection } from '../web/src/utils/reviewQueue.js';
import { unsureReasonLabel, verdictSummary } from '../web/src/utils/verdictLabels.js';

const NOW = Date.parse('2027-01-02T10:00:00.000Z');

function states(overrides: Partial<PublishGateInput>): Record<string, string> {
  const checks = publishChecks({
    deadline: null,
    nowMs: NOW,
    submissions: [{ status: 'judged', counted: true }],
    pendingReviews: 0,
    ...overrides
  });
  return Object.fromEntries(checks.map((c) => [c.id, c.state]));
}

describe('Publish checks shown to the TA', () => {
  it('never shows the random pass sample as done, because the server draws it on Publish', () => {
    expect(states({})).toEqual({
      deadline: 'done',
      judging: 'done',
      reviews: 'done',
      sample: 'info'
    });
  });

  it('waits until the deadline is over, including the deadline itself like the server', () => {
    expect(states({ deadline: '2027-01-02T10:00:01.000Z' })['deadline']).toBe('wait');
    expect(states({ deadline: '2027-01-02T10:00:00.000Z' })['deadline']).toBe('wait');
    expect(states({ deadline: '2027-01-02T09:59:59.000Z' })['deadline']).toBe('done');
  });

  it('waits for queued and judging submissions, but only the ones that are marked', () => {
    expect(states({ submissions: [{ status: 'queued', counted: true }] })['judging']).toBe('wait');
    expect(states({ submissions: [{ status: 'judging', counted: true }] })['judging']).toBe('wait');
    expect(states({ submissions: [{ status: 'judging', counted: false }] })['judging']).toBe(
      'done'
    );
    expect(states({ submissions: [{ status: 'error', counted: true }] })['judging']).toBe('done');
  });

  it('waits while review items are pending', () => {
    expect(states({ pendingReviews: 2 })['reviews']).toBe('wait');
  });
});

describe('Selected review item', () => {
  it('starts on the first item and has none when the queue is empty', () => {
    expect(resolveSelection(['a', 'b'], null)).toEqual({ reviewId: 'a', index: 0 });
    expect(resolveSelection([], { reviewId: 'a', index: 0 })).toBeNull();
  });

  it('stays on the same item when the queue changes around it', () => {
    expect(resolveSelection(['b', 'c', 'd'], { reviewId: 'c', index: 2 })).toEqual({
      reviewId: 'c',
      index: 1
    });
  });

  it('moves to the next item after a decision, and to the last one at the end', () => {
    expect(resolveSelection(['a', 'c'], { reviewId: 'b', index: 1 })).toEqual({
      reviewId: 'c',
      index: 1
    });
    expect(resolveSelection(['a', 'b'], { reviewId: 'c', index: 2 })).toEqual({
      reviewId: 'b',
      index: 1
    });
  });
});

describe('Verdict labels shown to the TA', () => {
  const verdict = { constraintId: 'C1', verdict: 'violation', deduction: 3 };

  it('says who found a violation and what it costs', () => {
    expect(verdictSummary({ ...verdict, decidedBy: 'hard_rule' })).toBe(
      'C1: violation (-3) · code rule'
    );
  });

  it('shows no deduction on a pass', () => {
    expect(verdictSummary({ ...verdict, verdict: 'pass', decidedBy: 'model' })).toBe(
      'C1: pass · AI'
    );
  });

  it('names nobody when a guardrail stopped the AI', () => {
    expect(verdictSummary({ ...verdict, verdict: 'unsure', decidedBy: 'limit' })).toBe(
      'C1: unsure (-3)'
    );
  });

  it('has a label for every unsure reason, and keeps an unknown one visible', () => {
    const reasons: readonly UnsureReason[] = [
      'model_unsure',
      'schema_invalid',
      'timeout',
      'evidence_mismatch',
      'cost_cap',
      'model_off'
    ];
    for (const reason of reasons) expect(unsureReasonLabel(reason)).not.toBe(reason);
    expect(unsureReasonLabel('new_reason')).toBe('new_reason');
  });
});
