import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { addClassMember, createClass, listClasses } from '../services/classService';
import type { AlertState, ClassDto } from '../types/api';
import { formatDateTime } from '../utils/format';

interface AdminPageProps {
  readonly onAlert: (alert: AlertState | null) => void;
}

export function AdminPage({ onAlert }: AdminPageProps) {
  const { token } = useAuth();
  const [classes, setClasses] = useState<readonly ClassDto[]>([]);
  const [className, setClassName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [memberClassId, setMemberClassId] = useState('');
  const [memberUsername, setMemberUsername] = useState('');
  const [memberRole, setMemberRole] = useState<'ta' | 'student'>('ta');

  const refreshClasses = useCallback(async () => {
    try {
      const list = await listClasses(token);
      setClasses(list);
      setMemberClassId((prev) => prev || list[0]?.classId || '');
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to load classes'
      });
    }
  }, [token, onAlert]);

  useEffect(() => {
    void refreshClasses();
  }, [refreshClasses]);

  const handleCreateClass = async (ev: FormEvent) => {
    ev.preventDefault();
    onAlert(null);
    try {
      const created = await createClass(token, {
        name: className.trim(),
        inviteCode: inviteCode.trim() || null
      });
      setClassName('');
      setInviteCode('');
      onAlert({ kind: 'ok', message: `Created class '${created.name}'.` });
      await refreshClasses();
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to create class'
      });
    }
  };

  const handleAddMember = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!memberClassId) return;
    onAlert(null);
    try {
      const res = await addClassMember(token, memberClassId, {
        username: memberUsername.trim(),
        role: memberRole
      });
      setMemberUsername('');
      onAlert({ kind: 'ok', message: `Assigned '${res.username}' as ${res.role}.` });
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to add member'
      });
    }
  };

  return (
    <section className="grid-two">
      <div className="card">
        <h2>Create Class</h2>
        <form
          className="stack"
          onSubmit={(ev) => {
            void handleCreateClass(ev);
          }}
        >
          <label className="field">
            <span>Class Name</span>
            <input
              type="text"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              required
              placeholder="e.g. CSC13114-C"
            />
          </label>
          <label className="field">
            <span>Invite Code (optional)</span>
            <input
              type="text"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="e.g. CSC-2026"
            />
          </label>
          <button type="submit" className="btn btn-primary">
            Create Class
          </button>
        </form>

        <hr className="divider" />
        <h2>Assign Class Member</h2>
        <form
          className="stack"
          onSubmit={(ev) => {
            void handleAddMember(ev);
          }}
        >
          <label className="field">
            <span>Class</span>
            <select
              value={memberClassId}
              onChange={(e) => setMemberClassId(e.target.value)}
              required
            >
              {classes.map((cls) => (
                <option key={cls.classId} value={cls.classId}>
                  {cls.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Username</span>
            <input
              type="text"
              value={memberUsername}
              onChange={(e) => setMemberUsername(e.target.value)}
              required
              placeholder="e.g. ta1"
            />
          </label>
          <label className="field">
            <span>Role</span>
            <select
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value as 'ta' | 'student')}
            >
              <option value="ta">TA</option>
              <option value="student">Student</option>
            </select>
          </label>
          <button type="submit" className="btn btn-secondary">
            Add Member
          </button>
        </form>
      </div>

      <div className="card">
        <div className="row-between mb-sm">
          <h2>All Classes ({classes.length})</h2>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              void refreshClasses();
            }}
          >
            Refresh
          </button>
        </div>
        <div className="stack">
          {classes.length === 0 ? (
            <p className="muted">No classes created yet.</p>
          ) : (
            classes.map((cls) => (
              <div key={cls.classId} className="item-card row-between">
                <div>
                  <strong>{cls.name}</strong>
                  <div className="muted">Created {formatDateTime(cls.createdAt)}</div>
                </div>
                {cls.inviteCode ? (
                  <span className="pill">Invite: {cls.inviteCode}</span>
                ) : (
                  <span className="pill pill-draft">No invite code</span>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
