import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppealReviewCard, type AppealAction } from '../components/AppealReviewCard';
import { LabSidebar } from '../components/LabSidebar';
import { PublishGate } from '../components/PublishGate';
import { pillClassForVerdict } from '../components/ReviewItemCard';
import { ReviewQueuePanel } from '../components/ReviewQueuePanel';
import { useAuth } from '../context/AuthContext';
import { FAST_POLL_MS, IDLE_POLL_MS, usePolling } from '../hooks/usePolling';
import { decideAppeal, listLabAppeals, reopenAppeal } from '../services/appealService';
import { getLabForTa, listLabs } from '../services/labService';
import { getReviewQueue, publishLab, submitReviewDecision } from '../services/reviewQueueService';
import { listTaSubmissions } from '../services/submissionService';
import type {
  AlertState,
  EvidenceLineDto,
  LabAppealDto,
  LabSummaryDto,
  ReviewQueueItemDto,
  TaLabDetailDto,
  TaSubmissionDto
} from '../types/api';
import { formatDateTime, shortId } from '../utils/format';
import { publishChecks } from '../utils/publishGate';
import { verdictSummary } from '../utils/verdictLabels';

interface TaLabDetailPageProps {
  readonly onAlert: (alert: AlertState | null) => void;
}

type TaTab = 'queue' | 'submissions' | 'appeals' | 'spec';

export function TaLabDetailPage({ onAlert }: TaLabDetailPageProps) {
  const { token } = useAuth();
  const { labId } = useParams<{ labId: string }>();
  const navigate = useNavigate();

  const [labs, setLabs] = useState<readonly LabSummaryDto[]>([]);
  const [lab, setLab] = useState<TaLabDetailDto | null>(null);
  const [queueItems, setQueueItems] = useState<readonly ReviewQueueItemDto[]>([]);
  const [queueTotal, setQueueTotal] = useState(0);
  const [submissions, setSubmissions] = useState<readonly TaSubmissionDto[]>([]);
  const [appeals, setAppeals] = useState<readonly LabAppealDto[]>([]);
  const [tab, setTab] = useState<TaTab>('queue');
  const [copiedLink, setCopiedLink] = useState(false);

  const refreshSidebar = useCallback(async () => {
    try {
      const list = await listLabs(token);
      setLabs(list);
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to list labs'
      });
    }
  }, [token, onAlert]);

  const fetchLab = useCallback(
    async (isCurrent: () => boolean) => {
      if (!labId) return;
      const [detail, queuePage, subList, appealList] = await Promise.all([
        getLabForTa(token, labId),
        getReviewQueue(token, labId, 1, 100),
        listTaSubmissions(token, labId),
        listLabAppeals(token, labId)
      ]);
      if (!isCurrent()) return;
      setLab(detail);
      setQueueItems(queuePage.items);
      setQueueTotal(queuePage.total);
      setSubmissions(subList);
      setAppeals(appealList);
    },
    [token, labId]
  );

  const loadLabDetail = useCallback(async () => {
    if (!labId) {
      setLab(null);
      return;
    }
    try {
      await fetchLab(() => true);
    } catch (err) {
      setLab(null);
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to load lab details'
      });
    }
  }, [fetchLab, labId, onAlert]);

  // New submissions, verdicts and appeals appear without a reload.
  const hasPending = submissions.some((s) => s.status === 'queued' || s.status === 'judging');
  usePolling(fetchLab, hasPending ? FAST_POLL_MS : IDLE_POLL_MS);

  useEffect(() => {
    void refreshSidebar();
  }, [refreshSidebar]);

  useEffect(() => {
    setCopiedLink(false);
    onAlert(null);
    void loadLabDetail();
  }, [loadLabDetail, onAlert]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      onAlert({ kind: 'error', message: 'Could not copy link to clipboard.' });
    }
  };

  const handleDecision = async (
    reviewId: string,
    verdict: 'pass' | 'violation',
    evidence: readonly EvidenceLineDto[],
    note: string
  ) => {
    if (!labId) return;
    onAlert(null);
    try {
      await submitReviewDecision(token, labId, reviewId, { verdict, evidence, note });
      onAlert({
        kind: 'ok',
        message: verdict === 'violation' ? 'Violation confirmed.' : 'Review item marked as pass.'
      });
      await Promise.all([loadLabDetail(), refreshSidebar()]);
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Decision failed'
      });
    }
  };

  const handlePublish = async () => {
    if (!labId) return;
    onAlert(null);
    try {
      const res = await publishLab(token, labId);
      onAlert({ kind: 'ok', message: `Published lab (${formatDateTime(res.publishedAt)}).` });
      await Promise.all([loadLabDetail(), refreshSidebar()]);
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Publish failed'
      });
      // A refused Publish may have drawn the random pass sample: reload so the TA sees it.
      await loadLabDetail();
    }
  };

  const handleAppealAction = async (
    appealId: string,
    action: AppealAction,
    reason: string
  ): Promise<boolean> => {
    onAlert(null);
    let done = false;
    try {
      const updated =
        action === 'reopen'
          ? await reopenAppeal(token, appealId, reason)
          : await decideAppeal(token, appealId, { decision: action, reason });
      onAlert({ kind: 'ok', message: `Appeal is now ${updated.status}.` });
      done = true;
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Appeal action failed'
      });
    }
    await loadLabDetail();
    return done;
  };

  const openAppealCount = appeals.filter((a) => a.status === 'open').length;

  return (
    <section className="workspace-layout">
      <LabSidebar
        title="My Labs"
        labs={labs}
        activeLabId={labId ?? ''}
        showCreateButton
        onCreateClick={() => {
          void navigate('/ta/labs/new');
        }}
        onRefresh={() => {
          void refreshSidebar();
        }}
        onSelectLab={(id) => {
          void navigate(`/ta/labs/${id}`);
        }}
      />

      <div className="main-panel">
        {!lab ? (
          <div className="card muted">
            {labId
              ? 'Lab could not be loaded (or belongs to another class).'
              : 'Select a lab from the sidebar or click + Create Lab to begin.'}
          </div>
        ) : (
          <div className="card">
            <div className="lab-header">
              <div>
                <h2>{lab.title}</h2>
                <div className="chip-row">
                  {lab.className ? <span className="meta-chip">{lab.className}</span> : null}
                  {lab.deadline ? (
                    <span className="meta-chip">Due {formatDateTime(lab.deadline)}</span>
                  ) : null}
                </div>
              </div>
              <div className="row-gap">
                <span className={`pill ${lab.publishedAt ? 'pill-published' : 'pill-pending'}`}>
                  {lab.publishedAt
                    ? `Published · ${formatDateTime(lab.publishedAt)}`
                    : 'Unpublished'}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    void handleCopyLink();
                  }}
                >
                  {copiedLink ? 'Link copied' : 'Copy Link'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    void handlePublish();
                  }}
                >
                  Publish Marks
                </button>
              </div>
            </div>

            {lab.publishedAt ? null : (
              <PublishGate
                checks={publishChecks({
                  deadline: lab.deadline,
                  nowMs: Date.now(),
                  submissions,
                  pendingReviews: queueTotal
                })}
              />
            )}

            <div className="tabs">
              <button
                type="button"
                className={`tab-btn ${tab === 'queue' ? 'active' : ''}`}
                onClick={() => setTab('queue')}
              >
                Review Queue ({queueTotal})
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'submissions' ? 'active' : ''}`}
                onClick={() => setTab('submissions')}
              >
                All Submissions ({submissions.length})
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'appeals' ? 'active' : ''}`}
                onClick={() => setTab('appeals')}
              >
                Appeals ({openAppealCount} open)
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === 'spec' ? 'active' : ''}`}
                onClick={() => setTab('spec')}
              >
                Lab Spec &amp; Tests
              </button>
            </div>

            {tab === 'queue' ? (
              <div>
                <div className="row-between mb-sm">
                  <span className="muted">{queueTotal} pending review item(s)</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      void loadLabDetail();
                    }}
                  >
                    Refresh Queue
                  </button>
                </div>
                <ReviewQueuePanel
                  key={lab.labId}
                  items={queueItems}
                  total={queueTotal}
                  onDecide={handleDecision}
                />
              </div>
            ) : null}

            {tab === 'submissions' ? (
              <div>
                <div className="row-between mb-sm">
                  <span className="muted">Latest submissions for this lab</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      void loadLabDetail();
                    }}
                  >
                    Refresh
                  </button>
                </div>
                <div className="stack">
                  {submissions.length === 0 ? (
                    <p className="muted">No submissions yet.</p>
                  ) : (
                    submissions.map((sub) => (
                      <div key={sub.submissionId} className="item-card stack-sm">
                        <div className="row-between">
                          <div className="row-gap">
                            <strong>{sub.studentUsername}</strong>
                            <span className="pill">{sub.status}</span>
                            {sub.counted ? null : (
                              <span className="pill">Replaced by a later submission</span>
                            )}
                            {sub.judgeVerdict ? (
                              <span className={pillClassForVerdict(sub.judgeVerdict)}>
                                {sub.judgeVerdict}
                              </span>
                            ) : null}
                          </div>
                          <span className="muted row-gap">
                            <span>{formatDateTime(sub.submittedAt)}</span>
                            <span className="mono-chip" title={sub.submissionId}>
                              {shortId(sub.submissionId)}
                            </span>
                          </span>
                        </div>
                        {sub.constraintVerdicts.length > 0 ? (
                          <div className="row-gap">
                            {sub.constraintVerdicts.map((cv) => (
                              <span
                                key={cv.constraintId}
                                className={pillClassForVerdict(cv.verdict)}
                              >
                                {verdictSummary(cv)}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : null}

            {tab === 'appeals' ? (
              <div className="stack">
                {appeals.length === 0 ? (
                  <p className="muted">
                    No appeals. Students can appeal a deduction once marks are published.
                  </p>
                ) : (
                  appeals.map((appeal) => (
                    <AppealReviewCard
                      key={appeal.appealId}
                      appeal={appeal}
                      onAction={handleAppealAction}
                    />
                  ))
                )}
              </div>
            ) : null}

            {tab === 'spec' ? (
              <div className="stack">
                <h3>Statement</h3>
                <pre className="statement-box">{lab.statement}</pre>
                <h3>Constraints</h3>
                {lab.constraints.map((c) => (
                  <div key={c.id} className="item-card row-between">
                    <span>
                      <strong>{c.id}:</strong> {c.text}
                    </span>
                    <span className="pill pill-violation">-{c.deduction} pts</span>
                  </div>
                ))}
                <h3>Limits</h3>
                <p>
                  Each test may use {lab.cpuTimeLimitMs / 1000} s and {lab.memoryLimitMb} MB of
                  memory.
                </p>
                <h3>Test Cases ({lab.tests.length})</h3>
                {lab.tests.map((t) => (
                  <div key={t.testIndex} className="item-card stack-sm">
                    <strong>Test #{t.testIndex}</strong>
                    <pre className="statement-box">
                      {`IN:\n${t.input}\nOUT:\n${t.expectedOutput}`}
                    </pre>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
