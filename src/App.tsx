/**
 * Routes + auth gate (shared).
 *   /signin, /private      outside the layout
 *   / /calendar /todos /docs /setup /settings *   inside AppLayout, members only
 * Gate: auth not ready → loader; no session → /signin; role null → /private.
 * Deep links: /todos?task=<id> opens that task (alert descriptions link here).
 */
import { Center, Loader } from '@mantine/core';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useSession } from './state/useSession';
import { EditorsProvider } from './state/editors';
import { AppLayout } from './ui/layout/AppLayout';
import { TodayPage } from './ui/pages/TodayPage';
import { CalendarPage } from './ui/pages/CalendarPage';
import { TodosPage } from './ui/pages/TodosPage';
import { DocumentsPage } from './ui/pages/DocumentsPage';
import { SetupHealthPage } from './ui/pages/SetupHealthPage';
import { SettingsPage } from './ui/pages/SettingsPage';
import { SignInPage } from './ui/pages/SignInPage';
import { PrivatePage } from './ui/pages/PrivatePage';
import { NotFound } from './ui/pages/NotFound';

export const ROUTES = {
  today: '/', calendar: '/calendar', todos: '/todos', docs: '/docs', setup: '/setup', settings: '/settings',
  signIn: '/signin', private: '/private',
} as const;

function AuthLoading() {
  return (
    <Center h="100dvh" aria-busy="true" aria-label="Signing in">
      <Loader size="sm" />
    </Center>
  );
}

interface FromState { from?: string }

function RequireMember({ children }: { children: ReactNode }) {
  const { ready, session } = useSession();
  const location = useLocation();
  if (!ready) return <AuthLoading />;
  const from = `${location.pathname}${location.search}`;
  if (!session) return <Navigate to={ROUTES.signIn} replace state={{ from } satisfies FromState} />;
  if (session.role == null) return <Navigate to={ROUTES.private} replace />;
  return <>{children}</>;
}

function SignInRoute() {
  const { ready, session } = useSession();
  const location = useLocation();
  if (!ready) return <AuthLoading />;
  if (session?.role) return <Navigate to={(location.state as FromState | null)?.from ?? ROUTES.today} replace />;
  if (session) return <Navigate to={ROUTES.private} replace />;
  return <SignInPage />;
}

function PrivateRoute() {
  const { ready, session } = useSession();
  if (!ready) return <AuthLoading />;
  if (!session) return <Navigate to={ROUTES.signIn} replace />;
  if (session.role) return <Navigate to={ROUTES.today} replace />;
  return <PrivatePage />;
}

export function App() {
  return (
    <Routes>
      <Route path={ROUTES.signIn} element={<SignInRoute />} />
      <Route path={ROUTES.private} element={<PrivateRoute />} />
      <Route
        element={
          <RequireMember>
            <EditorsProvider>
              <AppLayout />
            </EditorsProvider>
          </RequireMember>
        }
      >
        <Route index element={<TodayPage />} />
        <Route path={ROUTES.calendar} element={<CalendarPage />} />
        <Route path={ROUTES.todos} element={<TodosPage />} />
        <Route path={ROUTES.docs} element={<DocumentsPage />} />
        <Route path={ROUTES.setup} element={<SetupHealthPage />} />
        <Route path={ROUTES.settings} element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
