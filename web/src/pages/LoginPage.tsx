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
            C++ labs graded for correct output and for following the lab&apos;s rules. A TA reviews
            the results before any mark is published.
          </p>
        </div>

        <div className="pipeline-list">
          <div className="pipeline-step">
            <span className="pipeline-num">01</span>
            <div>
              <strong>Run the tests</strong>
              <span>Each program runs on hidden tests, within a time and memory limit.</span>
            </div>
          </div>
          <div className="pipeline-step">
            <span className="pipeline-num">02</span>
            <div>
              <strong>Check banned functions</strong>
              <span>Calls the lab does not allow, such as std::sort, are found in the code.</span>
            </div>
          </div>
          <div className="pipeline-step">
            <span className="pipeline-num">03</span>
            <div>
              <strong>Check the approach with AI</strong>
              <span>AI checks rules such as &ldquo;write your own merge sort&rdquo;.</span>
            </div>
          </div>
          <div className="pipeline-step">
            <span className="pipeline-num">04</span>
            <div>
              <strong>TA decides</strong>
              <span>The TA checks the evidence, then publishes the marks.</span>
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
