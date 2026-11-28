/**
 * Pure helpers for the calendar UI (ui-calendar-builder). No React, no I/O.
 * - Labels (time, calendar name), owner badges, task chips per view.
 * - Event form <-> Google event body (create / patch). Explicit timeZone, reminders.useDefault.
 * - Agenda day items (events + task chips) and @mantine/schedule event mapping.
 */
import type { CalEvent, HHmm, ISODate, MergedEvent, Role, Task } from '../../domain/types';
import type { GoogleEventBody } from '../../services/backend';
import type { CalendarView } from '../../domain/calendarMerge';
import { groupByDay } from '../../domain/calendarMerge';
import { addDays, addMinutesLocal, daysBetween, dayjs, eventStartDate, isValidHHmm, isValidISODate, localDateTime, safeTimeZone } from '../../domain/time';

// ---------- labels ----------

function wallClock(dt: string, zone: string): { date: ISODate; time: HHmm } {
  const d = dayjs(dt).tz(safeTimeZone(zone));
  return { date: d.format('YYYY-MM-DD'), time: d.format('HH:mm') };
}

/** "All day", "09:00–10:00", or "22:00 – Sun 29 Nov 01:00" when a timed event ends on another day. */
export function eventTimeLabel(event: Pick<CalEvent, 'allDay' | 'start' | 'end'>, zone: string): string {
  if (event.allDay) {
    const s = event.start.date;
    const e = event.end.date;
    if (s && e && daysBetween(s, e) > 1) return `All day · until ${dayjs.utc(addDays(e, -1)).format('ddd D MMM')}`;
    return 'All day';
  }
  if (!event.start.dateTime) return '';
  const s = wallClock(event.start.dateTime, zone);
  if (!event.end.dateTime) return s.time;
  const e = wallClock(event.end.dateTime, zone);
  if (e.date !== s.date) return `${s.time} – ${dayjs.utc(e.date).format('ddd D MMM')} ${e.time}`;
  return `${s.time}–${e.time}`;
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

export type AgendaItem = { kind: 'event'; key: string; merged: MergedEvent } | { kind: 'task'; key: string; task: Task };
export interface AgendaDay { date: ISODate; items: AgendaItem[] }

/**
 * Days (ascending) with their events (all-day first, then by start) followed by task chips (timed
 * by due time, then undated-time). Only days with something on them, within [from, to] inclusive.
 */
export function agendaDays(events: MergedEvent[], tasks: Task[], zone: string, range: { from: ISODate; to: ISODate }): AgendaDay[] {
  const byDate = new Map<ISODate, AgendaItem[]>();
  const push = (date: ISODate, item: AgendaItem) => {
    if (date < range.from || date > range.to) return;
    const l = byDate.get(date);
    if (l) l.push(item);
    else byDate.set(date, [item]);
  };
  for (const day of groupByDay(events, zone)) {
    for (const m of day.events) push(day.date, { kind: 'event', key: `e:${m.key}`, merged: m });
  }
  const sortedTasks = [...tasks].sort((a, b) => {
    const at = a.dueTime ?? '99:99';
    const bt = b.dueTime ?? '99:99';
    if (at !== bt) return at < bt ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
  for (const t of sortedTasks) if (t.dueDate) push(t.dueDate, { kind: 'task', key: `t:${t.id}`, task: t });
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, items]) => ({ date, items }));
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

// ---------- @mantine/schedule mapping ----------

export interface GridItemPayload { kind: 'event' | 'task'; key: string }
export interface GridItem { id: string; title: string; start: string; end: string; color: string; payload: GridItemPayload }

const FMT = 'YYYY-MM-DD HH:mm:ss';

/** Colour name in the Mantine theme for a row (ours = accent, A = terracotta, B = teal). */
export function gridColor(m: MergedEvent): string {
  if (m.event.source === 'ours' || m.people.length !== 1) return 'duo';
  return m.people[0] === 'A' ? 'terracotta' : 'teal';
}

/** Events + task chips → @mantine/schedule events (wall-clock strings in `zone`). */
export function toGridItems(events: MergedEvent[], tasks: Task[], zone: string): GridItem[] {
  const z = safeTimeZone(zone);
  const out: GridItem[] = [];
  for (const m of events) {
    const e = m.event;
    let start: string;
    let end: string;
    if (e.allDay && e.start.date) {
      const endDate = e.end.date && e.end.date > e.start.date ? e.end.date : addDays(e.start.date, 1);
      start = `${e.start.date} 00:00:00`;
      end = `${endDate} 00:00:00`;
    } else if (e.start.dateTime) {
      const s = dayjs(e.start.dateTime).tz(z);
      const en = e.end.dateTime ? dayjs(e.end.dateTime).tz(z) : s.add(30, 'minute');
      start = s.format(FMT);
      end = (en.isAfter(s) ? en : s.add(15, 'minute')).format(FMT);
    } else {
      continue;
    }
    out.push({ id: `e:${m.key}`, title: eventTitle(e), start, end, color: gridColor(m), payload: { kind: 'event', key: m.key } });
  }
  for (const t of tasks) {
    if (!t.dueDate) continue;
    out.push({
      id: `t:${t.id}`, title: `To-do: ${t.title}`, start: `${t.dueDate} 00:00:00`, end: `${addDays(t.dueDate, 1)} 00:00:00`,
      color: 'gray', payload: { kind: 'task', key: t.id },
    });
  }
  return out;
}

// ---------- view prefs (localStorage, try/catch) ----------

const PREF_KEY = 'duo-calendar-prefs-v1';
export interface CalendarPrefs { view: CalendarView; layout: 'agenda' | 'week' | 'month' }
const DEFAULT_PREFS: CalendarPrefs = { view: 'everything', layout: 'month' };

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
