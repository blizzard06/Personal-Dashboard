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
 *   (renewal tasks, i.e. sourceDocId != null: the task title as-is, "Renew Asha's passport", with
 *   anything that looks like a number removed), description = dashboard deep link only.
 *   Writes use sendUpdates=none (client's job).
 * - Event id = alertEventId(taskId, role, version) (see ids.ts).
 * - Version: task.alerts[role]?.version ?? 1. planReconcile bumps it when the stored alert says
 *   'ok' for an event id that no longer exists (deleted by hand or by a completion: Google keeps a
 *   cancelled tombstone under that id, so the same id can never be inserted again), and adopts a
 *   higher version another device already created. The reconciler persists the version it wrote.
 */
import type { CalEvent, Household, HHmm, ISODate, ISOTimestamp, Role, Task, TaskAlert, UserProfile } from './types';
import type { GoogleEventBody } from '../services/backend';
import { alertEventId, parseAlertEventId } from './ids';
import { DEFAULT_ALERT_TIME, MAX_DELETIONS_PER_RUN } from './defaults';
import { addMinutesLocal, dayjs, localDateTime } from './time';

export { alertEventId, MAX_DELETIONS_PER_RUN };

/** Length of every alert event, in minutes. */
export const ALERT_DURATION_MINUTES = 15;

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

const ROLE_ORDER: readonly Role[] = ['A', 'B'];

function isRole(x: unknown): x is Role {
  return x === 'A' || x === 'B';
}

function validZone(zone: string | null | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function validHHmm(s: string | null | undefined): s is HHmm {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/** Dashboard deep link used as the alert description: `${appUrl}/todos?task=<id>`. */
export function alertDeepLink(appUrl: string, taskId: string): string {
  return `${appUrl.replace(/\/+$/, '')}/todos?task=${encodeURIComponent(taskId)}`;
}

/**
 * Removes anything that could be a document number from a renewal title: every word containing a
 * digit, plus long runs of capital letters mixed into ids (e.g. "AB12…" is already caught by the
 * digit rule). "Renew Asha's passport 123456789" → "Renew Asha's passport".
 */
export function stripNumbers(title: string): string {
  return title
    .split(/\s+/)
    .filter((w) => w !== '' && !/\d/.test(w))
    .join(' ')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/[(\-–—#:,]\s*$/g, '')
    .trim();
}

/** Event summary: `Due: <title>`, or the title as-is for renewal tasks. Never document numbers. */
export function alertSummary(task: Pick<Task, 'title' | 'sourceDocId'>): string {
  const title = task.title.replace(/\s+/g, ' ').trim();
  if (task.sourceDocId != null) {
    const clean = stripNumbers(title);
    return clean === '' ? 'Renew a document' : clean;
  }
  return `Due: ${title === '' ? 'Untitled to-do' : title}`;
}

/** True when the task wants alerts at all (open, not deleted, has a due date). */
export function taskWantsAlerts(task: Pick<Task, 'status' | 'deletedAt' | 'dueDate'>): boolean {
  return task.status === 'open' && task.deletedAt == null && task.dueDate != null && task.dueDate !== '';
}

function uniqueAssignees(task: Pick<Task, 'assignees'>): Role[] {
  const set = new Set(task.assignees.filter(isRole));
  return ROLE_ORDER.filter((r) => set.has(r));
}

/** Start/end of the alert for `recipient` (local wall clock + zone). */
export function alertTiming(
  task: Pick<Task, 'dueDate' | 'dueTime' | 'timeZone'>,
  recipientProfile: Pick<UserProfile, 'timeZone' | 'defaultAlertTime'> | null | undefined,
): { start: AlertSpec['start']; end: AlertSpec['end'] } | null {
  const date: ISODate | null = task.dueDate;
  if (!date) return null;
  let time: HHmm;
  let zone: string;
  if (validHHmm(task.dueTime)) {
    time = task.dueTime;
    zone = validZone(task.timeZone) ? task.timeZone : validZone(recipientProfile?.timeZone) ? recipientProfile.timeZone : 'UTC';
  } else {
    time = validHHmm(recipientProfile?.defaultAlertTime) ? recipientProfile.defaultAlertTime : DEFAULT_ALERT_TIME;
    zone = validZone(recipientProfile?.timeZone) ? recipientProfile.timeZone : validZone(task.timeZone) ? task.timeZone : 'UTC';
  }
  const end = addMinutesLocal(date, time, ALERT_DURATION_MINUTES);
  return {
    start: { dateTime: localDateTime(date, time), timeZone: zone },
    end: { dateTime: localDateTime(end.date, end.time), timeZone: zone },
  };
}

/** The same spec at another version (new deterministic event id). */
export function specWithVersion(spec: AlertSpec, version: number): AlertSpec {
  return { ...spec, version, eventId: alertEventId(spec.taskId, spec.recipient, version) };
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
  void household; // reserved: household-level alert settings (none in v1)
  const out: DesiredAlerts = { specs: [], blocked: [] };
  if (!taskWantsAlerts(task)) return out;
  for (const recipient of uniqueAssignees(task)) {
    const profile = profiles[recipient];
    const calendarId = profile?.deadlinesCalendarId ?? null;
    if (!profile || !calendarId) {
      out.blocked.push({ recipient, reason: 'not-set-up' });
      continue;
    }
    const timing = alertTiming(task, profile);
    if (!timing) continue;
    const stored = task.alerts[recipient]?.version;
    const version = typeof stored === 'number' && Number.isSafeInteger(stored) && stored >= 1 ? stored : 1;
    out.specs.push({
      taskId: task.id,
      recipient,
      calendarId,
      version,
      eventId: alertEventId(task.id, recipient, version),
      summary: alertSummary(task),
      description: alertDeepLink(opts.appUrl, task.id),
      start: timing.start,
      end: timing.end,
    });
  }
  return out;
}

/** Full events.insert body (includes `id`). */
export function buildAlertEventBody(spec: AlertSpec): GoogleEventBody {
  return { id: spec.eventId, ...buildAlertPatch(spec) };
}

/** events.patch body bringing an existing alert event in line with `spec` (no id). */
export function buildAlertPatch(spec: AlertSpec): GoogleEventBody {
  return {
    summary: spec.summary,
    description: spec.description,
    start: { dateTime: spec.start.dateTime, timeZone: spec.start.timeZone },
    end: { dateTime: spec.end.dateTime, timeZone: spec.end.timeZone },
    reminders: { useDefault: true },
    transparency: 'transparent',
    status: 'confirmed',
    extendedProperties: {
      private: { hdKind: 'deadline', hdTaskId: spec.taskId, hdFor: spec.recipient },
    },
  };
}

/** Epoch ms of a spec's local dateTime in its zone. */
function specInstantMs(p: { dateTime: string; timeZone: string }): number {
  return dayjs.tz(p.dateTime, p.timeZone).valueOf();
}

/** Epoch ms of a Google dateTime (with offset, or local + zone). NaN when not a timed value. */
function eventInstantMs(p: CalEvent['start'], fallbackZone: string): number {
  if (!p.dateTime) return Number.NaN;
  const hasOffset = /(Z|[+-]\d{2}:?\d{2})$/i.test(p.dateTime);
  if (hasOffset) return dayjs(p.dateTime).valueOf();
  const zone = validZone(p.timeZone) ? p.timeZone : fallbackZone;
  return dayjs.tz(p.dateTime, zone).valueOf();
}

/** True when a (non-cancelled) event already matches the spec (summary, start/end, zone, description, props). */
export function alertMatchesSpec(event: CalEvent, spec: AlertSpec): boolean {
  if (event.status === 'cancelled') return false;
  if (event.id !== spec.eventId) return false;
  if (event.allDay) return false;
  if (event.summary !== spec.summary || event.description !== spec.description) return false;
  if (event.hdKind !== 'deadline' || event.hdTaskId !== spec.taskId || event.hdFor !== spec.recipient) return false;
  if (event.start.timeZone != null && event.start.timeZone !== spec.start.timeZone) return false;
  if (event.end.timeZone != null && event.end.timeZone !== spec.end.timeZone) return false;
  const s = eventInstantMs(event.start, spec.start.timeZone);
  const e = eventInstantMs(event.end, spec.end.timeZone);
  return s === specInstantMs(spec.start) && e === specInstantMs(spec.end);
}

/** Stored alert state already says this exact spec is in place. */
export function alertIsOkFor(stored: TaskAlert | undefined, spec: AlertSpec): boolean {
  return (
    stored != null &&
    stored.state === 'ok' &&
    stored.eventId === spec.eventId &&
    stored.calendarId === spec.calendarId &&
    stored.version === spec.version &&
    stored.lastError == null
  );
}

/** The 'ok' alert state written after a confirmed event. */
export function okAlert(spec: AlertSpec, now: ISOTimestamp): TaskAlert {
  return { calendarId: spec.calendarId, eventId: spec.eventId, version: spec.version, state: 'ok', lastError: null, syncedAt: now };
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

const evKey = (calendarId: string, eventId: string) => `${calendarId}\u0000${eventId}`;
const trKey = (taskId: string, role: Role) => `${taskId}\u0000${role}`;

/** Version encoded in an alert event id for (taskId, role), or null when the id is not ours. */
function versionOf(event: CalEvent, taskId: string, role: Role): number | null {
  const parsed = parseAlertEventId(event.id);
  if (!parsed || parsed.taskId !== taskId || parsed.role !== role) return null;
  return parsed.version;
}

/**
 * Pure diff between desired alerts and existing events.
 * Deterministic order: inserts, patches, markOk, markPending, deletes.
 */
export function planReconcile(input: ReconcileInput): ReconcileAction[] {
  const inserts: ReconcileAction[] = [];
  const patches: ReconcileAction[] = [];
  const oks: ReconcileAction[] = [];
  const pendings: ReconcileAction[] = [];
  const deletes: ReconcileAction[] = [];

  const live = input.existing.filter((e) => e.hdKind === 'deadline' && e.status !== 'cancelled');
  const byKey = new Map<string, CalEvent>();
  for (const e of live) byKey.set(evKey(e.calendarId, e.id), e);
  const consumed = new Set<string>();

  const tasksById = new Map<string, Task>();
  for (const t of input.tasks) tasksById.set(t.id, t);

  /** (task, recipient) pairs that have a spec this run. */
  const specced = new Set<string>();
  /** (task, recipient) pairs that want an alert but are blocked (recipient not set up). */
  const blockedPairs = new Set<string>();

  const sortedTasks = [...tasksById.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const task of sortedTasks) {
    const desired = desiredAlerts(task, input.profiles, input.household, { appUrl: input.appUrl });
    for (const base of desired.specs) {
      let spec = base;
      // Another device may already have created a newer version: adopt the highest one we can see.
      let maxSeen = 0;
      for (const e of live) {
        if (e.calendarId !== spec.calendarId) continue;
        const v = versionOf(e, task.id, spec.recipient);
        if (v != null && v > maxSeen) maxSeen = v;
      }
      if (maxSeen > spec.version) spec = specWithVersion(spec, maxSeen);
      let event = byKey.get(evKey(spec.calendarId, spec.eventId));
      const stored = task.alerts[spec.recipient];
      if (!event && stored?.state === 'ok' && stored.eventId === spec.eventId && stored.calendarId === spec.calendarId) {
        // The stored 'ok' event is gone (cancelled tombstone): its id can't be reused.
        spec = specWithVersion(spec, spec.version + 1);
        event = byKey.get(evKey(spec.calendarId, spec.eventId));
      }
      specced.add(trKey(task.id, spec.recipient));
      if (!event) {
        inserts.push({ type: 'insert', spec });
        continue;
      }
      consumed.add(evKey(event.calendarId, event.id));
      if (alertMatchesSpec(event, spec)) {
        if (!alertIsOkFor(stored, spec)) {
          oks.push({ type: 'markOk', taskId: task.id, recipient: spec.recipient, alert: okAlert(spec, input.now) });
        }
      } else {
        patches.push({ type: 'patch', spec, event });
      }
    }
    for (const b of desired.blocked) {
      blockedPairs.add(trKey(task.id, b.recipient));
      if (task.alerts[b.recipient]?.state !== 'pending') {
        pendings.push({ type: 'markPending', taskId: task.id, recipient: b.recipient, reason: b.reason });
      }
    }
  }

  const leftovers = live
    .filter((e) => !consumed.has(evKey(e.calendarId, e.id)))
    .sort((a, b) => (a.calendarId === b.calendarId ? (a.id < b.id ? -1 : 1) : a.calendarId < b.calendarId ? -1 : 1));
  for (const event of leftovers) {
    const taskId = event.hdTaskId;
    const recipient = isRole(event.hdFor) ? event.hdFor : null;
    const task = taskId ? tasksById.get(taskId) : undefined;
    let reason: OrphanReason;
    if (!task) reason = 'task-missing';
    else if (task.deletedAt != null) reason = 'task-deleted';
    else if (task.status !== 'open') reason = 'task-done';
    else if (!task.dueDate) reason = 'no-due-date';
    else if (!recipient || !task.assignees.includes(recipient)) reason = 'unassigned';
    else if (blockedPairs.has(trKey(task.id, recipient))) continue; // profile not loaded / not set up: never delete
    else if (specced.has(trKey(task.id, recipient))) reason = 'superseded';
    else continue;
    deletes.push({ type: 'delete', event, taskId: taskId ?? null, recipient, reason });
  }

  return [...inserts, ...patches, ...oks, ...pendings, ...deletes];
}

/**
 * Server-side confirmation for a delete candidate. `serverTask` is the fresh server read
 * (getTaskFromServer); null means the task document does not exist. True only when the server
 * agrees the event is not wanted: task missing/deleted/done/undated, recipient unassigned, or the
 * server's alert for that recipient points at a different, not-older event. Never true while the
 * recipient still wants an alert but is not set up (profile data may simply be incomplete).
 */
export function serverConfirmsOrphan(
  event: CalEvent,
  serverTask: Task | null,
  profiles: Partial<Record<Role, UserProfile>>,
  household: Household | null,
  opts: { appUrl: string },
): boolean {
  if (event.hdKind !== 'deadline') return false;
  if (serverTask == null) return true;
  if (event.hdTaskId != null && serverTask.id !== event.hdTaskId) return false;
  if (!taskWantsAlerts(serverTask)) return true;
  const recipient = isRole(event.hdFor) ? event.hdFor : null;
  if (!recipient || !serverTask.assignees.includes(recipient)) return true;
  const desired = desiredAlerts(serverTask, profiles, household, opts);
  if (desired.blocked.some((b) => b.recipient === recipient)) return false;
  const spec = desired.specs.find((s) => s.recipient === recipient);
  if (!spec) return false;
  if (spec.eventId === event.id && spec.calendarId === event.calendarId) return false;
  if (event.calendarId === spec.calendarId) {
    const v = versionOf(event, serverTask.id, recipient);
    // A newer version than the server knows about was created by another device: keep it.
    if (v != null && v >= spec.version) return false;
  }
  return true;
}

/** True when the task's alert for `role` needs attention in the UI (state pending/error while the task wants an alert). */
export function alertNeedsAttention(task: Task, role: Role): boolean {
  if (!taskWantsAlerts(task) || !task.assignees.includes(role)) return false;
  const a = task.alerts[role];
  return a == null || a.state === 'pending' || a.state === 'error';
}
