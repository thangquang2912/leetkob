import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import type { AlertState, UserRole } from '../types/api';

interface LoginPageProps {
  readonly onAlert: (alert: AlertState | null) => void;
}

export function homePathForRole(role: UserRole): string {
  if (role === 'admin') return '/admin';
  if (role === 'ta') return '/ta/labs';
  return '/student/labs';
}

export function LoginPage({ onAlert }: LoginPageProps) {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    onAlert(null);
    setSubmitting(true);
    try {
      const profile = await login(username.trim(), password);
      setPassword('');
      void navigate(homePathForRole(profile.role), { replace: true });
    } catch (err) {
      onAlert({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Login failed'
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="login-shell">
      <div className="login-hero">
        <div>
          <span className="hero-eyebrow">AWAD · CSC13114</span>
          <h1>LeeTKOB</h1>
          <p className="hero-desc">
            Automated C++17 lab grading paired with AST hard rules, scoped semantic checks, and
            human-gated TA review before scores are published.
          </p>
        </div>

        <div className="pipeline-list">
          <div className="pipeline-step">
            <span className="pipeline-num">01</span>
            <div>
              <strong>Isolated C++ Sandbox</strong>
              <span>
                Compiles and evaluates hidden tests inside strict CPU &amp; memory limits.
              </span>
            </div>
          </div>
          <div className="pipeline-step">
            <span className="pipeline-num">02</span>
            <div>
              <strong>Syntax Hard Rules</strong>
              <span>Tree-sitter AST rules flag forbidden standard library calls reliably.</span>
            </div>
          </div>
          <div className="pipeline-step">
            <span className="pipeline-num">03</span>
            <div>
              <strong>Scoped LLM Checker</strong>
              <span>Reviews algorithmic constraints with stripped comments and identities.</span>
            </div>
          </div>
          <div className="pipeline-step">
            <span className="pipeline-num">04</span>
            <div>
              <strong>Human TA Publish Gate</strong>
              <span>Confirm line-level evidence before releasing grades to students.</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card login-card">
        <h2>Sign In</h2>
        <p className="muted mb-sm">Sign in with your Admin, TA, or Student account.</p>
        <form
          className="stack"
          onSubmit={(ev) => {
            void handleSubmit(ev);
          }}
        >
          <label className="field">
            <span>Username</span>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
              placeholder="e.g. ta1 or student1"
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              placeholder="Enter password"
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>
    </section>
  );
}
