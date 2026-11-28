import { useCallback } from 'react';
import { useDataState } from './useData';
import { useBackend } from './useBackend';
import type { Household } from '../domain/types';
import { DEFAULT_HOUSEHOLD } from '../domain/defaults';

export interface UseHousehold {
  /** household/main, or null when it does not exist yet. */
  household: Household | null;
  /** household with defaults filled in (never null) — use for reading settings. */
  effective: Household;
  loading: boolean;
  error: Error | null;
  update: (patch: Partial<Household>) => Promise<void>;
}

export function useHousehold(): UseHousehold {
  const backend = useBackend();
  const { household } = useDataState();
  const update = useCallback((patch: Partial<Household>) => backend.store.updateHousehold(patch), [backend]);
  const h = household.data;
  return {
    household: h,
    effective: h ? { ...DEFAULT_HOUSEHOLD, ...h, renewalLeadDays: { ...DEFAULT_HOUSEHOLD.renewalLeadDays, ...h.renewalLeadDays } } : DEFAULT_HOUSEHOLD,
    loading: household.loading,
    error: household.error,
    update,
  };
}
