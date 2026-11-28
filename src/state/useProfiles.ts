import { useCallback, useMemo } from 'react';
import { useDataState } from './useData';
import { useBackend } from './useBackend';
import { useSession } from './useSession';
import type { Role, UserProfile } from '../domain/types';
import { DEMO_NAMES, otherRole } from '../domain/defaults';

export interface UseProfiles {
  /** My profile (null until loaded / created). */
  me: UserProfile | null;
  /** The partner's profile (null until they have signed in once). */
  partner: UserProfile | null;
  byRole: Partial<Record<Role, UserProfile>>;
  myRole: Role | null;
  partnerRole: Role | null;
  /** First name for UI copy: displayName's first word; demo falls back to Asha/Ben; else "Your partner"/"You". */
  nameOf: (role: Role) => string;
  /** Initials for badges ("A"/"B" fallback only when no profile exists). */
  initialsOf: (role: Role) => string;
  loading: boolean;
  error: Error | null;
  updateMine: (patch: Partial<UserProfile>) => Promise<void>;
}

export function useProfiles(): UseProfiles {
  const backend = useBackend();
  const { role } = useSession();
  const { profiles } = useDataState();
  const byRole = profiles.data;
  const partnerRole = role ? otherRole(role) : null;
  const nameOf = useCallback(
    (r: Role) => {
      const p = byRole[r];
      const first = p?.displayName.trim().split(/\s+/)[0];
      if (first) return first;
      if (backend.mode === 'demo') return DEMO_NAMES[r];
      return r === role ? 'You' : 'Your partner';
    },
    [byRole, backend.mode, role],
  );
  const initialsOf = useCallback(
    (r: Role) => byRole[r]?.initials || (backend.mode === 'demo' ? DEMO_NAMES[r].slice(0, 1) : r),
    [byRole, backend.mode],
  );
  const updateMine = useCallback((patch: Partial<UserProfile>) => backend.store.updateMyProfile(patch), [backend]);
  return useMemo(
    () => ({
      me: role ? byRole[role] ?? null : null,
      partner: partnerRole ? byRole[partnerRole] ?? null : null,
      byRole, myRole: role, partnerRole, nameOf, initialsOf,
      loading: profiles.loading, error: profiles.error, updateMine,
    }),
    [role, partnerRole, byRole, nameOf, initialsOf, profiles.loading, profiles.error, updateMine],
  );
}
