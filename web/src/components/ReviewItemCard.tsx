import { useState } from 'react';
import type { EvidenceLineDto, ReviewQueueItemDto } from '../types/api';
import { formatDateTime, shortId } from '../utils/format';
import { CodeViewer } from './CodeViewer';

interface ReviewItemCardProps {
  readonly item: ReviewQueueItemDto;
  readonly onDecide: (
    reviewId: string,
    verdict: 'pass' | 'violation',
    evidence: readonly EvidenceLineDto[],
    note: string
  ) => Promise<void>;
}

export function pillClassForVerdict(verdict: string): string {
  if (verdict === 'AC' || verdict === 'pass') return 'pill pill-pass';
  if (verdict === 'violation' || verdict === 'WA' || verdict === 'CE' || verdict === 'RE') {
    return 'pill pill-violation';
  }
  return 'pill pill-unsure';
}

export function ReviewItemCard({ item, onDecide }: ReviewItemCardProps) {
  const [selectedLines, setSelectedLines] = useState<Map<number, string>>(() => {
    const initial = new Map<number, string>();
    for (const ev of item.evidence ?? []) {
      initial.set(ev.line, ev.text);
    }
    return initial;
  });
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const toggleLine = (lineNumber: number, lineText: string) => {
    setSelectedLines((prev) => {
      const next = new Map(prev);
      if (next.has(lineNumber)) {
        next.delete(lineNumber);
      } else {
        next.set(lineNumber, lineText);
      }
      return next;
    });
  };

  const sortedEvidence: EvidenceLineDto[] = Array.from(selectedLines.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([line, text]) => ({ line, text }));

  const handleDecision = async (verdict: 'pass' | 'violation') => {
    setSubmitting(true);
    try {
      await onDecide(item.reviewId, verdict, verdict === 'violation' ? sortedEvidence : [], note);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="item-card stack-sm">
      <div className="row-between">
        <div className="row-gap">
          <strong>{item.constraintId ?? 'Constraint'}</strong>
          <span className={pillClassForVerdict(item.verdict ?? item.reason)}>
            {item.verdict ?? item.reason}
          </span>
          <span className="pill">queue: {item.reason}</span>
          {item.decidedBy ? <span className="pill">by: {item.decidedBy}</span> : null}
          {item.unsureReason ? (
            <span className="pill pill-unsure" title={item.unsureReason}>
              {item.unsureReason === 'cost_cap'
                ? 'unsure: lab cost cap reached, model not called'
                : `unsure: ${item.unsureReason}`}
            </span>
          ) : null}
        </div>
        <span className="pill pill-violation">Deduction: -{item.deduction ?? 0} pts</span>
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

      {item.constraintText ? <div>{item.constraintText}</div> : null}
      {item.modelReason ? <div className="muted">Reason: {item.modelReason}</div> : null}

      {sortedEvidence.length === 0 ? (
        <div className="muted">Evidence lines: click code lines below to attach</div>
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
          selectedLines={selectedLines}
          onToggleLine={toggleLine}
        />
      ) : null}

      <div className="row-gap">
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional TA note..."
          style={{ flex: 1 }}
        />
        <button
          type="button"
          className="btn btn-ok btn-sm"
          disabled={submitting}
          onClick={() => {
            void handleDecision('pass');
          }}
        >
          Mark Pass
        </button>
        <button
          type="button"
          className="btn btn-danger btn-sm"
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
