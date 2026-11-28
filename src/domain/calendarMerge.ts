/**
 * Calendar merge rules. OWNER: domain-builder. Pure, no I/O.
 * - Normalise Google event resources into CalEvent.
 * - Merge A primary + A extras ('A'), B primary + B extras ('B') and Ours ('ours'). Deadlines
 *   sources ('deadlinesA' | 'deadlinesB') are NEVER rendered: mergeEvents drops them.
 * - Dedupe by iCalUID + originalStartTime: one row, `people` = every person whose calendars have it.
 * - Effective showOnShared: the instance's own '1'/'0' wins over the series parent's flag.
 * - Ours view = Ours calendar events + personal events whose effective flag is '1'.
 */
import type { CalEvent, CalendarSource, ISODate, MergedEvent, Role } from './types';
import { addDays, eventStartDate, eventStartMs, localDateOf, safeTimeZone } from './time';

export type CalendarView = 'ours' | 'A' | 'B' | 'everything';
export type ShowOnSharedFlag = '1' | '0' | null;

/** Lookup of series-parent flags keyed by parentFlagKey(calendarId, recurringEventId). */
export type ParentFlagLookup = ReadonlyMap<string, ShowOnSharedFlag>;

export function parentFlagKey(calendarId: string, recurringEventId: string): string {
  return `${calendarId}|${recurringEventId}`;
}

// ---------- normalisation ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

function normaliseTime(v: unknown): CalEvent['start'] {
  if (!isObj(v)) return {};
  const out: CalEvent['start'] = {};
  if (typeof v.dateTime === 'string') out.dateTime = v.dateTime;
  if (typeof v.date === 'string') out.date = v.date;
  if (typeof v.timeZone === 'string') out.timeZone = v.timeZone;
  return out;
}

/**
 * originalStartTime → one canonical string so the same instance matches across calendars whose
 * owners use different zones (Google formats dateTime with the calendar's offset): dateTime →
 * UTC ISO instant; all-day → the date.
 */
function canonicalOriginalStart(v: unknown): string | null {
  if (!isObj(v)) return null;
  if (typeof v.dateTime === 'string') {
    const ms = Date.parse(v.dateTime);
    return Number.isNaN(ms) ? v.dateTime : new Date(ms).toISOString();
  }
  if (typeof v.date === 'string') return v.date;
  return null;
}

function safeHttpUrl(v: unknown): string {
  const s = str(v);
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s : '';
  } catch {
    return '';
  }
}

const RESPONSES = ['accepted', 'declined', 'tentative', 'needsAction'] as const;

/**
 * Google events resource (JSON from the Calendar API) → CalEvent. Returns null for input that is
 * not an object or has no id. Private events the viewer cannot read (visibility private or
 * confidential and no summary) → isPrivateHidden=true, summary '' (UI shows "Private (details hidden)").
 * Reads extendedProperties.private {showOnShared, hdKind, hdTaskId, hdFor} and the self attendee's
 * responseStatus into selfResponse. htmlLink is kept only when it is an http(s) URL.
 */
export function normaliseGoogleEvent(raw: unknown, source: CalendarSource, calendarId: string): CalEvent | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || raw.id === '') return null;
  const start = normaliseTime(raw.start);
  const end = normaliseTime(raw.end);
  const statusRaw = str(raw.status);
  const status: CalEvent['status'] = statusRaw === 'cancelled' || statusRaw === 'tentative' ? statusRaw : 'confirmed';
  const visibility = str(raw.visibility);
  const summary = str(raw.summary);
  const isPrivateHidden = (visibility === 'private' || visibility === 'confidential') && summary.trim() === '';

  const priv = isObj(raw.extendedProperties) && isObj(raw.extendedProperties.private) ? raw.extendedProperties.private : {};
  const flag = priv.showOnShared;
  const hdFor = priv.hdFor;

  let selfResponse: CalEvent['selfResponse'] = null;
  if (Array.isArray(raw.attendees)) {
    const self = raw.attendees.find((a): a is Obj => isObj(a) && a.self === true);
    const rs = self ? self.responseStatus : undefined;
    selfResponse = RESPONSES.find((r) => r === rs) ?? null;
  }

  return {
    id: raw.id,
    calendarId,
    source,
    summary: isPrivateHidden ? '' : summary,
    description: isPrivateHidden ? '' : str(raw.description),
    location: isPrivateHidden ? '' : str(raw.location),
    start,
    end,
    allDay: start.date != null && start.dateTime == null,
    htmlLink: safeHttpUrl(raw.htmlLink),
    iCalUID: str(raw.iCalUID),
    recurringEventId: strOrNull(raw.recurringEventId),
    originalStartTime: canonicalOriginalStart(raw.originalStartTime),
    organizerSelf: isObj(raw.organizer) && raw.organizer.self === true,
    eventType: str(raw.eventType) || 'default',
    status,
    isPrivateHidden,
    showOnShared: flag === '1' || flag === '0' ? flag : null,
    hdKind: priv.hdKind === 'deadline' ? 'deadline' : null,
    hdTaskId: strOrNull(priv.hdTaskId),
    hdFor: hdFor === 'A' || hdFor === 'B' ? hdFor : null,
    selfResponse,
  };
}

// ---------- flags & keys ----------

/** True when the event's effective flag depends on its series parent (instance flag null + recurringEventId). */
export function needsParentFlag(event: CalEvent): boolean {
  return event.showOnShared == null && event.recurringEventId != null;
}

/** Effective "show in Ours" for a personal event: instance '1'/'0' wins, else the parent's flag === '1'. */
export function effectiveShowOnShared(event: CalEvent, parentFlag: ShowOnSharedFlag | undefined): boolean {
  if (event.showOnShared === '1') return true;
  if (event.showOnShared === '0') return false;
  if (event.recurringEventId == null) return false;
  return parentFlag === '1';
}

/** Dedupe key: iCalUID + '|' + (originalStartTime ?? ''), falling back to calendarId|id without iCalUID. */
export function dedupeKey(event: CalEvent): string {
  if (event.iCalUID) return `${event.iCalUID}|${event.originalStartTime ?? ''}`;
  return `${event.calendarId}|${event.id}`;
}

// ---------- merge ----------

export interface MergeOptions {
  parentFlags: ParentFlagLookup;
  /** Zone used to order all-day events among timed ones. */
  timeZone: string;
  /** Who is looking: a readable copy on the viewer's own calendar is the representative. */
  viewer?: Role | null;
}

const DISPLAY_SOURCES = ['ours', 'A', 'B'] as const;

function parentFlagOf(event: CalEvent, flags: ParentFlagLookup): ShowOnSharedFlag | undefined {
  return event.recurringEventId != null ? flags.get(parentFlagKey(event.calendarId, event.recurringEventId)) : undefined;
}

/** Higher = better representative copy. The viewer's own copy beats organizer/A tie-breaks (not Ours). */
function copyScore(e: CalEvent, viewer: Role | null): number {
  return (e.isPrivateHidden ? 0 : 32) + (e.source === 'ours' ? 16 : 0) + (e.selfResponse === 'declined' ? 0 : 8)
    + (viewer != null && e.source === viewer ? 4 : 0) + (e.organizerSelf ? 2 : 0) + (e.source === 'A' ? 1 : 0);
}

/** Sort comparator: start date, all-day first within a day, start instant, end, summary, key. */
function compareMerged(zone: string) {
  return (a: MergedEvent, b: MergedEvent): number => {
    const da = eventStartDate(a.event.start, zone);
    const db = eventStartDate(b.event.start, zone);
    if (da !== db) return da < db ? -1 : 1;
    if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
    const sa = eventStartMs(a.event.start, zone);
    const sb = eventStartMs(b.event.start, zone);
    if (sa !== sb) return sa - sb;
    const ea = eventStartMs(a.event.end, zone);
    const eb = eventStartMs(b.event.end, zone);
    if (ea !== eb) return ea - eb;
    const bySummary = a.event.summary.localeCompare(b.event.summary);
    if (bySummary) return bySummary;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  };
}

/**
 * Merge per-source event lists into MergedEvent rows sorted by start (all-day first within a day).
 * Drops cancelled events, alert events (hdKind 'deadline') and Deadlines sources.
 * Dedupe: copies with the same dedupeKey (iCalUID + originalStartTime) become ONE row.
 * `people`: roles whose 'A'/'B' sources contain a copy they have not declined (A before B); when
 * every personal copy is declined, every role that has a copy (the row then renders struck through
 * via the representative's selfResponse). `inOurs`: present on the Ours calendar OR any personal
 * copy's effective flag is '1'. `seriesShared`: a personal copy's series-parent flag is '1'.
 * The representative `event` prefers a readable copy, then the Ours copy, then a non-declined copy,
 * then the viewer's own copy (opts.viewer), then the copy where organizerSelf is true, then A's.
 * `copies` keeps every copy; `flaggedBy` = roles whose own copy is flagged into Ours.
 */
export function mergeEvents(eventsBySource: Partial<Record<CalendarSource, CalEvent[]>>, opts: MergeOptions): MergedEvent[] {
  const zone = safeTimeZone(opts.timeZone);
  const groups = new Map<string, CalEvent[]>();
  const viewerRole = opts.viewer ?? null;
  for (const source of DISPLAY_SOURCES) {
    for (const raw of eventsBySource[source] ?? []) {
      if (raw.status === 'cancelled' || raw.hdKind === 'deadline') continue;
      // With reader ("free/busy"-like) access Google may send a partner's private event with no
      // summary and no visibility field at all: treat an event on the PARTNER's calendar with no
      // title, notes or place as private rather than "(No title)".
      const ev = viewerRole && (raw.source === 'A' || raw.source === 'B') && raw.source !== viewerRole && !raw.isPrivateHidden
        && raw.summary.trim() === '' && raw.description.trim() === '' && raw.location.trim() === ''
        ? { ...raw, isPrivateHidden: true }
        : raw;
      if (ev.source === 'deadlinesA' || ev.source === 'deadlinesB') continue;
      const key = dedupeKey(ev);
      const list = groups.get(key);
      if (list) {
        // The same copy listed twice (e.g. a calendar fetched twice) counts once.
        if (!list.some((c) => c.calendarId === ev.calendarId && c.id === ev.id)) list.push(ev);
      } else {
        groups.set(key, [ev]);
      }
    }
  }

  const rows: MergedEvent[] = [];
  for (const [key, copies] of groups) {
    const personal = copies.filter((c) => c.source === 'A' || c.source === 'B');
    const going = new Set(personal.filter((c) => c.selfResponse !== 'declined').map((c) => c.source));
    const all = new Set(personal.map((c) => c.source));
    const peopleSet = going.size > 0 ? going : all;
    const people = (['A', 'B'] as const).filter((r) => peopleSet.has(r));
    const onOurs = copies.some((c) => c.source === 'ours');
    const flaggedCopies = personal.filter((c) => effectiveShowOnShared(c, parentFlagOf(c, opts.parentFlags)));
    const flaggedBy = (['A', 'B'] as const).filter((r) => flaggedCopies.some((c) => c.source === r));
    const seriesShared = personal.some((c) => parentFlagOf(c, opts.parentFlags) === '1');
    const viewer = opts.viewer ?? null;
    let event = copies[0] as CalEvent;
    for (const c of copies) if (copyScore(c, viewer) > copyScore(event, viewer)) event = c;
    rows.push({ key, event, people, inOurs: onOurs || flaggedCopies.length > 0, seriesShared, copies: [...copies], flaggedBy });
  }
  return rows.sort(compareMerged(zone));
}

/** View filter: 'ours' → inOurs; 'A' / 'B' → people includes that role; 'everything' → all. */
export function filterView(merged: MergedEvent[], view: CalendarView): MergedEvent[] {
  switch (view) {
    case 'everything':
      return [...merged];
    case 'ours':
      return merged.filter((m) => m.inOurs);
    case 'A':
    case 'B':
      return merged.filter((m) => m.people.includes(view));
  }
}

/** Longest all-day span spread over days (guards against bad data). */
const MAX_SPAN_DAYS = 400;

/**
 * Group sorted merged events by local start date in `zone` (multi-day all-day events appear on
 * each day they span; Google's all-day end date is exclusive). Timed events appear on every local
 * day from their start to their end (an overnight or multi-day event is on each day it touches).
 * Days ascending; within a day all-day first, then by start.
 */
export function groupByDay(merged: MergedEvent[], zone: string): { date: ISODate; events: MergedEvent[] }[] {
  const z = safeTimeZone(zone);
  const byDate = new Map<ISODate, MergedEvent[]>();
  const push = (date: ISODate, m: MergedEvent) => {
    if (!date) return;
    const list = byDate.get(date);
    if (list) list.push(m);
    else byDate.set(date, [m]);
  };
  for (const m of merged) {
    const { start, end } = m.event;
    if (m.event.allDay && start.date) {
      push(start.date, m);
      if (end.date && end.date > start.date) {
        let d = addDays(start.date, 1);
        for (let i = 1; d < end.date && i < MAX_SPAN_DAYS; i++, d = addDays(d, 1)) push(d, m);
      }
    } else {
      // Timed: on every local day it touches, from its start to the day of (end − 1 ms), so a
      // conference or an overnight event also shows on the days after its start.
      const first = eventStartDate(start, z);
      push(first, m);
      const endMs = end.dateTime ? Date.parse(end.dateTime) : NaN;
      if (first && Number.isFinite(endMs) && endMs - 1 > eventStartMs(start, z)) {
        const last = localDateOf(new Date(endMs - 1), z);
        let d = addDays(first, 1);
        for (let i = 1; d <= last && i < MAX_SPAN_DAYS; i++, d = addDays(d, 1)) push(d, m);
      }
    }
  }
  const cmpWithin = (a: MergedEvent, b: MergedEvent) => {
    if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
    return eventStartMs(a.event.start, z) - eventStartMs(b.event.start, z);
  };
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, events]) => ({ date, events: events.sort(cmpWithin) }));
}

/**
 * Whether `me` may edit this event in the dashboard: Ours events and my own personal events;
 * never the partner's personal events, and never private events whose details are hidden.
 */
export function canEditEvent(merged: MergedEvent, me: Role): boolean {
  const e = merged.event;
  if (e.isPrivateHidden) return false;
  return e.source === 'ours' || e.source === me;
}

export type MoveCheck = { ok: true } | { ok: false; reason: string };
/** "Move it to Ours" allowed only when organizerSelf && !recurringEventId && eventType === 'default'. */
export function canMoveToOurs(event: CalEvent): MoveCheck {
  if (event.source === 'ours') return { ok: false, reason: 'This event is already in Ours.' };
  if (!event.organizerSelf) return { ok: false, reason: 'Only the person who created this event can move it.' };
  if (event.recurringEventId != null) return { ok: false, reason: "Repeating events can't be moved. Use “Show it in Ours here” instead." };
  if (event.eventType !== 'default') return { ok: false, reason: "This kind of event (like a birthday or out of office) can't be moved." };
  return { ok: true };
}
