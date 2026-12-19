import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { LabSidebar } from '../components/LabSidebar';
import { useAuth } from '../context/AuthContext';
import { listClasses } from '../services/classService';
import { createLab, listLabs } from '../services/labService';
import type { AlertState, ClassDto, LabSummaryDto } from '../types/api';

interface TestDraft {
  readonly key: number;
  readonly input: string;
  readonly expectedOutput: string;
}

interface ConstraintDraft {
  readonly key: number;
  readonly id: string;
  readonly text: string;
  readonly deduction: number;
}

interface TaCreateLabPageProps {
  readonly onAlert: (alert: AlertState | null) => void;
}

export function TaCreateLabPage({ onAlert }: TaCreateLabPageProps) {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [classes, setClasses] = useState<readonly ClassDto[]>([]);
  const [labs, setLabs] = useState<readonly LabSummaryDto[]>([]);
  const [classId, setClassId] = useState('');
  const [title, setTitle] = useState('');
  const [statement, setStatement] = useState('');
  const [cpuTimeLimitMs, setCpuTimeLimitMs] = useState(2000);
  const [memoryLimitMb, setMemoryLimitMb] = useState(256);
  const [deadlineLocal, setDeadlineLocal] = useState('');
  const [tests, setTests] = useState<readonly TestDraft[]>([
    { key: 1, input: '6\n5 -2 9 -2 0 7\n', expectedOutput: '-2 -2 0 5 7 9\n' }
  ]);
  const [constraints, setConstraints] = useState<readonly ConstraintDraft[]>([
    {
      key: 1,
      id: 'C1',
      text: 'Do not call a library sort function: `std::sort`, `qsort`.',
      deduction: 3
    },
    {
      key: 2,
      id: 'C2',
      text: 'Sort with a merge sort you wrote yourself.',
      deduction: 4
    }
  ]);
  const [submitting, setSubmitting] = useState(false);

  const loadSidebar = useCallback(async () => {
    try {
      const [clsList, labList] = await Promise.all([listClasses(token), listLabs(token)]);
      setClasses(clsList);
      setLabs(labList);
      setClassId((prev) => prev || clsList[0]?.classId || '');
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to load workspace'
      });
    }
  }, [token, onAlert]);

  useEffect(() => {
    void loadSidebar();
  }, [loadSidebar]);

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    onAlert(null);
    setSubmitting(true);
    try {
      const created = await createLab(token, {
        classId,
        title: title.trim(),
        statement,
        deadline: deadlineLocal ? new Date(deadlineLocal).toISOString() : null,
        cpuTimeLimitMs,
        memoryLimitMb,
        tests: tests.map((t, idx) => ({
          testIndex: idx + 1,
          input: t.input,
          expectedOutput: t.expectedOutput
        })),
        constraints: constraints.map((c) => ({
          id: c.id.trim(),
          text: c.text.trim(),
          deduction: c.deduction
        }))
      });
      onAlert({ kind: 'ok', message: `Lab '${created.title}' created.` });
      void navigate(`/ta/labs/${created.labId}`);
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to create lab'
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="workspace-layout">
      <LabSidebar
        title="My Labs"
        labs={labs}
        activeLabId=""
        showCreateButton
        onCreateClick={() => {
          void navigate('/ta/labs/new');
        }}
        onRefresh={() => {
          void loadSidebar();
        }}
        onSelectLab={(id) => {
          void navigate(`/ta/labs/${id}`);
        }}
      />

      <div className="main-panel card">
        <h2>Create New Lab</h2>
        <form
          className="stack"
          onSubmit={(ev) => {
            void handleSubmit(ev);
          }}
        >
          <div className="grid-two-tight">
            <label className="field">
              <span>Class</span>
              <select value={classId} onChange={(e) => setClassId(e.target.value)} required>
                {classes.map((cls) => (
                  <option key={cls.classId} value={cls.classId}>
                    {cls.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Lab Title</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="Sorting with merge sort"
              />
            </label>
          </div>

          <label className="field">
            <span>Problem Statement (Markdown / Text)</span>
            <textarea
              rows={5}
              value={statement}
              onChange={(e) => setStatement(e.target.value)}
              required
              placeholder="Describe input, output, and requirements..."
            />
          </label>

          <div className="grid-three">
            <label className="field">
              <span>CPU Time Limit (ms, 1000–5000)</span>
              <input
                type="number"
                min={1000}
                max={5000}
                value={cpuTimeLimitMs}
                onChange={(e) => setCpuTimeLimitMs(Number(e.target.value))}
                required
              />
            </label>
            <label className="field">
              <span>Memory Limit (MB, 64–512)</span>
              <input
                type="number"
                min={64}
                max={512}
                value={memoryLimitMb}
                onChange={(e) => setMemoryLimitMb(Number(e.target.value))}
                required
              />
            </label>
            <label className="field">
              <span>Deadline (optional)</span>
              <input
                type="datetime-local"
                value={deadlineLocal}
                onChange={(e) => setDeadlineLocal(e.target.value)}
              />
              <span className="muted">
                Marks can be published only after the deadline. Without one, publishing closes the
                lab.
              </span>
            </label>
          </div>

          <div className="subpanel">
            <div className="row-between mb-sm">
              <h3>Test Cases</h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  setTests((prev) => [
                    ...prev,
                    { key: Date.now() + prev.length, input: '', expectedOutput: '' }
                  ])
                }
              >
                + Add Test
              </button>
            </div>
            <div className="stack-sm">
              {tests.map((test, idx) => (
                <div key={test.key} className="dynamic-row grid-two-tight">
                  <label className="field">
                    <span>Test #{idx + 1} Input</span>
                    <textarea
                      className="code-input"
                      rows={2}
                      value={test.input}
                      onChange={(e) =>
                        setTests((prev) =>
                          prev.map((row) =>
                            row.key === test.key ? { ...row, input: e.target.value } : row
                          )
                        )
                      }
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Expected Output</span>
                    <textarea
                      className="code-input"
                      rows={2}
                      value={test.expectedOutput}
                      onChange={(e) =>
                        setTests((prev) =>
                          prev.map((row) =>
                            row.key === test.key ? { ...row, expectedOutput: e.target.value } : row
                          )
                        )
                      }
                      required
                    />
                  </label>
                  {tests.length > 1 ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setTests((prev) => prev.filter((row) => row.key !== test.key))}
                    >
                      Remove Test
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          <div className="subpanel">
            <div className="row-between mb-sm">
              <h3>Constraints &amp; Deductions</h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  setConstraints((prev) => [
                    ...prev,
                    {
                      key: Date.now() + prev.length,
                      id: `C${prev.length + 1}`,
                      text: '',
                      deduction: 3
                    }
                  ])
                }
              >
                + Add Constraint
              </button>
            </div>
            <div className="stack-sm">
              {constraints.map((con) => (
                <div key={con.key} className="dynamic-row">
                  <div className="grid-two-tight">
                    <label className="field">
                      <span>ID</span>
                      <input
                        type="text"
                        value={con.id}
                        onChange={(e) =>
                          setConstraints((prev) =>
                            prev.map((row) =>
                              row.key === con.key ? { ...row, id: e.target.value } : row
                            )
                          )
                        }
                        required
                      />
                    </label>
                    <label className="field">
                      <span>Deduction (0–10)</span>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        value={con.deduction}
                        onChange={(e) =>
                          setConstraints((prev) =>
                            prev.map((row) =>
                              row.key === con.key
                                ? { ...row, deduction: Number(e.target.value) }
                                : row
                            )
                          )
                        }
                        required
                      />
                    </label>
                  </div>
                  <label className="field">
                    <span>Constraint Text</span>
                    <input
                      type="text"
                      value={con.text}
                      onChange={(e) =>
                        setConstraints((prev) =>
                          prev.map((row) =>
                            row.key === con.key ? { ...row, text: e.target.value } : row
                          )
                        )
                      }
                      required
                    />
                  </label>
                  {constraints.length > 1 ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        setConstraints((prev) => prev.filter((row) => row.key !== con.key))
                      }
                    >
                      Remove Constraint
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          <div className="row-end">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create Lab'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
