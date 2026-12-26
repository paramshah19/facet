import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import type { FileMeta } from '@facet/shared';
import { api } from './api';
import { AuthProvider, useAuth } from './auth';
import { ErrorBoundary } from './ErrorBoundary';

// Each area is owned by one workstream; see docs/ARCHITECTURE.md.
const DashboardApp = lazy(() => import('../dashboard/DashboardApp'));
const AuthPage = lazy(() => import('../dashboard/AuthPage'));
const EditorPage = lazy(() => import('../editor/EditorPage'));
const BoardPage = lazy(() => import('../board/BoardPage'));
const PrototypeViewer = lazy(() => import('../prototype/PrototypeViewer'));

function Loading() {
  return (
    <div role="status" aria-live="polite" style={{ display: 'grid', placeItems: 'center', height: '100%' }}>
      Loading…
    </div>
  );
}

/** Redirects to /login when signed out. Shared file links still require an account. */
function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return <>{children}</>;
}

/** Boards live at /board/:id, design files at /file/:id: a board opened at /file/:id is redirected. */
function DesignOnly({ children }: { children: ReactNode }) {
  const { fileId = '' } = useParams();
  const [kind, setKind] = useState<'design' | 'board' | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.get<{ file: FileMeta }>(`/files/${encodeURIComponent(fileId)}`).then(
      (r) => !cancelled && setKind(r.file.kind),
      () => !cancelled && setKind('design'), // let the editor show its own error
    );
    return () => {
      cancelled = true;
    };
  }, [fileId]);
  if (kind === null) return <Loading />;
  if (kind === 'board') return <Navigate to={`/board/${encodeURIComponent(fileId)}`} replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <ErrorBoundary>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/signup" element={<AuthPage mode="signup" />} />
            <Route
              path="/file/:fileId"
              element={
                <RequireAuth>
                  <DesignOnly>
                    <EditorPage />
                  </DesignOnly>
                </RequireAuth>
              }
            />
            <Route
              path="/board/:fileId"
              element={
                <RequireAuth>
                  <BoardPage />
                </RequireAuth>
              }
            />
            <Route
              path="/proto/:fileId"
              element={
                <RequireAuth>
                  <PrototypeViewer />
                </RequireAuth>
              }
            />
            <Route
              path="/*"
              element={
                <RequireAuth>
                  <DashboardApp />
                </RequireAuth>
              }
            />
          </Routes>
        </Suspense>
        </ErrorBoundary>
      </BrowserRouter>
    </AuthProvider>
  );
}
