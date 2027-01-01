import { describe, expect, it } from 'vitest';
import { publishChecks, type PublishGateInput } from '../web/src/utils/publishGate.js';
import { resolveSelection } from '../web/src/utils/reviewQueue.js';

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
