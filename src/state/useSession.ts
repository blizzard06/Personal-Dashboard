import { useCallback, useContext } from 'react';
import { notifications } from '@mantine/notifications';
import { SessionContext } from './contexts';
import { useBackend } from './useBackend';
import type { Session } from '../services/backend';
import type { Role } from '../domain/types';

export interface UseSession {
  session: Session | null;
  /** False until the auth service reported the initial state. */
  ready: boolean;
  /** session.role, or null (signed out or not allowlisted). */
  role: Role | null;
  isMember: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

export function useSession(): UseSession {
  const backend = useBackend();
  const { session, ready } = useContext(SessionContext);
  const signIn = useCallback(() => backend.auth.signIn(), [backend]);
  const signOut = useCallback(async () => {
    // Toasts belong to the session ("Now viewing as Asha" must not linger on the sign-in page).
    notifications.clean();
    try { await backend.tokens.disconnect(); } catch { /* ignore */ }
    await backend.auth.signOut();
  }, [backend]);
  return { session, ready, role: session?.role ?? null, isMember: session?.role != null, signIn, signOut };
}
