/**
 * Google Calendar v3 REST client (fetch). OWNER: alerts-builder.
 * - Uses tokens.getToken('calendar', {interactive:false}); 401 → GoogleApiError kind 'auth'.
 * - listEvents: singleEvents=true, showDeleted=false, maxResults 2500, follows nextPageToken;
 *   results normalised with calendarMerge.normaliseGoogleEvent.
 * - getEvent returns cancelled events too (status 'cancelled'); 404/410 → null.
 * - insert/patch/delete/move always with sendUpdates=none. insert 409 → GoogleApiError(409).
 * - Exponential backoff on 429 / 403 rateLimit / 5xx (max 3 tries) — see http.ts.
 * - 403/404 on a whole calendar (list, insert) → GoogleApiError kind 'sharingRevoked' with
 *   `calendarId`; 403 forbidden on patch/delete/move of an event → 'sharingRevoked' too.
 * - whoAmI: https://www.googleapis.com/oauth2/v3/userinfo (email, sub); falls back to
 *   calendarList/primary (email only) when the token has no openid/email scope.
 */
import type { CalendarClient, CalendarListEntry, GoogleEventBody, TokenBroker } from '../backend';
import type { CalEvent, CalendarSource, Role } from '../../domain/types';
import { normaliseGoogleEvent } from '../../domain/calendarMerge';
import { GoogleApiError, asSharingRevoked, classifyGoogleError } from './errors';
import { defaultSleep, googleJson, googleRequest, type HttpDeps } from './http';
import { SCOPES } from './scopes';

export interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body?: Blob | null): void;
  abort(): void;
  getResponseHeader(name: string): string | null;
  readonly status: number;
  readonly responseText: string;
  upload: { onprogress: ((ev: { loaded: number; total: number; lengthComputable: boolean }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  ontimeout: (() => void) | null;
}

export interface GoogleClientOptions {
  tokens: TokenBroker;
  fetchImpl?: typeof fetch;
  /** Sleep used between retries (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
  /** Jitter source (tests pass () => 0). */
  random?: () => number;
  /** XMLHttpRequest factory for Drive uploads (progress events). Tests pass a fake. */
  xhrFactory?: () => XhrLike;
}

export const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
export const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

export function httpDeps(opts: GoogleClientOptions): HttpDeps {
  return {
    tokens: opts.tokens,
    fetchImpl: opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init)),
    sleep: opts.sleep ?? defaultSleep,
    random: opts.random ?? Math.random,
  };
}

const enc = encodeURIComponent;

interface RawList<T> { items?: T[]; nextPageToken?: string }
interface RawCalendarListEntry {
  id?: string; summary?: string; summaryOverride?: string; accessRole?: string; primary?: boolean; selected?: boolean; hidden?: boolean;
  defaultReminders?: { method?: string; minutes?: number }[];
}
interface RawEvent {
  id?: string; status?: string; summary?: string; description?: string; location?: string;
  start?: CalEvent['start']; end?: CalEvent['end']; htmlLink?: string; iCalUID?: string;
  recurringEventId?: string; originalStartTime?: { dateTime?: string; date?: string };
  extendedProperties?: { private?: Record<string, string> };
  eventType?: string; organizer?: { self?: boolean };
}

const MAX_PAGES = 20;

function toCalendarListEntry(raw: RawCalendarListEntry): CalendarListEntry | null {
  if (!raw.id) return null;
  return {
    id: raw.id,
    summary: raw.summaryOverride ?? raw.summary ?? raw.id,
    accessRole: raw.accessRole ?? 'none',
    primary: raw.primary === true,
    selected: raw.selected === true,
    hidden: raw.hidden === true,
    defaultReminders: (raw.defaultReminders ?? [])
      .filter((r): r is { method: 'popup' | 'email'; minutes: number } => (r.method === 'popup' || r.method === 'email') && typeof r.minutes === 'number')
      .map((r) => ({ method: r.method, minutes: r.minutes })),
  };
}

/**
 * Minimal normalisation used only when the shared normaliser drops an event we still need to see
 * (a cancelled alert event read back after a 409). Text stays plain strings.
 */
export function minimalCalEvent(raw: unknown, source: CalendarSource, calendarId: string): CalEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as RawEvent;
  if (!r.id) return null;
  const priv = r.extendedProperties?.private ?? {};
  const hdFor = priv.hdFor === 'A' || priv.hdFor === 'B' ? (priv.hdFor as Role) : null;
  const status = r.status === 'cancelled' || r.status === 'tentative' ? r.status : 'confirmed';
  const start = r.start ?? {};
  const end = r.end ?? {};
  return {
    id: r.id, calendarId, source,
    summary: typeof r.summary === 'string' ? r.summary : '',
    description: typeof r.description === 'string' ? r.description : '',
    location: typeof r.location === 'string' ? r.location : '',
    start: { ...start }, end: { ...end },
    allDay: !start.dateTime && !!start.date,
    htmlLink: typeof r.htmlLink === 'string' ? r.htmlLink : '',
    iCalUID: typeof r.iCalUID === 'string' ? r.iCalUID : r.id,
    recurringEventId: r.recurringEventId ?? null,
    originalStartTime: r.originalStartTime?.dateTime ?? r.originalStartTime?.date ?? null,
    organizerSelf: r.organizer?.self === true,
    eventType: r.eventType ?? 'default',
    status,
    isPrivateHidden: false,
    showOnShared: priv.showOnShared === '1' || priv.showOnShared === '0' ? priv.showOnShared : null,
    hdKind: priv.hdKind === 'deadline' ? 'deadline' : null,
    hdTaskId: typeof priv.hdTaskId === 'string' ? priv.hdTaskId : null,
    hdFor,
    selfResponse: null,
  };
}

function normalise(raw: unknown, source: CalendarSource, calendarId: string, keepCancelled: boolean): CalEvent | null {
  const ev = normaliseGoogleEvent(raw, source, calendarId);
  if (ev) return ev;
  if (keepCancelled && raw && typeof raw === 'object' && (raw as RawEvent).status === 'cancelled') {
    return minimalCalEvent(raw, source, calendarId);
  }
  return null;
}

export function createCalendarClient(opts: GoogleClientOptions): CalendarClient {
  const deps = httpDeps(opts);
  const calUrl = (calendarId: string) => `${CALENDAR_API}/calendars/${enc(calendarId)}/events`;

  async function listAll<T>(url: string, query: Record<string, string | number | boolean>, calendarId: string | null): Promise<T[]> {
    const out: T[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      let res: RawList<T>;
      try {
        res = await googleJson<RawList<T>>(deps, url, { set: 'calendar', query: { ...query, pageToken }, context: { calendarId } });
      } catch (e) {
        throw calendarId ? asSharingRevoked(e, calendarId) : e;
      }
      out.push(...(res.items ?? []));
      if (!res.nextPageToken) break;
      pageToken = res.nextPageToken;
    }
    return out;
  }

  /** Event-level writes: 403 forbidden means our access to the calendar changed. */
  function eventWriteError(e: unknown, calendarId: string): unknown {
    if (e instanceof GoogleApiError && e.kind === 'forbidden') return asSharingRevoked(e, calendarId);
    return e;
  }

  return {
    async listCalendars() {
      const items = await listAll<RawCalendarListEntry>(`${CALENDAR_API}/users/me/calendarList`, { maxResults: 250, showHidden: true }, null);
      return items.map(toCalendarListEntry).filter((x): x is CalendarListEntry => x != null);
    },

    async listEvents(calendarId, source, timeMin, timeMax) {
      const items = await listAll<unknown>(calUrl(calendarId), {
        singleEvents: true, showDeleted: false, maxResults: 2500, timeMin, timeMax, orderBy: 'startTime',
      }, calendarId);
      return items.map((raw) => normalise(raw, source, calendarId, false)).filter((e): e is CalEvent => e != null);
    },

    async getEvent(calendarId, eventId, source) {
      try {
        const raw = await googleJson<unknown>(deps, `${calUrl(calendarId)}/${enc(eventId)}`, { set: 'calendar', context: { calendarId } });
        return normalise(raw, source, calendarId, true);
      } catch (e) {
        const k = classifyGoogleError(e);
        if (k === 'notFound' || k === 'gone') return null;
        throw e;
      }
    },

    async insertEvent(calendarId, body: GoogleEventBody) {
      const hasId = typeof body.id === 'string' && body.id !== '';
      try {
        const res = await googleJson<{ id?: string }>(deps, calUrl(calendarId), {
          set: 'calendar', method: 'POST', query: { sendUpdates: 'none' }, body,
          // A deterministic id makes a repeated insert safe (the repeat gets 409, handled by the caller).
          idempotent: hasId, context: { calendarId },
        });
        const id = res.id ?? (hasId ? String(body.id) : '');
        if (!id) throw new GoogleApiError(200, 'Google did not return the new event id.', 'missingId', 'other', { calendarId });
        return { id };
      } catch (e) {
        if (e instanceof GoogleApiError && e.kind === 'notFound') throw asSharingRevoked(e, calendarId);
        throw eventWriteError(e, calendarId);
      }
    },

    async patchEvent(calendarId, eventId, patch) {
      try {
        await googleRequest(deps, `${calUrl(calendarId)}/${enc(eventId)}`, {
          set: 'calendar', method: 'PATCH', query: { sendUpdates: 'none' }, body: patch, context: { calendarId },
        });
      } catch (e) {
        throw eventWriteError(e, calendarId);
      }
    },

    async deleteEvent(calendarId, eventId) {
      try {
        await googleRequest(deps, `${calUrl(calendarId)}/${enc(eventId)}`, {
          set: 'calendar', method: 'DELETE', query: { sendUpdates: 'none' }, context: { calendarId },
        });
      } catch (e) {
        // 410: already deleted (cancelled tombstone) — the goal is reached.
        if (classifyGoogleError(e) === 'gone') return;
        throw eventWriteError(e, calendarId);
      }
    },

    async moveEvent(calendarId, eventId, destinationCalendarId) {
      try {
        await googleRequest(deps, `${calUrl(calendarId)}/${enc(eventId)}/move`, {
          set: 'calendar', method: 'POST', query: { destination: destinationCalendarId, sendUpdates: 'none' },
          // A repeated move after a lost response fails with 404 rather than duplicating anything.
          idempotent: true, context: { calendarId },
        });
      } catch (e) {
        throw eventWriteError(e, calendarId);
      }
    },

    async listByPrivateProperty(calendarId, source, key, value) {
      const items = await listAll<unknown>(calUrl(calendarId), {
        privateExtendedProperty: `${key}=${value}`, showDeleted: false, maxResults: 2500,
      }, calendarId);
      return items
        .map((raw) => normalise(raw, source, calendarId, false))
        .filter((e): e is CalEvent => e != null && e.status !== 'cancelled');
    },

    async whoAmI(token?: string) {
      // With an explicit token (a fresh, unverified grant) check exactly that bearer: never the
      // older token of another scope set (that would let an unchecked Drive token through).
      const set = token != null
        ? (SCOPES.calendar.every((s) => opts.tokens.scopesOf(token).includes(s)) ? 'calendar' : 'drive')
        : opts.tokens.hasToken('calendar') ? 'calendar' : opts.tokens.hasToken('drive') ? 'drive' : 'calendar';
      const bearer = token != null ? { token } : {};
      let fallbackReason: unknown = null;
      try {
        const u = await googleJson<{ email?: string; sub?: string }>(deps, USERINFO_URL, { set, invalidateOnAuth: false, ...bearer });
        if (typeof u.email === 'string' && u.email) return { email: u.email, sub: typeof u.sub === 'string' ? u.sub : null };
        fallbackReason = new GoogleApiError(403, 'Google did not share the account email.', 'missingEmail', 'scope');
      } catch (e) {
        const k = classifyGoogleError(e);
        if (k !== 'auth' && k !== 'scope' && k !== 'forbidden') throw e;
        fallbackReason = e;
      }
      if (set === 'calendar') {
        const primary = await googleJson<{ id?: string }>(deps, `${CALENDAR_API}/users/me/calendarList/primary`, { set: 'calendar', invalidateOnAuth: token == null, ...bearer });
        if (primary.id && primary.id.includes('@')) return { email: primary.id, sub: null };
      }
      throw fallbackReason instanceof Error ? fallbackReason : new GoogleApiError(403, 'Could not check which Google account is connected.', 'missingEmail', 'scope');
    },
  };
}
