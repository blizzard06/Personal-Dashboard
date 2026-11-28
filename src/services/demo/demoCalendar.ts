/**
 * In-memory Google Calendar for the demo backend. OWNER: data-builder.
 * Faithful to the Calendar API behaviours the app relies on:
 * - events are stored Google-shaped (RawEvent) per calendar and normalised on read with the same
 *   normaliseGoogleEvent as the live client;
 * - listEvents expands recurring series like singleEvents=true (instance ids `<id>_<UTC basic>`,
 *   recurringEventId, originalStartTime; exceptions replace instances; instances inherit the
 *   series' extendedProperties) and leaves out cancelled events (showDeleted=false);
 * - insertEvent with an id that already exists — even a deleted one — fails with 409;
 * - deleteEvent leaves a 'cancelled' tombstone that getEvent still returns; deleting it again is a
 *   no-op (the live client treats 410 as done);
 * - per-viewer access: own calendars 'owner', the partner's primary/extras 'reader' (private
 *   events show as busy only, writes 403), Ours and the partner's Deadlines 'writer';
 * - organizer.self / attendees[].self are relative to the calendar the copy is on, like Google.
 * Every method throws GoogleApiError like the live client (401 'auth' without a calendar token).
 * Only FREQ=DAILY/WEEKLY recurrence (INTERVAL, COUNT, UNTIL) is expanded — enough for demo data.
 */
import type { CalendarClient, CalendarListEntry, GoogleEventBody } from '../backend';
import type { CalEvent, CalendarSource, Role } from '../../domain/types';
import { normaliseGoogleEvent } from '../../domain/calendarMerge';
import { addDays, daysBetween, formatTime, localDateOf, zonedToInstant } from '../../domain/time';
import { GoogleApiError, asSharingRevoked } from '../google/errors';

export interface RawEventTime { dateTime?: string; date?: string; timeZone?: string }
export interface RawAttendee { email: string; displayName?: string; responseStatus: 'accepted' | 'declined' | 'tentative' | 'needsAction'; organizer?: boolean }
/** A Google-shaped event as stored by the demo calendar. */
export interface RawEvent {
  id: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  summary?: string;
  description?: string;
  location?: string;
  start: RawEventTime;
  end: RawEventTime;
  iCalUID: string;
  htmlLink: string;
  visibility?: 'default' | 'public' | 'private' | 'confidential';
  organizer: { email: string; displayName?: string };
  attendees?: RawAttendee[];
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: RawEventTime;
  extendedProperties?: { private?: Record<string, string>; shared?: Record<string, string> };
  eventType: string;
  transparency?: 'opaque' | 'transparent';
  reminders?: { useDefault: boolean; overrides?: { method: string; minutes: number }[] };
  created: string;
  updated: string;
  [extra: string]: unknown;
}

export type DemoCalendarKind = 'primary' | 'extra' | 'ours' | 'deadlines';
export interface DemoCalendarMeta {
  id: string;
  summary: string;
  owner: Role;
  kind: DemoCalendarKind;
  timeZone: string;
  /** The OWNER's default reminders (others see none: e.g. the partner's Deadlines calendar is silent for me). */
  defaultReminders: { method: 'popup' | 'email'; minutes: number }[];
}
export interface DemoCalendarState {
  calendars: DemoCalendarMeta[];
  events: Record<string, RawEvent[]>;
}

export interface DemoCalendarDeps {
  state: () => DemoCalendarState;
  /** Mutates the calendar state and persists it. */
  mutate: (fn: (s: DemoCalendarState) => void) => void;
  viewer: () => Role;
  viewerEmail: () => string;
  hasToken: () => boolean;
  hasAnyToken: () => boolean;
  delay: () => Promise<void>;
  now: () => Date;
}

const MAX_INSTANCES = 400;
const ID_RE = /^[a-v0-9]{5,1024}$/;

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v);

/** Google-style patch: objects merge recursively, arrays/primitives replace, null removes. */
export function mergePatch(target: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) delete out[k];
    else if (isObj(v) && isObj(out[k])) out[k] = mergePatch(out[k] as Record<string, unknown>, v);
    else out[k] = clone(v);
  }
  return out;
}

/** Random Google-valid event id (base32hex alphabet). */
export function randomEventId(): string {
  const alphabet = '0123456789abcdefghijklmnopqrstuv';
  let s = '';
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  for (const b of bytes) s += alphabet[b % 32];
  return s;
}

function startMs(t: RawEventTime, zone: string): number {
  if (t.dateTime) return Date.parse(t.dateTime);
  if (t.date) return Date.parse(zonedToInstant(t.date, '00:00', t.timeZone ?? zone));
  return NaN;
}

function utcBasic(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

interface Rule { freq: 'DAILY' | 'WEEKLY'; interval: number; count: number | null; untilMs: number | null }

function parseRule(recurrence: string[] | undefined): Rule | null {
  const line = recurrence?.find((r) => r.startsWith('RRULE:'));
  if (!line) return null;
  const parts = new Map(line.slice(6).split(';').map((p) => {
    const [k, v] = p.split('=');
    return [k ?? '', v ?? ''] as const;
  }));
  const freq = parts.get('FREQ');
  if (freq !== 'DAILY' && freq !== 'WEEKLY') return null;
  const interval = Math.max(1, Number(parts.get('INTERVAL') ?? 1) || 1);
  const count = parts.has('COUNT') ? Math.max(0, Number(parts.get('COUNT')) || 0) : null;
  let untilMs: number | null = null;
  const until = parts.get('UNTIL');
  if (until) {
    const m = until.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/);
    if (m) untilMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 23), Number(m[5] ?? 59), Number(m[6] ?? 59));
  }
  return { freq, interval, count, untilMs };
}

/** Instances of a recurring master (before exceptions are applied). */
export function expandSeries(master: RawEvent, zone: string): RawEvent[] {
  const rule = parseRule(master.recurrence);
  if (!rule) return [];
  const step = (rule.freq === 'WEEKLY' ? 7 : 1) * rule.interval;
  const tz = master.start.timeZone ?? zone;
  const max = Math.min(rule.count ?? MAX_INSTANCES, MAX_INSTANCES);
  const out: RawEvent[] = [];
  const base: RawEvent = { ...clone(master), recurringEventId: master.id };
  delete base.recurrence;
  if (master.start.dateTime && master.end.dateTime) {
    const firstDate = localDateOf(master.start.dateTime, tz);
    const time = formatTime(master.start.dateTime, tz);
    const durMs = Date.parse(master.end.dateTime) - Date.parse(master.start.dateTime);
    for (let k = 0; k < max; k++) {
      const s = zonedToInstant(addDays(firstDate, k * step), time, tz);
      if (rule.untilMs != null && Date.parse(s) > rule.untilMs) break;
      const e = new Date(Date.parse(s) + durMs).toISOString();
      out.push({
        ...clone(base), id: `${master.id}_${utcBasic(s)}`,
        start: { dateTime: s, timeZone: tz }, end: { dateTime: e, timeZone: master.end.timeZone ?? tz },
        originalStartTime: { dateTime: s, timeZone: tz },
      });
    }
  } else if (master.start.date && master.end.date) {
    const days = Math.max(1, daysBetween(master.start.date, master.end.date));
    for (let k = 0; k < max; k++) {
      const d = addDays(master.start.date, k * step);
      if (rule.untilMs != null && Date.parse(`${d}T00:00:00Z`) > rule.untilMs) break;
      out.push({
        ...clone(base), id: `${master.id}_${d.replace(/-/g, '')}`,
        start: { date: d }, end: { date: addDays(d, days) }, originalStartTime: { date: d },
      });
    }
  }
  return out;
}

/** All event copies on one calendar as singleEvents=true would return them (cancelled included). */
export function expandCalendar(events: readonly RawEvent[], zone: string): RawEvent[] {
  const exceptions = new Map(events.filter((e) => e.recurringEventId).map((e) => [e.id, e] as const));
  const out: RawEvent[] = [];
  for (const e of events) {
    if (e.recurringEventId) continue;
    if (!e.recurrence) {
      out.push(e);
      continue;
    }
    if (e.status === 'cancelled') continue;
    for (const inst of expandSeries(e, zone)) out.push(exceptions.get(inst.id) ?? inst);
  }
  return out;
}

function noToken(): GoogleApiError {
  return new GoogleApiError(401, 'Not connected to Google yet. Tap Load calendar or Reconnect Google.', 'no_token', 'auth');
}

export function createDemoCalendarClient(deps: DemoCalendarDeps): CalendarClient {
  function calendar(id: string): DemoCalendarMeta | undefined {
    return deps.state().calendars.find((c) => c.id === id);
  }
  function accessRole(cal: DemoCalendarMeta): 'owner' | 'writer' | 'reader' {
    if (cal.owner === deps.viewer()) return 'owner';
    return cal.kind === 'ours' || cal.kind === 'deadlines' ? 'writer' : 'reader';
  }
  async function begin(): Promise<void> {
    if (!deps.hasToken()) throw noToken();
    await deps.delay();
    if (!deps.hasToken()) throw noToken();
  }
  function readable(calendarId: string, op: 'list' | 'get'): DemoCalendarMeta {
    const cal = calendar(calendarId);
    if (!cal) {
      const e = new GoogleApiError(404, 'Not Found', 'notFound');
      throw op === 'list' ? asSharingRevoked(e, calendarId) : e;
    }
    return cal;
  }
  function writable(calendarId: string): DemoCalendarMeta {
    const cal = calendar(calendarId);
    if (!cal) throw asSharingRevoked(new GoogleApiError(404, 'Not Found', 'notFound'), calendarId);
    if (accessRole(cal) === 'reader') {
      throw asSharingRevoked(new GoogleApiError(403, 'You need to have writer access to this calendar.', 'requiredAccessLevel'), calendarId);
    }
    return cal;
  }
  const eventsOf = (calendarId: string): RawEvent[] => deps.state().events[calendarId] ?? [];

  /** The copy as the viewer sees it: self flags relative to this calendar; private details hidden from readers. */
  function present(raw: RawEvent, cal: DemoCalendarMeta): Record<string, unknown> {
    const copy = clone(raw) as Record<string, unknown> & RawEvent;
    copy.organizer = { ...raw.organizer, self: raw.organizer.email === cal.id } as RawEvent['organizer'];
    if (raw.attendees) copy.attendees = raw.attendees.map((a) => ({ ...a, self: a.email === cal.id }));
    const hidden = (raw.visibility === 'private' || raw.visibility === 'confidential') && accessRole(cal) === 'reader';
    if (!hidden) return copy;
    const minimal: Record<string, unknown> = {
      kind: 'calendar#event', id: raw.id, status: raw.status, htmlLink: raw.htmlLink, iCalUID: raw.iCalUID,
      start: clone(raw.start), end: clone(raw.end), visibility: raw.visibility, eventType: raw.eventType,
      organizer: { email: raw.organizer.email, self: raw.organizer.email === cal.id }, transparency: raw.transparency,
    };
    if (raw.recurringEventId) minimal.recurringEventId = raw.recurringEventId;
    if (raw.originalStartTime) minimal.originalStartTime = clone(raw.originalStartTime);
    return minimal;
  }

  function normalise(raw: RawEvent, cal: DemoCalendarMeta, source: CalendarSource): CalEvent | null {
    return normaliseGoogleEvent(present(raw, cal), source, cal.id);
  }

  /** Finds an event copy by id, including not-yet-materialised instances of a series. */
  function find(calendarId: string, eventId: string, cal: DemoCalendarMeta): { raw: RawEvent; stored: boolean } | null {
    const list = eventsOf(calendarId);
    const direct = list.find((e) => e.id === eventId);
    if (direct) return { raw: direct, stored: true };
    const sep = eventId.lastIndexOf('_');
    if (sep <= 0) return null;
    const master = list.find((e) => e.id === eventId.slice(0, sep) && e.recurrence);
    if (!master) return null;
    const inst = expandSeries(master, cal.timeZone).find((i) => i.id === eventId);
    return inst ? { raw: master.status === 'cancelled' ? { ...inst, status: 'cancelled' } : inst, stored: false } : null;
  }

  function replace(calendarId: string, ev: RawEvent) {
    deps.mutate((s) => {
      const list = s.events[calendarId] ?? [];
      const i = list.findIndex((e) => e.id === ev.id);
      s.events[calendarId] = i >= 0 ? list.map((e, j) => (j === i ? ev : e)) : [...list, ev];
    });
  }

  return {
    async listCalendars() {
      await begin();
      const me = deps.viewer();
      return deps.state().calendars.map((cal): CalendarListEntry => {
        const mine = cal.owner === me;
        const partnerDeadlines = cal.kind === 'deadlines' && !mine;
        return {
          id: cal.id,
          summary: cal.summary,
          accessRole: accessRole(cal),
          primary: mine && cal.kind === 'primary',
          selected: !partnerDeadlines,
          hidden: false,
          defaultReminders: mine || cal.kind === 'ours' ? clone(cal.defaultReminders) : [],
        };
      });
    },

    async listEvents(calendarId, source, timeMin, timeMax) {
      await begin();
      const cal = readable(calendarId, 'list');
      const lo = Date.parse(timeMin);
      const hi = Date.parse(timeMax);
      return expandCalendar(eventsOf(calendarId), cal.timeZone)
        .filter((e) => e.status !== 'cancelled')
        .filter((e) => startMs(e.end, cal.timeZone) > lo && startMs(e.start, cal.timeZone) < hi)
        .sort((a, b) => startMs(a.start, cal.timeZone) - startMs(b.start, cal.timeZone))
        .map((e) => normalise(e, cal, source))
        .filter((e): e is CalEvent => e != null);
    },

    async getEvent(calendarId, eventId, source) {
      await begin();
      const cal = calendar(calendarId);
      if (!cal) return null;
      const hit = find(calendarId, eventId, cal);
      return hit ? normalise(hit.raw, cal, source) : null;
    },

    async insertEvent(calendarId, body: GoogleEventBody) {
      await begin();
      const cal = writable(calendarId);
      const id = typeof body.id === 'string' && body.id ? body.id : randomEventId();
      if (!ID_RE.test(id)) throw new GoogleApiError(400, 'Invalid resource id value.', 'invalid');
      if (!isObj(body.start) || !isObj(body.end)) throw new GoogleApiError(400, 'Missing end time.', 'required');
      // Google never reuses an id, not even of a deleted (cancelled) event.
      if (eventsOf(calendarId).some((e) => e.id === id)) throw new GoogleApiError(409, 'The requested identifier already exists.', 'duplicate');
      const stamp = deps.now().toISOString();
      const raw: RawEvent = {
        ...(clone(body) as Record<string, unknown>),
        id,
        status: body.status === 'tentative' ? 'tentative' : 'confirmed',
        start: clone(body.start) as RawEventTime,
        end: clone(body.end) as RawEventTime,
        iCalUID: `${id}@google.com`,
        htmlLink: `https://calendar.google.com/calendar/event?eid=demo-${id}`,
        organizer: { email: calendarId },
        eventType: typeof body.eventType === 'string' ? body.eventType : 'default',
        created: stamp,
        updated: stamp,
      };
      replace(calendarId, raw);
      return { id };
    },

    async patchEvent(calendarId, eventId, patch) {
      await begin();
      const cal = writable(calendarId);
      const hit = find(calendarId, eventId, cal);
      if (!hit) throw new GoogleApiError(404, 'Not Found', 'notFound');
      const clean: Record<string, unknown> = { ...patch };
      for (const k of ['id', 'iCalUID', 'recurringEventId', 'originalStartTime', 'organizer', 'created', 'htmlLink']) delete clean[k];
      const next = mergePatch(hit.raw as Record<string, unknown>, clean) as RawEvent;
      next.updated = deps.now().toISOString();
      replace(calendarId, next);
    },

    async deleteEvent(calendarId, eventId) {
      await begin();
      const cal = writable(calendarId);
      const hit = find(calendarId, eventId, cal);
      if (!hit) throw new GoogleApiError(404, 'Not Found', 'notFound');
      if (hit.raw.status === 'cancelled') return; // 410 Gone in Google; the live client treats it as done
      replace(calendarId, { ...hit.raw, status: 'cancelled', updated: deps.now().toISOString() });
    },

    async moveEvent(calendarId, eventId, destinationCalendarId) {
      await begin();
      const cal = writable(calendarId);
      writable(destinationCalendarId);
      const hit = find(calendarId, eventId, cal);
      if (!hit || hit.raw.status === 'cancelled') throw new GoogleApiError(404, 'Not Found', 'notFound');
      if (hit.raw.recurringEventId) throw new GoogleApiError(400, 'Cannot change the organizer of an instance.', 'cannotChangeOrganizerOfInstance');
      if (hit.raw.eventType !== 'default') throw new GoogleApiError(400, 'This event type cannot be moved.', 'eventTypeRestriction');
      if (hit.raw.organizer.email !== calendarId) throw new GoogleApiError(403, 'Only the organizer can move this event.', 'forbidden');
      if (eventsOf(destinationCalendarId).some((e) => e.id === eventId)) throw new GoogleApiError(409, 'The requested identifier already exists.', 'duplicate');
      const moved: RawEvent = { ...clone(hit.raw), organizer: { email: destinationCalendarId }, updated: deps.now().toISOString() };
      deps.mutate((s) => {
        s.events[calendarId] = (s.events[calendarId] ?? []).filter((e) => e.id !== eventId);
        s.events[destinationCalendarId] = [...(s.events[destinationCalendarId] ?? []), moved];
      });
    },

    async listByPrivateProperty(calendarId, source, key, value) {
      await begin();
      const cal = readable(calendarId, 'list');
      return eventsOf(calendarId)
        .filter((e) => e.status !== 'cancelled' && e.extendedProperties?.private?.[key] === value)
        .map((e) => normalise(e, cal, source))
        .filter((e): e is CalEvent => e != null);
    },

    async whoAmI(token?: string) {
      if (!deps.hasAnyToken() && !(token ?? '').startsWith('demo-token-')) throw noToken();
      await deps.delay();
      const email = deps.viewerEmail();
      return { email, sub: `demo-sub-${email.split('@')[0] ?? 'user'}` };
    },
  };
}
