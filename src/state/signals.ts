/**
 * Tiny external stores for cross-cutting status signals (shared; used by useStatus).
 * - Google problem: set when any Google call fails with auth/scope, or the wrong account was picked.
 *   Cleared when a calendar token becomes available again (BackendProvider wires this).
 * - Health red count: written by the Setup & Health page after it runs its live checks, plus the
 *   app-wide Drive sharing scan (DriveHealthProvider).
 */
import { useSyncExternalStore } from 'react';
import type { GoogleScopeSet } from '../services/backend';
import { classifyGoogleError } from '../services/google/errors';

export type GoogleProblem =
  | { kind: 'auth'; set: GoogleScopeSet | null }
  | { kind: 'scope'; set: GoogleScopeSet; missing: string[] }
  | { kind: 'wrong-account'; expectedEmail: string; gotEmail: string };

function createSignal<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => { listeners.delete(l); };
    },
  };
}

const googleProblem = createSignal<GoogleProblem | null>(null);
const healthRed = createSignal<number>(0);
const driveRed = createSignal<boolean>(false);
const healthTotal = () => healthRed.get() + (driveRed.get() ? 1 : 0);
const subscribeHealth = (l: () => void) => {
  const a = healthRed.subscribe(l);
  const b = driveRed.subscribe(l);
  return () => { a(); b(); };
};

export const googleSignals = {
  get: googleProblem.get,
  subscribe: googleProblem.subscribe,
  setProblem: (p: GoogleProblem | null) => googleProblem.set(p),
  clear: () => googleProblem.set(null),
  /** Records an error from a Google call if it is an auth/scope problem. Returns true if recorded. */
  report(e: unknown, set: GoogleScopeSet | null = null): boolean {
    const kind = classifyGoogleError(e);
    if (kind === 'auth') { googleProblem.set({ kind: 'auth', set }); return true; }
    if (kind === 'scope') { googleProblem.set({ kind: 'scope', set: set ?? 'calendar', missing: [] }); return true; }
    return false;
  },
};

export const healthSignals = {
  /** Total red health items: the page's rows (without the Drive row) + the app-wide Drive scan. */
  get: healthTotal,
  subscribe: subscribeHealth,
  /** Setup & Health page: number of red rows after the latest live check, NOT counting the Drive sharing row. */
  setRedCount: (n: number) => healthRed.set(Math.max(0, Math.floor(n))),
  /** DriveHealthProvider: the Drive sharing scan (runs app-wide, not just on Setup & Health). */
  setDriveRed: (red: boolean) => driveRed.set(red),
};

export function useGoogleProblem(): GoogleProblem | null {
  return useSyncExternalStore(googleSignals.subscribe, googleSignals.get, googleSignals.get);
}

export function useHealthRedCount(): number {
  return useSyncExternalStore(healthSignals.subscribe, healthSignals.get, healthSignals.get);
}
