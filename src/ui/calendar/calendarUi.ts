/**
 * Pure helpers for the calendar UI (ui-calendar-builder). No React, no I/O.
 * - Labels (time, calendar name), owner badges, task chips per view.
 * - Event form <-> Google event body (create / patch). Explicit timeZone, reminders.useDefault.
 * - Agenda day items (events + task chips, in one time order) and the week / month grid's dates and labels.
 */
import type { CalEvent, HHmm, ISODate, MergedEvent, Role, Task } from '../../domain/types';
import type { GoogleEventBody } from '../../services/backend';
import type { CalendarView } from '../../domain/calendarMerge';
import { groupByDay } from '../../domain/calendarMerge';
import {
  addDays, addMinutesLocal, daysBetween, dayjs, eventStartDate, formatTime, isValidHHmm, isValidISODate, localDateOf, localDateTime, safeTimeZone, zonedToInstant,
} from '../../domain/time';

// ---------- labels ----------

function wallClock(dt: string, zone: string): { date: ISODate; time: HHmm } {
  const d = dayjs(dt).tz(safeTimeZone(zone));
  return { date: d.format('YYYY-MM-DD'), time: d.format('HH:mm') };
}

/** "All day", "09:00–10:00", or "22:00 – Sun 29 Nov 01:00" when a timed event ends on another day. */
export function eventTimeLabel(event: Pick<CalEvent, 'allDay' | 'start' | 'end'>, zone: string): string {
  const p = eventTimeParts(event, zone);
  if (event.allDay) return p.range ? `All day · ${p.range}` : 'All day';
  if (!event.start.dateTime) return '';
  if (!event.end.dateTime) return p.time;
  const s = wallClock(event.start.dateTime, zone);
  const e = wallClock(event.end.dateTime, zone);
  if (e.date !== s.date) return `${s.time} – ${dayjs.utc(e.date).format('ddd D MMM')} ${e.time}`;
  return `${s.time}–${e.time}`;
}

/**
 * The same, split for a narrow time column: `time` is short ("All day", "09:00–10:00", "22:00")
 * and `range` goes on the title's meta line ("7–9 Dec", "Until Sun 29 Nov 01:00"), or null.
 */
export function eventTimeParts(event: Pick<CalEvent, 'allDay' | 'start' | 'end'>, zone: string): { time: string; range: string | null } {
  if (event.allDay) {
    const s = event.start.date;
    const e = event.end.date;
    if (s && e && daysBetween(s, e) > 1) {
      const a = dayjs.utc(s);
      const b = dayjs.utc(addDays(e, -1));
      return { time: 'All day', range: `${a.month() === b.month() ? a.format('D') : a.format('D MMM')}–${b.format('D MMM')}` };
    }
    return { time: 'All day', range: null };
  }
  if (!event.start.dateTime) return { time: '', range: null };
  const s = wallClock(event.start.dateTime, zone);
  if (!event.end.dateTime) return { time: s.time, range: null };
  const e = wallClock(event.end.dateTime, zone);
  if (e.date !== s.date) return { time: s.time, range: `Until ${dayjs.utc(e.date).format('ddd D MMM')} ${e.time}` };
  return { time: `${s.time}–${e.time}`, range: null };
}

/** Calendar name in glossary terms: "Ours" or "<Name>'s calendar". */
export function calendarLabel(source: CalEvent['source'], nameOf: (r: Role) => string): string {
  if (source === 'ours') return 'Ours';
  if (source === 'A' || source === 'B') return `${nameOf(source)}'s calendar`;
  return 'Deadlines';
}

/** Title to show: summary, "Private (details hidden)" or "(No title)". */
export function eventTitle(event: Pick<CalEvent, 'summary' | 'isPrivateHidden'>): string {
  if (event.isPrivateHidden) return 'Private (details hidden)';
  return event.summary.trim() || '(No title)';
}

/** Badges for a row: the Ours badge when it lives on (or is shown in) Ours, plus every person who has it. */
export function ownerBadges(m: MergedEvent): { ours: boolean; people: Role[] } {
  return { ours: m.event.source === 'ours' || (m.inOurs && m.people.length === 0), people: m.people };
}

export function isDeclined(m: MergedEvent): boolean {
  return m.event.selfResponse === 'declined';
}

/** The person whose personal calendar this event is on (null for Ours). */
export function eventOwner(event: Pick<CalEvent, 'source'>): Role | null {
  return event.source === 'A' || event.source === 'B' ? event.source : null;
}

// ---------- tasks as chips ----------

/** Open, dated tasks for a calendar view: Ours → shared list; a person → assigned to them; Everything → all. */
export function tasksForView(tasks: Task[], view: CalendarView): Task[] {
  return tasks.filter((t) => {
    if (t.deletedAt != null || t.status !== 'open' || !t.dueDate) return false;
    if (view === 'everything') return true;
    if (view === 'ours') return t.list === 'ours';
    return t.assignees.includes(view);
  });
}

/**
 * `continued`: a multi-day event already shown in full on an earlier visible day.
 * `startsEarlier`: the event began before this day (a later day of a multi-day / overnight event);
 * `until`: a timed event that ends on this day, its end time ("→ 17:00").
 */
export type AgendaItem =
  | { kind: 'event'; key: string; merged: MergedEvent; continued?: boolean; startsEarlier?: boolean; until?: HHmm }
  | { kind: 'task'; key: string; task: Task };
export interface AgendaDay { date: ISODate; items: AgendaItem[] }

/** For a timed event on `date`: did it begin on an earlier day, and does it end on this one (end time)? */
export function eventDayInfo(event: Pick<CalEvent, 'allDay' | 'start' | 'end'>, date: ISODate, zone: string): { startsEarlier: boolean; until?: HHmm } {
  if (event.allDay) return { startsEarlier: false };
  const z = safeTimeZone(zone);
  const startDate = eventStartDate(event.start, z);
  const startsEarlier = startDate !== '' && startDate < date;
  const end = event.end.dateTime ? wallClock(event.end.dateTime, z) : null;
  return startsEarlier && end && end.date === date ? { startsEarlier, until: end.time } : { startsEarlier };
}

/** The short time to show for an event on one of its days: "09:00", "→ 17:00", or null (all day / continues all day). */
export function eventTimeOnDay(item: Extract<AgendaItem, { kind: 'event' }>, zone: string): string | null {
  const e = item.merged.event;
  if (e.allDay) return null;
  if (item.startsEarlier) return item.until ? `→ ${item.until}` : null;
  return e.start.dateTime ? wallClock(e.start.dateTime, zone).time : null;
}

/**
 * Days (ascending) with their events and task chips in one order: all-day events, then to-dos
 * without a time, then timed events and timed to-dos together by time of day (in the viewer's
 * zone; an event that began on an earlier day counts from 00:00). Only days with something on
 * them, within [from, to] inclusive; an event that started before `from` still shows.
 */
export function agendaDays(events: MergedEvent[], tasks: Task[], zone: string, range: { from: ISODate; to: ISODate }): AgendaDay[] {
  const z = safeTimeZone(zone);
  type Sorted = { item: AgendaItem; rank: number; time: string; title: string };
  const byDate = new Map<ISODate, Sorted[]>();
  const push = (date: ISODate, s: Sorted) => {
    if (date < range.from || date > range.to) return;
    const l = byDate.get(date);
    if (l) l.push(s);
    else byDate.set(date, [s]);
  };
  const shown = new Set<string>();
  for (const day of groupByDay(events, z)) {
    if (day.date < range.from || day.date > range.to) continue;
    for (const m of day.events) {
      const continued = shown.has(m.key);
      shown.add(m.key);
      const e = m.event;
      const { startsEarlier, until } = eventDayInfo(e, day.date, z);
      const item: AgendaItem = {
        kind: 'event', key: `e:${m.key}`, merged: m,
        ...(continued ? { continued: true } : {}), ...(startsEarlier ? { startsEarlier: true } : {}), ...(until ? { until } : {}),
      };
      const time = e.allDay ? '' : startsEarlier ? '00:00' : e.start.dateTime ? wallClock(e.start.dateTime, z).time : '';
      push(day.date, { item, rank: e.allDay ? 0 : 2, time, title: eventTitle(e) });
    }
  }
  // Placed by the due time in the VIEWER's zone (a timed to-do is converted).
  for (const t of tasks) {
    const when = taskWhen(t, z);
    if (!when) continue;
    push(when.date, { item: { kind: 'task', key: `t:${t.id}`, task: t }, rank: when.time ? 2 : 1, time: when.time ?? '', title: t.title });
  }
  const cmp = (a: Sorted, b: Sorted) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.time !== b.time) return a.time < b.time ? -1 : 1;
    // Same minute: events before to-dos, then keep groupByDay's order (stable sort) or by title.
    if (a.item.kind !== b.item.kind) return a.item.kind === 'event' ? -1 : 1;
    return a.item.kind === 'event' ? 0 : a.title.localeCompare(b.title);
  };
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, items]) => ({ date, items: items.sort(cmp).map((x) => x.item) }));
}

/** Events that happen on `date` (multi-day all-day events included). */
export function eventsOnDay(events: MergedEvent[], zone: string, date: ISODate): MergedEvent[] {
  return groupByDay(events, zone).find((d) => d.date === date)?.events ?? [];
}

// ---------- event form ----------

export type EventTarget = 'mine' | 'ours';
export interface EventForm {
  title: string;
  target: EventTarget;
  date: ISODate;
  allDay: boolean;
  startTime: HHmm;
  endTime: HHmm;
  /** All-day only: last day (inclusive). */
  lastDate: ISODate;
  location: string;
  notes: string;
}

/** Default form: today (or the given day) at the next full hour, one hour long. */
export function defaultEventForm(input: { date: ISODate; time?: HHmm; allDay?: boolean; target?: EventTarget; nowTime?: HHmm }): EventForm {
  let start = input.time;
  if (!start) {
    const h = input.nowTime ? Math.min(23, Number(input.nowTime.slice(0, 2)) + 1) : 9;
    start = `${String(h).padStart(2, '0')}:00`;
  }
  const end = addMinutesLocal(input.date, start, 60);
  return {
    title: '', target: input.target ?? 'mine', date: input.date, allDay: input.allDay ?? false,
    startTime: start, endTime: end.date === input.date ? end.time : '23:59', lastDate: input.date, location: '', notes: '',
  };
}

/** True when a timed event spans more than the next day (the form cannot edit it safely). */
export function isLongTimedEvent(event: Pick<CalEvent, 'allDay' | 'start' | 'end'>, zone: string): boolean {
  if (event.allDay || !event.start.dateTime || !event.end.dateTime) return false;
  const s = wallClock(event.start.dateTime, zone);
  const e = wallClock(event.end.dateTime, zone);
  const span = daysBetween(s.date, e.date);
  return span > 1 || (span === 1 && e.time > s.time);
}

/** Form pre-filled from an existing event, in `zone`. */
export function formFromEvent(event: CalEvent, zone: string): EventForm {
  const target: EventTarget = event.source === 'ours' ? 'ours' : 'mine';
  const base = { title: event.summary, target, location: event.location, notes: event.description };
  if (event.allDay && event.start.date) {
    const endExclusive = event.end.date && event.end.date > event.start.date ? event.end.date : addDays(event.start.date, 1);
    return { ...base, date: event.start.date, allDay: true, startTime: '09:00', endTime: '10:00', lastDate: addDays(endExclusive, -1) };
  }
  const s = event.start.dateTime ? wallClock(event.start.dateTime, zone) : { date: eventStartDate(event.start, zone), time: '09:00' };
  const e = event.end.dateTime ? wallClock(event.end.dateTime, zone) : addMinutesLocal(s.date, s.time, 60);
  return { ...base, date: s.date, allDay: false, startTime: s.time, endTime: e.time, lastDate: s.date };
}

/** True when a timed form ends on the next day (end time at or before start time). */
export function endsNextDay(form: Pick<EventForm, 'allDay' | 'startTime' | 'endTime'>): boolean {
  return !form.allDay && form.endTime <= form.startTime;
}

export type EventFormErrors = Partial<Record<'title' | 'date' | 'startTime' | 'endTime' | 'lastDate', string>>;

export function validateEventForm(form: EventForm): EventFormErrors {
  const errors: EventFormErrors = {};
  if (!form.title.trim()) errors.title = 'Give the event a title.';
  if (!isValidISODate(form.date)) errors.date = 'Pick a date.';
  if (form.allDay) {
    if (!isValidISODate(form.lastDate)) errors.lastDate = 'Pick the last day.';
    else if (isValidISODate(form.date) && form.lastDate < form.date) errors.lastDate = 'The last day can’t be before the first day.';
  } else {
    if (!isValidHHmm(form.startTime)) errors.startTime = 'Pick a start time.';
    if (!isValidHHmm(form.endTime)) errors.endTime = 'Pick an end time.';
    else if (form.endTime === form.startTime) errors.endTime = 'The end time must be after the start time.';
  }
  return errors;
}

function timesFor(form: EventForm, zone: string, forPatch: boolean): { start: Record<string, unknown>; end: Record<string, unknown> } {
  const tz = safeTimeZone(zone);
  if (form.allDay) {
    const extra = forPatch ? { dateTime: null, timeZone: null } : {};
    return { start: { date: form.date, ...extra }, end: { date: addDays(form.lastDate, 1), ...extra } };
  }
  const endDate = endsNextDay(form) ? addDays(form.date, 1) : form.date;
  const extra = forPatch ? { date: null } : {};
  return {
    start: { dateTime: localDateTime(form.date, form.startTime), timeZone: tz, ...extra },
    end: { dateTime: localDateTime(endDate, form.endTime), timeZone: tz, ...extra },
  };
}

/** events.insert body: explicit timeZone, reminders.useDefault (the client adds sendUpdates=none). */
export function buildEventInsertBody(form: EventForm, zone: string): GoogleEventBody {
  const { start, end } = timesFor(form, zone, false);
  const body: GoogleEventBody = { summary: form.title.trim(), start, end, reminders: { useDefault: true } };
  if (form.location.trim()) body.location = form.location.trim();
  if (form.notes.trim()) body.description = form.notes.trim();
  return body;
}

/** events.patch body for an edit (clears the unused date/dateTime field when switching all-day). */
export function buildEventPatch(form: EventForm, zone: string): GoogleEventBody {
  const { start, end } = timesFor(form, zone, true);
  return { summary: form.title.trim(), location: form.location.trim(), description: form.notes.trim(), start, end };
}

/** Patch that sets the dashboard-only "show in Ours" flag. */
export function showOnSharedPatch(flag: '1' | '0'): GoogleEventBody {
  return { extendedProperties: { private: { showOnShared: flag } } };
}

// ---------- share ----------

export type ShareScope = 'instance' | 'series';

/** Which event ids to patch when setting the flag for this instance or the whole series. */
export function flagTargets(event: Pick<CalEvent, 'id' | 'recurringEventId' | 'showOnShared'>, scope: ShareScope): string[] {
  if (scope === 'series' && event.recurringEventId) {
    // The instance's own flag wins over the parent's, so a stale instance flag is overwritten too.
    return event.showOnShared != null ? [event.recurringEventId, event.id] : [event.recurringEventId];
  }
  return [event.id];
}

// ---------- week / month grid ----------

/** When a to-do shows in `zone`: a timed to-do's due time is converted from its own zone. */
export function taskWhen(task: Pick<Task, 'dueDate' | 'dueTime' | 'timeZone'>, zone: string): { date: ISODate; time: HHmm | null } | null {
  if (!task.dueDate) return null;
  if (!task.dueTime || !isValidHHmm(task.dueTime)) return { date: task.dueDate, time: null };
  const instant = zonedToInstant(task.dueDate, task.dueTime, safeTimeZone(task.timeZone));
  const z = safeTimeZone(zone);
  return { date: localDateOf(instant, z), time: formatTime(instant, z) };
}

export type GridView = 'week' | 'month';

/** Monday of the week containing `date`. */
export function mondayOf(date: ISODate): ISODate {
  const dow = dayjs.utc(date).day(); // 0 = Sunday
  return addDays(date, -((dow + 6) % 7));
}

/**
 * Days the grid shows. Week: 7 days starting at `date` (the grid opens on today, so no column of
 * empty past days). Month: whole Monday-start weeks covering `date`'s month.
 */
export function gridDates(view: GridView, date: ISODate): ISODate[] {
  if (view === 'week') return Array.from({ length: 7 }, (_, i) => addDays(date, i));
  const first = `${date.slice(0, 7)}-01`;
  const last = dayjs.utc(first).endOf('month').format('YYYY-MM-DD');
  const start = mondayOf(first);
  const out: ISODate[] = [];
  for (let d = start; d <= last || out.length % 7 !== 0; d = addDays(d, 1)) out.push(d);
  return out;
}

/** "23–29 Nov 2026", "28 Nov – 4 Dec 2026", "28 Dec 2026 – 3 Jan 2027"; month: "November 2026". */
export function gridRangeLabel(view: GridView, dates: ISODate[]): string {
  if (view === 'month') {
    const mid = dates[Math.floor(dates.length / 2)] ?? dates[0] ?? '';
    return mid ? dayjs.utc(mid).format('MMMM YYYY') : '';
  }
  const a = dayjs.utc(dates[0]);
  const b = dayjs.utc(dates[dates.length - 1]);
  if (a.year() !== b.year()) return `${a.format('D MMM YYYY')} – ${b.format('D MMM YYYY')}`;
  if (a.month() !== b.month()) return `${a.format('D MMM')} – ${b.format('D MMM YYYY')}`;
  return `${a.format('D')}–${b.format('D MMM YYYY')}`;
}

/** Where the grid moves on Previous / Next. */
export function gridStep(view: GridView, date: ISODate, dir: -1 | 1): ISODate {
  if (view === 'week') return addDays(date, 7 * dir);
  return dayjs.utc(`${date.slice(0, 7)}-01`).add(dir, 'month').format('YYYY-MM-DD');
}

// ---------- view prefs (localStorage, try/catch) ----------

const PREF_KEY = 'duo-calendar-prefs-v1';
export interface CalendarPrefs { view: CalendarView; layout: 'agenda' | 'week' | 'month' }
const DEFAULT_PREFS: CalendarPrefs = { view: 'everything', layout: 'week' };

export function readCalendarPrefs(): CalendarPrefs {
  try {
    const raw = window.localStorage.getItem(PREF_KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw) as Partial<CalendarPrefs>;
    const view = p.view === 'ours' || p.view === 'A' || p.view === 'B' || p.view === 'everything' ? p.view : DEFAULT_PREFS.view;
    const layout = p.layout === 'agenda' || p.layout === 'week' || p.layout === 'month' ? p.layout : DEFAULT_PREFS.layout;
    return { view, layout };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function writeCalendarPrefs(p: CalendarPrefs): void {
  try {
    window.localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {
    /* private mode / blocked storage: prefs are a convenience only */
  }
}
