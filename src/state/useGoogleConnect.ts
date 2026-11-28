import { useCallback, useEffect, useState } from 'react';
import { useBackend } from './useBackend';
import { useSession } from './useSession';
import { useProfiles } from './useProfiles';
import { requestGrant, type ConnectError, type ConnectResult, type GrantOptions } from './googleGrant';
import type { GoogleScopeSet } from '../services/backend';
import { googleSignals } from './signals';

export type { ConnectError, ConnectResult };

export interface UseGoogleConnect {
  connected: Record<GoogleScopeSet, boolean>;
  grantedScopes: string[];
  /**
   * Call DIRECTLY inside a tap handler (no await before it). Opens the Google popup, then checks
   * scopes + account (whoAmI vs session email) and binds googleSub on first connect.
   */
  connect: (set: GoogleScopeSet, opts?: GrantOptions) => Promise<ConnectResult>;
  disconnect: () => Promise<void>;
  /** The scope set currently being connected, if any. */
  pending: GoogleScopeSet | null;
  lastError: ConnectError | null;
}

export function useGoogleConnect(): UseGoogleConnect {
  const backend = useBackend();
  const { session } = useSession();
  const { me } = useProfiles();
  const [, setTick] = useState(0);
  const [pending, setPending] = useState<GoogleScopeSet | null>(null);
  const [lastError, setLastError] = useState<ConnectError | null>(null);

  useEffect(() => backend.tokens.onChange(() => setTick((t) => t + 1)), [backend]);

  const connect = useCallback(
    (set: GoogleScopeSet, opts?: GrantOptions) => {
      const p = requestGrant(backend, { sessionEmail: session?.email ?? null, myProfile: me }, set, opts);
      setPending(set);
      return p.then((r) => {
        setPending(null);
        setLastError(r.ok ? null : r.error);
        return r;
      });
    },
    [backend, session?.email, me],
  );

  const disconnect = useCallback(async () => {
    await backend.tokens.disconnect();
    googleSignals.clear();
  }, [backend]);

  return {
    connected: { calendar: backend.tokens.hasToken('calendar'), drive: backend.tokens.hasToken('drive') },
    grantedScopes: backend.tokens.grantedScopes(),
    connect, disconnect, pending, lastError,
  };
}
