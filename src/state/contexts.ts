/**
 * React contexts behind the state hooks (shared). Components use the hooks, not these directly.
 */
import { createContext } from 'react';
import type { Backend, Session, SnapshotMeta } from '../services/backend';
import type { Category, DocumentRecord, Household, Role, Task, UserProfile } from '../domain/types';
import type { ReconcileLogEntry, ReconcileReport } from '../services/reconciler';

export interface Live<T> {
  data: T;
  /** True until the first snapshot (tasks: until the first NON-cache snapshot). */
  loading: boolean;
  error: Error | null;
}

export interface DataState {
  profiles: Live<Partial<Record<Role, UserProfile>>>;
  household: Live<Household | null>;
  categories: Live<Category[]>;
  tasks: Live<Task[]> & { meta: SnapshotMeta };
  documents: Live<DocumentRecord[]>;
}

export interface SessionState { session: Session | null; ready: boolean }

export interface ReconcilerState {
  lastReport: ReconcileReport | null;
  running: boolean;
  /**
   * Runs now (no debounce) if a calendar token is available. Pass `{ manual: true }` from an explicit
   * user action ("Fix alerts", "tap to fix"): it clears the loop breakers and lifts a paused clean-up.
   */
  runNow: (opts?: { manual?: boolean }) => void;
  /** Alert changes made by this device's reconciler this session (newest first, capped). */
  recentLog: ReconcileLogEntry[];
}

export const BackendContext = createContext<Backend | null>(null);
export const SessionContext = createContext<SessionState>({ session: null, ready: false });
export const DataContext = createContext<DataState | null>(null);
export const ReconcilerContext = createContext<ReconcilerState>({ lastReport: null, running: false, runNow: () => {}, recentLog: [] });
