import { useEffect, useState } from 'react';
import type { ReviewQueueItemDto } from '../types/api';
import { resolveSelection, type QueueSelection } from '../utils/reviewQueue';
import {
  pillClassForVerdict,
  ReviewItemCard,
  type DecideHandler,
  type ReviewDraft
} from './ReviewItemCard';

interface ReviewQueuePanelProps {
  readonly items: readonly ReviewQueueItemDto[];
  /** All pending items in the lab; `items` is only the first page. */
  readonly total: number;
  readonly onDecide: DecideHandler;
}

function newDraft(item: ReviewQueueItemDto): ReviewDraft {
  return { lines: new Map((item.evidence ?? []).map((ev) => [ev.line, ev.text])), note: '' };
}

/** Pending items on the left, the one being reviewed on the right. */
export function ReviewQueuePanel({ items, total, onDecide }: ReviewQueuePanelProps) {
  const [selected, setSelected] = useState<QueueSelection | null>(null);
  // Kept here, not in the card, so that looking at another item does not lose unsent work.
  const [drafts, setDrafts] = useState<ReadonlyMap<string, ReviewDraft>>(new Map());

  const current = resolveSelection(
    items.map((item) => item.reviewId),
    selected
  );
  const currentId = current?.reviewId;
  const currentIndex = current?.index;

  // Remember the item that is on screen, or the next reload could move the TA to another one.
  useEffect(() => {
    if (currentId !== undefined && currentIndex !== undefined) {
      setSelected({ reviewId: currentId, index: currentIndex });
    }
  }, [currentId, currentIndex]);

  const item = currentIndex === undefined ? undefined : items[currentIndex];
  if (!item) {
    return <p className="muted">Queue is empty. All flagged items have been reviewed.</p>;
  }

  return (
    <div className="review-split">
      <ul className="review-list" aria-label="Pending review items">
        {items.map((entry, index) => (
          <li key={entry.reviewId}>
            <button
              type="button"
              className="review-list-item"
              aria-current={entry.reviewId === currentId}
              onClick={() => setSelected({ reviewId: entry.reviewId, index })}
            >
              <span className="review-list-title">
                <strong>
                  {entry.studentUsername ?? '-'} · {entry.constraintId ?? 'Constraint'}
                </strong>
                <span className={`${pillClassForVerdict(entry.verdict ?? entry.reason)} pill-xs`}>
                  {entry.verdict ?? entry.reason}
                </span>
              </span>
              <span className="muted">
                {entry.evidence?.[0] ? `Line ${entry.evidence[0].line}` : 'No evidence line'} · -
                {entry.deduction ?? 0} pts
              </span>
            </button>
          </li>
        ))}
        {total > items.length ? (
          <li className="review-list-more muted">
            Showing the first {items.length} of {total}. More appear as you decide.
          </li>
        ) : null}
      </ul>

      <ReviewItemCard
        key={item.reviewId}
        item={item}
        draft={drafts.get(item.reviewId) ?? newDraft(item)}
        onDraftChange={(draft) => setDrafts((prev) => new Map(prev).set(item.reviewId, draft))}
        onDecide={onDecide}
      />
    </div>
  );
}
