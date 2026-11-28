/**
 * Per-device ticks for the manual Setup checklists that have no field in the profile (view prefs
 * only, localStorage in try/catch). OWNER: ui-docs-setup-builder.
 */
import { useCallback, useState } from 'react';
import type { Role } from '../../domain/types';

const KEY = (role: Role) => `duo-setup-ticks-v1:${role}`;

function read(role: Role): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(KEY(role));
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, boolean> = {};
    for (const [k, val] of Object.entries(parsed as Record<string, unknown>)) if (val === true) out[k] = true;
    return out;
  } catch {
    return {};
  }
}

function write(role: Role, ticks: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(KEY(role), JSON.stringify(ticks));
  } catch {
    /* storage unavailable: ticks last for this visit only */
  }
}

export function useSetupTicks(role: Role | null): { ticks: Record<string, boolean>; setTick: (id: string, on: boolean) => void } {
  const [ticks, setTicks] = useState<Record<string, boolean>>(() => (role ? read(role) : {}));
  const setTick = useCallback((id: string, on: boolean) => {
    setTicks((cur) => {
      const next = { ...cur };
      if (on) next[id] = true; else delete next[id];
      if (role) write(role, next);
      return next;
    });
  }, [role]);
  return { ticks, setTick };
}
