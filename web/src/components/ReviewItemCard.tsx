import { useState } from 'react';
import type { EvidenceLineDto, ReviewQueueItemDto } from '../types/api';
import { formatDateTime, shortId } from '../utils/format';
import { decidedByLabel, unsureReasonLabel } from '../utils/verdictLabels';
import { CodeViewer } from './CodeViewer';

/** What the TA has picked and typed for an item but not sent yet. */
export interface ReviewDraft {
  readonly lines: ReadonlyMap<number, string>;
  readonly note: string;
}

export type DecideHandler = (
  reviewId: string,
  verdict: 'pass' | 'violation',
  evidence: readonly EvidenceLineDto[],
  note: string
) => Promise<void>;

interface ReviewItemCardProps {
  readonly item: ReviewQueueItemDto;
  readonly draft: ReviewDraft;
  readonly onDraftChange: (draft: ReviewDraft) => void;
  readonly onDecide: DecideHandler;
}

export function pillClassForVerdict(verdict: string): string {
  if (verdict === 'AC' || verdict === 'pass') return 'pill pill-pass';
  if (verdict === 'violation' || verdict === 'WA' || verdict === 'CE' || verdict === 'RE') {
    return 'pill pill-violation';
  }
  return 'pill pill-unsure';
}

export function ReviewItemCard({ item, draft, onDraftChange, onDecide }: ReviewItemCardProps) {
  const [submitting, setSubmitting] = useState(false);

  const toggleLine = (lineNumber: number, lineText: string) => {
    const lines = new Map(draft.lines);
    if (!lines.delete(lineNumber)) {
      lines.set(lineNumber, lineText);
    }
    onDraftChange({ ...draft, lines });
  };

  const sortedEvidence: EvidenceLineDto[] = Array.from(draft.lines.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([line, text]) => ({ line, text }));

  const handleDecision = async (verdict: 'pass' | 'violation') => {
    setSubmitting(true);
    try {
      await onDecide(
        item.reviewId,
        verdict,
        verdict === 'violation' ? sortedEvidence : [],
        draft.note
      );
    } finally {
      setSubmitting(false);
    }
  };

  const foundBy = decidedByLabel(item.decidedBy);

  return (
    <div className="review-detail">
      <div className="review-detail-body stack-sm">
        <div className="row-between">
          <h3 className="review-constraint">
            {item.constraintId ?? 'Constraint'}: {item.constraintText}
          </h3>
          <span className="pill pill-violation">Deduction: -{item.deduction ?? 0} pts</span>
        </div>

        <div className="row-gap">
          <span className={pillClassForVerdict(item.verdict ?? item.reason)}>
            {item.verdict ?? item.reason}
          </span>
          {item.reason === 'sampled_pass' ? <span className="pill">random pass sample</span> : null}
          {foundBy ? <span className="pill">checked by {foundBy}</span> : null}
          {item.unsureReason ? (
            <span className="pill pill-unsure" title={item.unsureReason}>
              {unsureReasonLabel(item.unsureReason)}
            </span>
          ) : null}
        </div>

        <div className="row-gap muted">
          <span>Student: {item.studentUsername ?? '-'}</span>
          <span>·</span>
          <span className="mono-chip" title={item.submissionId}>
            {shortId(item.submissionId)}
          </span>
          <span>·</span>
          <span>Queued {formatDateTime(item.queuedAt)}</span>
        </div>

        {item.modelReason ? <div className="muted">Reason: {item.modelReason}</div> : null}

        {sortedEvidence.length === 0 ? (
          <div className="muted">
            No evidence lines yet. Click code lines below: a violation needs at least one.
          </div>
        ) : (
          <div className="evidence-list">
            {sortedEvidence.map((ev) => (
              <span key={ev.line} className="evidence-chip" title={ev.text}>
                L{ev.line}: {ev.text.trim()}
              </span>
            ))}
          </div>
        )}

        {item.sourceCode !== undefined ? (
          <CodeViewer
            sourceCode={item.sourceCode}
            selectedLines={draft.lines}
            onToggleLine={toggleLine}
          />
        ) : null}
      </div>

      <div className="review-decision">
        <input
          type="text"
          value={draft.note}
          onChange={(e) => onDraftChange({ ...draft, note: e.target.value })}
          placeholder="Optional TA note..."
          aria-label="TA note"
        />
        <button
          type="button"
          className="btn btn-ok"
          disabled={submitting}
          onClick={() => {
            void handleDecision('pass');
          }}
        >
          Mark Pass
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={submitting}
          onClick={() => {
            void handleDecision('violation');
          }}
        >
          Confirm Violation
        </button>
      </div>
    </div>
  );
}
