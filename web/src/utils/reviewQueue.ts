/** The item the TA is on. `index` is where it was, to find its neighbour once it is decided. */
export interface QueueSelection {
  readonly reviewId: string;
  readonly index: number;
}

/**
 * Keeps the TA on the same item when the queue reloads. When that item is gone (decided here or by
 * another TA), the one that took its place is next; after the last item, the new last one.
 */
export function resolveSelection(
  reviewIds: readonly string[],
  selected: QueueSelection | null
): QueueSelection | null {
  const found = selected ? reviewIds.indexOf(selected.reviewId) : -1;
  const index = found >= 0 ? found : Math.min(selected?.index ?? 0, reviewIds.length - 1);
  const reviewId = reviewIds[index];
  return reviewId === undefined ? null : { reviewId, index };
}
