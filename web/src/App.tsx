import { useCallback, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AlertBanner } from './components/AlertBanner';
import { Topbar } from './components/Topbar';
import { VersionFooter } from './components/VersionFooter';
import { useAuth } from './context/AuthContext';
import { AdminPage } from './pages/AdminPage';
import { homePathForRole, LoginPage } from './pages/LoginPage';
import { StudentLabPage } from './pages/StudentLabPage';
import { TaCreateLabPage } from './pages/TaCreateLabPage';
import { TaLabDetailPage } from './pages/TaLabDetailPage';
import type { AlertState, UserRole } from './types/api';

function RequireRole({
  roles,
  children
}: {
  readonly roles: readonly UserRole[];
  readonly children: ReactNode;
}) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="card muted">Loading session...</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!roles.includes(user.role)) {
    return <Navigate to={homePathForRole(user.role)} replace />;
  }
  return <>{children}</>;
}

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="card muted">Loading session...</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={homePathForRole(user.role)} replace />;
}

export function App() {
  const { user } = useAuth();
  const [alert, setAlert] = useState<AlertState | null>(null);
  const handleAlert = useCallback((next: AlertState | null) => {
    setAlert(next);
  }, []);

  return (
    <>
      <Topbar />
      <main className="container">
        <AlertBanner alert={alert} onDismiss={() => setAlert(null)} />
        <Routes>
          <Route
            path="/login"
            element={
              user ? (
                <Navigate to={homePathForRole(user.role)} replace />
              ) : (
                <LoginPage onAlert={handleAlert} />
              )
            }
          />
          <Route
            path="/admin"
            element={
              <RequireRole roles={['admin']}>
                <AdminPage onAlert={handleAlert} />
              </RequireRole>
            }
          />
          <Route
            path="/ta"
            element={
              <RequireRole roles={['ta']}>
                <Navigate to="/ta/labs" replace />
              </RequireRole>
            }
          />
          <Route
            path="/ta/labs"
            element={
              <RequireRole roles={['ta']}>
                <TaLabDetailPage onAlert={handleAlert} />
              </RequireRole>
            }
          />
          <Route
            path="/ta/labs/new"
            element={
              <RequireRole roles={['ta']}>
                <TaCreateLabPage onAlert={handleAlert} />
              </RequireRole>
            }
          />
          <Route
            path="/ta/labs/:labId"
            element={
              <RequireRole roles={['ta']}>
                <TaLabDetailPage onAlert={handleAlert} />
              </RequireRole>
            }
          />
          <Route
            path="/student"
            element={
              <RequireRole roles={['student']}>
                <Navigate to="/student/labs" replace />
              </RequireRole>
            }
          />
          <Route
            path="/student/labs"
            element={
              <RequireRole roles={['student']}>
                <StudentLabPage onAlert={handleAlert} />
              </RequireRole>
            }
          />
          <Route
            path="/student/labs/:labId"
            element={
              <RequireRole roles={['student']}>
                <StudentLabPage onAlert={handleAlert} />
              </RequireRole>
            }
          />
          <Route path="*" element={<HomeRedirect />} />
        </Routes>
      </main>
      <VersionFooter />
    </>
  );
}
