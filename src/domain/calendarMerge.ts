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

const notImplemented = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export type CalendarView = 'ours' | 'A' | 'B' | 'everything';
export type ShowOnSharedFlag = '1' | '0' | null;

/** Lookup of series-parent flags keyed by parentFlagKey(calendarId, recurringEventId). */
export type ParentFlagLookup = ReadonlyMap<string, ShowOnSharedFlag>;

export function parentFlagKey(calendarId: string, recurringEventId: string): string {
  return `${calendarId}|${recurringEventId}`;
}

/**
 * Google events resource (JSON from the Calendar API) → CalEvent. Returns null for input that is
 * not an object or has no id. Private events the viewer cannot read (visibility private and no
 * summary) → isPrivateHidden=true, summary '' (UI shows "Private (details hidden)").
 * Reads extendedProperties.private {showOnShared, hdKind, hdTaskId, hdFor} and the self attendee's
 * responseStatus into selfResponse.
 */
export function normaliseGoogleEvent(raw: unknown, source: CalendarSource, calendarId: string): CalEvent | null {
  return notImplemented('normaliseGoogleEvent');
}

/** True when the event's effective flag depends on its series parent (instance flag null + recurringEventId). */
export function needsParentFlag(event: CalEvent): boolean {
  return event.showOnShared == null && event.recurringEventId != null;
}

/** Effective "show in Ours" for a personal event: instance '1'/'0' wins, else the parent's flag === '1'. */
export function effectiveShowOnShared(event: CalEvent, parentFlag: ShowOnSharedFlag | undefined): boolean {
  return notImplemented('effectiveShowOnShared');
}

/** Dedupe key: iCalUID + '|' + (originalStartTime ?? ''), falling back to calendarId|id without iCalUID. */
export function dedupeKey(event: CalEvent): string {
  return notImplemented('dedupeKey');
}

export interface MergeOptions {
  parentFlags: ParentFlagLookup;
  /** Zone used to order all-day events among timed ones. */
  timeZone: string;
}

/**
 * Merge per-source event lists into MergedEvent rows sorted by start (all-day first within a day).
 * Drops cancelled events and Deadlines sources. `people`: roles whose 'A'/'B' sources contain the
 * event (A before B). `inOurs`: present on the Ours calendar OR effective flag '1'.
 * `seriesShared`: the parent flag is '1'. The representative `event` prefers the Ours copy, then
 * the copy where organizerSelf is true, then A's.
 */
export function mergeEvents(eventsBySource: Partial<Record<CalendarSource, CalEvent[]>>, opts: MergeOptions): MergedEvent[] {
  return notImplemented('mergeEvents');
}

/** View filter: 'ours' → inOurs; 'A' / 'B' → people includes that role; 'everything' → all. */
export function filterView(merged: MergedEvent[], view: CalendarView): MergedEvent[] {
  return notImplemented('filterView');
}

/** Group sorted merged events by local start date in `zone` (multi-day all-day events appear on each day they span within the window). */
export function groupByDay(merged: MergedEvent[], zone: string): { date: ISODate; events: MergedEvent[] }[] {
  return notImplemented('groupByDay');
}

/** Whether `me` may edit this event in the dashboard (own personal events and Ours events; never the partner's). */
export function canEditEvent(merged: MergedEvent, me: Role): boolean {
  return notImplemented('canEditEvent');
}

export type MoveCheck = { ok: true } | { ok: false; reason: string };
/** "Move it to Ours" allowed only when organizerSelf && !recurringEventId && eventType === 'default'. */
export function canMoveToOurs(event: CalEvent): MoveCheck {
  return notImplemented('canMoveToOurs');
}
