import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { LabSidebar } from '../components/LabSidebar';
import { pillClassForVerdict } from '../components/ReviewItemCard';
import { useAuth } from '../context/AuthContext';
import { getLabForStudent, listLabs } from '../services/labService';
import { listStudentSubmissions, submitSolution } from '../services/submissionService';
import type {
  AlertState,
  LabSummaryDto,
  StudentLabDetailDto,
  StudentSubmissionDto
} from '../types/api';
import { formatDateTime, shortId } from '../utils/format';

interface StudentLabPageProps {
  readonly onAlert: (alert: AlertState | null) => void;
}

export function StudentLabPage({ onAlert }: StudentLabPageProps) {
  const { token } = useAuth();
  const { labId } = useParams<{ labId: string }>();
  const navigate = useNavigate();

  const [labs, setLabs] = useState<readonly LabSummaryDto[]>([]);
  const [lab, setLab] = useState<StudentLabDetailDto | null>(null);
  const [submissions, setSubmissions] = useState<readonly StudentSubmissionDto[]>([]);
  const [sourceCode, setSourceCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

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

  const refreshSubmissions = useCallback(
    async (targetLabId: string) => {
      const subs = await listStudentSubmissions(token, targetLabId);
      setSubmissions(subs);
    },
    [token]
  );

  const loadLab = useCallback(async () => {
    if (!labId) {
      setLab(null);
      setSubmissions([]);
      return;
    }
    try {
      const [detail, subs] = await Promise.all([
        getLabForStudent(token, labId),
        listStudentSubmissions(token, labId)
      ]);
      setLab(detail);
      setSubmissions(subs);
    } catch (err) {
      setLab(null);
      setSubmissions([]);
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to load lab'
      });
    }
  }, [token, labId, onAlert]);

  useEffect(() => {
    void refreshSidebar();
  }, [refreshSidebar]);

  useEffect(() => {
    setSourceCode('');
    onAlert(null);
    void loadLab();
  }, [loadLab, onAlert]);

  // Auto-poll while any submission is queued or judging
  useEffect(() => {
    if (!labId) return;
    const hasPending = submissions.some((s) => s.status === 'queued' || s.status === 'judging');
    if (!hasPending) return;

    const timer = window.setInterval(() => {
      void refreshSubmissions(labId);
    }, 1500);

    return () => {
      window.clearInterval(timer);
    };
  }, [labId, submissions, refreshSubmissions]);

  const handleSubmitCode = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!labId) return;
    onAlert(null);
    setSubmitting(true);
    try {
      const res = await submitSolution(token, labId, sourceCode);
      onAlert({ kind: 'ok', message: `Submission queued (${shortId(res.submissionId)}).` });
      await refreshSubmissions(labId);
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Submission failed'
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="workspace-layout">
      <LabSidebar
        title="Available Labs"
        labs={labs}
        activeLabId={labId ?? ''}
        onRefresh={() => {
          void refreshSidebar();
        }}
        onSelectLab={(id) => {
          void navigate(`/student/labs/${id}`);
        }}
      />

      <div className="main-panel">
        {!lab ? (
          <div className="card muted">
            Select a lab on the left to read its statement and submit C++ code.
          </div>
        ) : (
          <div className="stack">
            <div className="card">
              <div className="row-between">
                <div>
                  <h2>{lab.title}</h2>
                  <div className="chip-row">
                    {lab.className ? <span className="meta-chip">{lab.className}</span> : null}
                    <span className="meta-chip">CPU {lab.cpuTimeLimitMs}ms</span>
                    <span className="meta-chip">RAM {lab.memoryLimitMb}MB</span>
                    {lab.deadline ? (
                      <span className="meta-chip">Due {formatDateTime(lab.deadline)}</span>
                    ) : null}
                  </div>
                </div>
                {lab.publishedAt ? (
                  <span className="pill pill-published">Published</span>
                ) : (
                  <span className="pill pill-draft">In Review</span>
                )}
              </div>
              <pre className="statement-box">{lab.statement}</pre>

              <h3>Constraints &amp; Deductions</h3>
              <div className="stack-sm mb-sm">
                {lab.constraints.map((c) => (
                  <div key={c.id} className="item-card row-between">
                    <span>
                      <strong>{c.id}:</strong> {c.text}
                    </span>
                    <span className="pill pill-violation">-{c.deduction} pts</span>
                  </div>
                ))}
              </div>

              <div className="notice-box">{lab.reviewNotice}</div>
            </div>

            <div className="card">
              <h2>Submit C++ Solution</h2>
              <form
                className="stack"
                onSubmit={(ev) => {
                  void handleSubmitCode(ev);
                }}
              >
                <label className="field">
                  <span>C++17 Source Code (max 64 KB)</span>
                  <textarea
                    className="code-input code-editor"
                    rows={12}
                    value={sourceCode}
                    onChange={(e) => setSourceCode(e.target.value)}
                    required
                    placeholder={'#include <iostream>\nint main() { return 0; }'}
                  />
                </label>
                <div className="row-end">
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    {submitting ? 'Submitting...' : 'Submit Solution'}
                  </button>
                </div>
              </form>
            </div>

            <div className="card">
              <div className="row-between mb-sm">
                <h2>My Submissions</h2>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    if (labId) void refreshSubmissions(labId);
                  }}
                >
                  Refresh
                </button>
              </div>
              <div className="stack">
                {submissions.length === 0 ? (
                  <p className="muted">You have not submitted any solutions for this lab yet.</p>
                ) : (
                  submissions.map((sub) => (
                    <div key={sub.submissionId} className="item-card stack-sm">
                      <div className="row-between">
                        <div className="row-gap">
                          <span className="pill">{sub.status}</span>
                          {sub.judgeVerdict ? (
                            <span className={pillClassForVerdict(sub.judgeVerdict)}>
                              {sub.judgeVerdict}
                            </span>
                          ) : null}
                          {sub.finalScore !== null ? (
                            <span className="pill pill-published">
                              Score: {sub.finalScore} / 10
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

                      {sub.testResults.length > 0 ? (
                        <div className="row-gap">
                          {sub.testResults.map((tr) => (
                            <span key={tr.testIndex} className={pillClassForVerdict(tr.verdict)}>
                              Test #{tr.testIndex}: {tr.verdict} ({tr.timeMs}ms)
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {sub.compileOutput ? (
                        <pre className="statement-box">{sub.compileOutput}</pre>
                      ) : null}

                      {sub.deductions === null ? (
                        <div className="muted">
                          Constraint review status: hidden until TA reviews and publishes marks
                          (FAQ-08).
                        </div>
                      ) : sub.deductions.length === 0 ? (
                        <div className="muted">Published: No constraint deductions.</div>
                      ) : (
                        sub.deductions.map((d) => (
                          <div key={d.constraintId} className="subpanel stack-sm">
                            <strong>
                              {d.constraintId} (-{d.deduction} pts): {d.constraintText}
                            </strong>
                            {d.evidence.length > 0 ? (
                              <pre className="statement-box">
                                {d.evidence.map((e) => `L${e.line}: ${e.text}`).join('\n')}
                              </pre>
                            ) : null}
                            {d.note ? <div className="muted">TA note: {d.note}</div> : null}
                          </div>
                        ))
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
