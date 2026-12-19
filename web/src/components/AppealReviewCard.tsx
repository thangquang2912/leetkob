import { useState } from 'react';
import type { LabAppealDto } from '../types/api';
import { shortId } from '../utils/format';
import { AppealStatus } from './AppealStatus';
import { CodeViewer } from './CodeViewer';

export type AppealAction = 'accept' | 'reject' | 'reopen';

interface AppealReviewCardProps {
  readonly appeal: LabAppealDto;
  /** Resolves to true when the server accepted the action. */
  readonly onAction: (appealId: string, action: AppealAction, reason: string) => Promise<boolean>;
}

export function AppealReviewCard({ appeal, onAction }: AppealReviewCardProps) {
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);

  const run = async (action: AppealAction) => {
    setSending(true);
    const done = await onAction(appeal.appealId, action, reason);
    if (done) setReason('');
    setSending(false);
  };

  const disabled = sending || reason.trim() === '';

  return (
    <div className="item-card stack-sm">
      <div className="row-between">
        <strong>
          {appeal.constraintId}: {appeal.constraintText}
        </strong>
        <span className="row-gap">
          <span className={`pill ${appeal.status === 'accepted' ? 'pill-pass' : 'pill-violation'}`}>
            {appeal.status === 'accepted'
              ? `Deduction of ${appeal.deduction} pts waived`
              : `Deduction: -${appeal.deduction} pts`}
          </span>
          {appeal.finalScore !== null ? (
            <span className="pill pill-published">Score: {appeal.finalScore} / 10</span>
          ) : null}
        </span>
      </div>
      <div className="row-gap muted">
        <span>Student: {appeal.studentUsername}</span>
        <span>·</span>
        <span className="mono-chip" title={appeal.submissionId}>
          {shortId(appeal.submissionId)}
        </span>
      </div>
      {appeal.taNote ? <div className="muted">TA note: {appeal.taNote}</div> : null}

      <AppealStatus appeal={appeal} />
      <CodeViewer
        sourceCode={appeal.sourceCode}
        selectedLines={new Map(appeal.evidence.map((e) => [e.line, e.text]))}
      />

      {appeal.status === 'accepted' ? null : (
        <div className="row-gap">
          <input
            type="text"
            value={reason}
            maxLength={2000}
            onChange={(e) => {
              setReason(e.target.value);
            }}
            aria-label="Reason"
            placeholder="Reason (required, the student will see it)"
            style={{ flex: 1 }}
          />
          {appeal.status === 'open' ? (
            <>
              <button
                type="button"
                className="btn btn-ok btn-sm"
                disabled={disabled}
                onClick={() => {
                  void run('accept');
                }}
              >
                Accept
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={disabled}
                onClick={() => {
                  void run('reject');
                }}
              >
                Reject
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={disabled}
              onClick={() => {
                void run('reopen');
              }}
            >
              Reopen
            </button>
          )}
        </div>
      )}
    </div>
  );
}
