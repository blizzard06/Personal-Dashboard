/**
 * In-memory fakes of CalendarClient, DataStore and TokenBroker for reconciler tests.
 * OWNER: alerts-builder (test-only). The fake calendar mimics the Google behaviours the reconciler
 * depends on: deleted events stay as 'cancelled' tombstones whose ids can never be inserted again
 * (409), getEvent returns tombstones, list calls hide them, timed dateTimes come back with an offset.
 */
import type { CalendarClient, DataStore, GoogleEventBody, GoogleScopeSet, TokenBroker } from '../backend';
import type { CalEvent, CalendarSource, Role, Task, TaskAlert, UserProfile } from '../../domain/types';
import { GoogleApiError } from '../google/errors';
import { dayjs } from '../../domain/time';
import { defaultProfile } from '../../domain/defaults';

export const NOW = new Date('2026-11-28T09:00:00.000Z');
export const APP_URL = 'https://duo.example.app';
export const CAL_A = 'deadlines-a@group.calendar.google.com';
export const CAL_B = 'deadlines-b@group.calendar.google.com';

export function profile(role: Role, patch: Partial<UserProfile> = {}): UserProfile {
  const name = role === 'A' ? 'Asha' : 'Ben';
  return {
    ...defaultProfile({ uid: `uid-${name.toLowerCase()}`, role, email: `${name.toLowerCase()}@example.com`, displayName: name, timeZone: 'Europe/London', now: NOW.toISOString() }),
    deadlinesCalendarId: role === 'A' ? CAL_A : CAL_B,
    ...patch,
  };
}

let seq = 0;
export function task(patch: Partial<Task> = {}): Task {
  seq++;
  return {
    id: `task-${seq}`, title: 'Renew car insurance', notes: '', list: 'ours', assignees: ['A', 'B'], categoryId: null,
    dueDate: '2026-12-15', dueTime: '17:00', timeZone: 'Europe/London', status: 'open', completedAt: null, completedBy: null,
    sourceDocId: null, createdBy: 'A', createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), sortOrder: seq,
    alerts: {}, repeat: null, deletedAt: null,
    ...patch,
  };
}

export function pending(version = 1): TaskAlert {
  return { calendarId: null, eventId: null, version, state: 'pending', lastError: null, syncedAt: null };
}

// ---------------------------------------------------------------------------------------------
// Calendar

interface StoredEvent { calendarId: string; id: string; body: GoogleEventBody; status: 'confirmed' | 'cancelled' }
type Op = 'insertEvent' | 'getEvent' | 'patchEvent' | 'deleteEvent' | 'listByPrivateProperty' | 'listEvents' | 'moveEvent';
interface Failure { op: Op; error: Error; times: number; calendarId?: string; eventId?: string }

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

function toGoogleDateTime(p: unknown): CalEvent['start'] {
  if (!isObj(p)) return {};
  const dateTime = typeof p.dateTime === 'string' ? p.dateTime : undefined;
  const timeZone = typeof p.timeZone === 'string' ? p.timeZone : undefined;
  const date = typeof p.date === 'string' ? p.date : undefined;
  if (dateTime && timeZone && !/(Z|[+-]\d{2}:\d{2})$/.test(dateTime)) {
    // Google returns the instant with an offset, plus the zone it was written with.
    return { dateTime: dayjs.tz(dateTime, timeZone).format('YYYY-MM-DDTHH:mm:ssZ'), timeZone };
  }
  return { ...(dateTime ? { dateTime } : {}), ...(date ? { date } : {}), ...(timeZone ? { timeZone } : {}) };
}

export function storedToCalEvent(e: StoredEvent, source: CalendarSource): CalEvent {
  const b = e.body;
  const priv = isObj(b.extendedProperties) && isObj(b.extendedProperties.private) ? (b.extendedProperties.private as Record<string, string>) : {};
  const start = toGoogleDateTime(b.start);
  return {
    id: e.id, calendarId: e.calendarId, source,
    summary: typeof b.summary === 'string' ? b.summary : '',
    description: typeof b.description === 'string' ? b.description : '',
    location: '', start, end: toGoogleDateTime(b.end), allDay: !start.dateTime && !!start.date,
    htmlLink: `https://calendar.google.com/event?eid=${e.id}`, iCalUID: `${e.id}@google.com`,
    recurringEventId: null, originalStartTime: null, organizerSelf: true, eventType: 'default', status: e.status,
    isPrivateHidden: false, showOnShared: null,
    hdKind: priv.hdKind === 'deadline' ? 'deadline' : null,
    hdTaskId: priv.hdTaskId ?? null,
    hdFor: priv.hdFor === 'A' || priv.hdFor === 'B' ? priv.hdFor : null,
    selfResponse: null,
  };
}

export class FakeCalendar implements CalendarClient {
  readonly events = new Map<string, StoredEvent>();
  readonly calls: { op: Op; calendarId: string; eventId?: string }[] = [];
  private failures: Failure[] = [];
  private revoked = new Set<string>();
  /** Runs before every call (e.g. to simulate another device writing concurrently). */
  beforeCall: ((op: Op, calendarId: string, eventId?: string) => void) | null = null;

  private key(calendarId: string, id: string) {
    return `${calendarId}|${id}`;
  }

  private sourceOf(calendarId: string): CalendarSource {
    return calendarId === CAL_B ? 'deadlinesB' : 'deadlinesA';
  }

  /** Makes the next `times` calls of `op` (optionally for one calendar/event) throw `error`. */
  fail(op: Op, error: Error, opts: { times?: number; calendarId?: string; eventId?: string } = {}) {
    this.failures.push({ op, error, times: opts.times ?? 1, calendarId: opts.calendarId, eventId: opts.eventId });
  }

  /** Simulates the owner removing sharing: every call on that calendar → 404 sharingRevoked-like. */
  revoke(calendarId: string) {
    this.revoked.add(calendarId);
  }

  private enter(op: Op, calendarId: string, eventId?: string) {
    this.calls.push({ op, calendarId, eventId });
    this.beforeCall?.(op, calendarId, eventId);
    if (this.revoked.has(calendarId)) {
      throw new GoogleApiError(404, 'Not Found', 'notFound', 'sharingRevoked', { calendarId });
    }
    const f = this.failures.find((x) => x.op === op && (!x.calendarId || x.calendarId === calendarId) && (!x.eventId || x.eventId === eventId));
    if (f) {
      f.times--;
      if (f.times <= 0) this.failures = this.failures.filter((x) => x !== f);
      throw f.error;
    }
  }

  /** Puts an event straight into the fake (as if created elsewhere). */
  put(calendarId: string, body: GoogleEventBody, status: 'confirmed' | 'cancelled' = 'confirmed') {
    const id = String(body.id);
    this.events.set(this.key(calendarId, id), { calendarId, id, body: structuredClone(body), status });
  }

  /** Deletes an event as the Google Calendar app would (leaves a cancelled tombstone). */
  deleteByHand(calendarId: string, id: string) {
    const e = this.events.get(this.key(calendarId, id));
    if (e) e.status = 'cancelled';
  }

  live(calendarId?: string): StoredEvent[] {
    return [...this.events.values()].filter((e) => e.status === 'confirmed' && (!calendarId || e.calendarId === calendarId));
  }

  liveEvent(calendarId: string, id: string): CalEvent | null {
    const e = this.events.get(this.key(calendarId, id));
    return e && e.status === 'confirmed' ? storedToCalEvent(e, this.sourceOf(calendarId)) : null;
  }

  count(op: Op) {
    return this.calls.filter((c) => c.op === op).length;
  }

  async listCalendars() {
    return [];
  }

  async listEvents(calendarId: string, source: CalendarSource) {
    this.enter('listEvents', calendarId);
    return this.live(calendarId).map((e) => storedToCalEvent(e, source));
  }

  async getEvent(calendarId: string, eventId: string, source: CalendarSource) {
    this.enter('getEvent', calendarId, eventId);
    const e = this.events.get(this.key(calendarId, eventId));
    return e ? storedToCalEvent(e, source) : null;
  }

  async insertEvent(calendarId: string, body: GoogleEventBody) {
    const id = typeof body.id === 'string' ? body.id : crypto.randomUUID().replace(/-/g, '');
    this.enter('insertEvent', calendarId, id);
    if (this.events.has(this.key(calendarId, id))) {
      throw new GoogleApiError(409, 'The requested identifier already exists.', 'duplicate');
    }
    this.events.set(this.key(calendarId, id), { calendarId, id, body: structuredClone({ ...body, id }), status: 'confirmed' });
    return { id };
  }

  async patchEvent(calendarId: string, eventId: string, patch: GoogleEventBody) {
    this.enter('patchEvent', calendarId, eventId);
    const e = this.events.get(this.key(calendarId, eventId));
    if (!e) throw new GoogleApiError(404, 'Not Found', 'notFound');
    e.body = { ...e.body, ...structuredClone(patch) };
    if (patch.status === 'confirmed') e.status = 'confirmed';
  }

  async deleteEvent(calendarId: string, eventId: string) {
    this.enter('deleteEvent', calendarId, eventId);
    const e = this.events.get(this.key(calendarId, eventId));
    if (!e) throw new GoogleApiError(404, 'Not Found', 'notFound');
    if (e.status === 'cancelled') throw new GoogleApiError(410, 'Resource has been deleted', 'deleted');
    e.status = 'cancelled';
  }

  async moveEvent(calendarId: string, eventId: string) {
    this.enter('moveEvent', calendarId, eventId);
  }

  async listByPrivateProperty(calendarId: string, source: CalendarSource, key: string, value: string) {
    this.enter('listByPrivateProperty', calendarId);
    return this.live(calendarId)
      .map((e) => storedToCalEvent(e, source))
      .filter((e) => {
        const raw = this.events.get(this.key(calendarId, e.id))?.body.extendedProperties;
        const priv = isObj(raw) && isObj(raw.private) ? raw.private : {};
        return priv[key] === value;
      });
  }

  async whoAmI() {
    return { email: 'asha@example.com', sub: 'sub-asha' };
  }
}

// ---------------------------------------------------------------------------------------------
// DataStore

type LogEntry = Parameters<DataStore['appendReconcilerLog']>[0];

const unused = (name: string) => () => {
  throw new Error(`FakeStore.${name} is not used by the reconciler`);
};

export class FakeStore implements DataStore {
  readonly tasks = new Map<string, Task>();
  readonly logs: LogEntry[] = [];
  readonly alertWrites: { taskId: string; role: Role; alert: TaskAlert }[] = [];
  /** Override the server read (e.g. to throw, or to return a different view than the listener). */
  serverRead: ((id: string) => Promise<Task | null>) | null = null;
  serverReads: string[] = [];

  constructor(tasks: Task[] = []) {
    for (const t of tasks) this.tasks.set(t.id, structuredClone(t));
  }

  /** Listener view: non-deleted tasks (like watchTasks). */
  listenerTasks(): Task[] {
    return [...this.tasks.values()].filter((t) => t.deletedAt == null).map((t) => structuredClone(t));
  }

  get(id: string): Task {
    const t = this.tasks.get(id);
    if (!t) throw new Error(`no task ${id}`);
    return t;
  }

  update(id: string, patch: Partial<Task>) {
    this.tasks.set(id, { ...this.get(id), ...patch });
  }

  async getTaskFromServer(id: string) {
    this.serverReads.push(id);
    if (this.serverRead) return this.serverRead(id);
    const t = this.tasks.get(id);
    return t ? structuredClone(t) : null;
  }

  async setTaskAlert(taskId: string, role: Role, alert: TaskAlert) {
    this.alertWrites.push({ taskId, role, alert });
    const t = this.tasks.get(taskId);
    if (t) this.tasks.set(taskId, { ...t, alerts: { ...t.alerts, [role]: alert } });
  }

  async appendReconcilerLog(entry: LogEntry) {
    this.logs.push(entry);
  }

  watchProfiles = unused('watchProfiles');
  updateMyProfile = unused('updateMyProfile');
  watchHousehold = unused('watchHousehold');
  updateHousehold = unused('updateHousehold');
  watchCategories = unused('watchCategories');
  createCategory = unused('createCategory');
  updateCategory = unused('updateCategory');
  moveCategory = unused('moveCategory');
  deleteCategory = unused('deleteCategory');
  watchTasks = unused('watchTasks');
  watchRecentlyDeleted = unused('watchRecentlyDeleted');
  createTask = unused('createTask');
  updateTask = unused('updateTask');
  softDeleteTask = unused('softDeleteTask');
  restoreTask = unused('restoreTask');
  watchDocuments = unused('watchDocuments');
  createDocument = unused('createDocument');
  updateDocument = unused('updateDocument');
  softDeleteDocument = unused('softDeleteDocument');
  signOutOtherDevices = unused('signOutOtherDevices');
}

// ---------------------------------------------------------------------------------------------
// Tokens

export class FakeTokens implements TokenBroker {
  has: Record<GoogleScopeSet, boolean> = { calendar: true, drive: true };
  private listeners = new Set<() => void>();
  hasToken(set: GoogleScopeSet) {
    return this.has[set];
  }
  async getToken(set: GoogleScopeSet, o: { interactive: boolean }) {
    if (!this.has[set] && !o.interactive) throw new GoogleApiError(401, 'no token', 'no_token', 'auth');
    this.has[set] = true;
    return `token-${set}`;
  }
  grantedScopes() {
    return [];
  }
  confirm() {}
  async reject() {}
  scopesOf() {
    return [];
  }
  onChange(cb: () => void) {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }
  async disconnect() {
    this.has = { calendar: false, drive: false };
  }
}
