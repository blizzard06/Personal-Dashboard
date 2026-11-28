/**
 * Executes the alerts.ts plan against CalendarClient + DataStore. OWNER: alerts-builder.
 * - Never runs concurrently with itself (in-process mutex): a run requested while one is in flight
 *   is coalesced into ONE follow-up run with the latest tasks.
 * - Skips (skipped:'no-token') unless tokens.hasToken('calendar').
 * - Lists existing alert events on BOTH Deadlines calendars via
 *   calendar.listByPrivateProperty(calId, source, 'hdKind', 'deadline').
 * - insert → on 409: getEvent; confirmed & matches → mark ok; cancelled → bump version and insert
 *   the new id ('recreate'); mark ok only after a confirmed read-back.
 * - delete candidates: re-read with store.getTaskFromServer; delete only when the server confirms
 *   (done/deleted/missing/unassigned/undated/superseded); on read error skip. Max
 *   MAX_DELETIONS_PER_RUN; when exceeded, stop deleting, log 'paused', report paused.
 * - Writes task alert state via store.setTaskAlert; logs every insert/patch/delete/recreate/paused
 *   via store.appendReconcilerLog.
 */
import type { CalendarClient, DataStore, TokenBroker, Unsub } from './backend';
import type { Household, ISOTimestamp, Role, Task, UserProfile } from '../domain/types';

export interface ReconcileError { taskId: string | null; recipient: Role | null; message: string }

export interface ReconcileReport {
  startedAt: ISOTimestamp;
  finishedAt: ISOTimestamp;
  /** Set when the run did nothing. */
  skipped: 'no-token' | 'no-session' | null;
  inserted: number;
  patched: number;
  deleted: number;
  recreated: number;
  markedOk: number;
  /** Alerts left pending (e.g. partner not set up). */
  pending: number;
  errors: ReconcileError[];
  /** Non-null when orphan clean-up stopped at the cap: "Alert clean-up paused (N look orphaned)". */
  paused: { orphanCount: number } | null;
}

export interface ReconcilerDeps {
  store: DataStore;
  calendar: CalendarClient;
  tokens: TokenBroker;
  /** Current role (null = no session; run is skipped). */
  me: () => Role | null;
  getProfiles: () => Partial<Record<Role, UserProfile>>;
  getHousehold: () => Household | null;
  appUrl: string;
  now?: () => Date;
}

export interface Reconciler {
  /** Runs (or queues one follow-up run) for `tasks`; resolves with that run's report. */
  run(tasks: Task[]): Promise<ReconcileReport>;
  isRunning(): boolean;
  lastReport(): ReconcileReport | null;
  /** Called after every finished run. */
  onReport(cb: (r: ReconcileReport) => void): Unsub;
}

export function createReconciler(deps: ReconcilerDeps): Reconciler {
  throw new Error('not implemented: createReconciler');
}
