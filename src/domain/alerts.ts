/**
 * Deadline alert rules: desired alert specs per task, the reconcile PLAN (pure diff) and the
 * Google event body builder. OWNER: alerts-builder. Pure, no I/O.
 *
 * Rules (brief):
 * - One alert event per assignee per OPEN, non-deleted task with a dueDate, on the ASSIGNEE's
 *   Deadlines calendar (profiles[role].deadlinesCalendarId).
 * - Timed 15-min event, never all-day. Date-only tasks start at the assignee's defaultAlertTime in
 *   the assignee's timeZone; timed tasks use dueTime in task.timeZone.
 * - reminders {useDefault:true}, transparency 'transparent',
 *   extendedProperties.private {hdKind:'deadline', hdTaskId, hdFor}, summary `Due: <title>`
 *   (renewal tasks, i.e. sourceDocId != null: the task title as-is, "Renew Asha's passport"),
 *   description = dashboard deep link only. Writes use sendUpdates=none (client's job).
 * - Event id = alertEventId(taskId, role, version) (see ids.ts).
 * - Version: task.alerts[role]?.version ?? 1. A reopened / re-added / re-assigned alert whose old
 *   event was deleted gets version + 1 (planReconcile decides; reconciler persists it).
 */
import type { CalEvent, Household, ISOTimestamp, Role, Task, TaskAlert, UserProfile } from './types';
import type { GoogleEventBody } from '../services/backend';
import { alertEventId } from './ids';
import { MAX_DELETIONS_PER_RUN } from './defaults';

export { alertEventId, MAX_DELETIONS_PER_RUN };

const notImplemented = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

/** Everything needed to write one alert event. */
export interface AlertSpec {
  taskId: string;
  recipient: Role;
  calendarId: string;
  version: number;
  eventId: string;
  summary: string;
  description: string;
  /** Local wall-clock 'YYYY-MM-DDTHH:mm:00' plus explicit IANA zone. */
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
}

export type AlertBlockReason =
  /** Recipient has no profile yet or no deadlinesCalendarId → alert stays 'pending'. */
  | 'not-set-up';

export interface DesiredAlerts {
  specs: AlertSpec[];
  blocked: { recipient: Role; reason: AlertBlockReason }[];
}

/** Dashboard deep link used as the alert description: `${appUrl}/todos?task=<id>`. */
export function alertDeepLink(appUrl: string, taskId: string): string {
  return `${appUrl.replace(/\/+$/, '')}/todos?task=${encodeURIComponent(taskId)}`;
}

/** Event summary: `Due: <title>`, or the title as-is for renewal tasks. Never document numbers. */
export function alertSummary(task: Pick<Task, 'title' | 'sourceDocId'>): string {
  return notImplemented('alertSummary');
}

/**
 * Alerts the task SHOULD have now. Empty for done/deleted/undated tasks.
 * Recipients without a Deadlines calendar are reported in `blocked`.
 */
export function desiredAlerts(
  task: Task,
  profiles: Partial<Record<Role, UserProfile>>,
  household: Household | null,
  opts: { appUrl: string },
): DesiredAlerts {
  return notImplemented('desiredAlerts');
}

/** Full events.insert body (includes `id`). */
export function buildAlertEventBody(spec: AlertSpec): GoogleEventBody {
  return notImplemented('buildAlertEventBody');
}

/** events.patch body bringing an existing alert event in line with `spec` (no id). */
export function buildAlertPatch(spec: AlertSpec): GoogleEventBody {
  return notImplemented('buildAlertPatch');
}

/** True when a (non-cancelled) event already matches the spec (summary, start/end, zone, description, props). */
export function alertMatchesSpec(event: CalEvent, spec: AlertSpec): boolean {
  return notImplemented('alertMatchesSpec');
}

export type OrphanReason = 'task-done' | 'task-deleted' | 'task-missing' | 'unassigned' | 'no-due-date' | 'superseded';

export type ReconcileAction =
  /** Insert a new alert event (409 handling is the reconciler's job). */
  | { type: 'insert'; spec: AlertSpec }
  /** Existing event for this spec differs → patch it. */
  | { type: 'patch'; spec: AlertSpec; event: CalEvent }
  /** Event exists and matches but task.alerts[recipient] is not ok/up to date → write alert state. */
  | { type: 'markOk'; taskId: string; recipient: Role; alert: TaskAlert }
  /** Cannot write yet (recipient not set up) → ensure alert state 'pending'. */
  | { type: 'markPending'; taskId: string; recipient: Role; reason: AlertBlockReason }
  /**
   * Candidate deletion of an hdKind=deadline event, decided from LISTENER data. The reconciler must
   * re-read the task with getTaskFromServer and delete only if the server confirms; max
   * MAX_DELETIONS_PER_RUN per run.
   */
  | { type: 'delete'; event: CalEvent; taskId: string | null; recipient: Role | null; reason: OrphanReason };

export interface ReconcileInput {
  /** Non-deleted tasks from the listener (DataStore.watchTasks). */
  tasks: Task[];
  profiles: Partial<Record<Role, UserProfile>>;
  household: Household | null;
  /** All hdKind=deadline events currently on BOTH Deadlines calendars (non-cancelled). */
  existing: CalEvent[];
  appUrl: string;
  now: ISOTimestamp;
}

/** Pure diff between desired alerts and existing events. Deterministic order: inserts, patches, markOk, markPending, deletes. */
export function planReconcile(input: ReconcileInput): ReconcileAction[] {
  return notImplemented('planReconcile');
}

/** True when the task's alert for `role` needs attention in the UI (state pending/error while the task wants an alert). */
export function alertNeedsAttention(task: Task, role: Role): boolean {
  return notImplemented('alertNeedsAttention');
}
