import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function Topbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    void navigate('/login');
  };

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <span className="brand-mark" aria-hidden="true">
          &lt;/&gt;
        </span>
        <div className="brand-text">
          <span className="brand-name">LeeTKOB</span>
          <span className="brand-tag">C++ Lab Judge &amp; Human-Gated Constraint Review</span>
        </div>
      </div>
      {user ? (
        <div className="topbar-user">
          <span className="user-badge">
            <span>{user.username}</span>
            <span className={`role-tag role-${user.role}`}>{user.role.toUpperCase()}</span>
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
            Sign Out
          </button>
        </div>
      ) : null}
    </header>
  );
}
