import { describe, expect, it } from 'vitest';
import { resolveSelection } from '../web/src/utils/reviewQueue.js';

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
