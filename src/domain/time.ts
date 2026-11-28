/**
 * Date/time helpers in IANA zones (Day.js + utc + timezone). OWNER: domain-builder.
 * Pure: every function that depends on "now" takes it as a parameter.
 * Conventions: ISODate 'YYYY-MM-DD' (never shifted between zones), HHmm '17:00',
 * ISOTimestamp = UTC instant from Date#toISOString().
 */
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import type { CalEvent, HHmm, ISODate, ISOTimestamp } from './types';
import { CALENDAR_WINDOW } from './defaults';

dayjs.extend(utc);
dayjs.extend(timezone);

export { dayjs };

/** The browser's IANA zone, falling back to 'UTC'. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function isValidISODate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && dayjs.utc(s).format('YYYY-MM-DD') === s;
}

export function isValidHHmm(s: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/** Today's calendar date in `zone`. */
export function todayISO(zone: string, now: Date = new Date()): ISODate {
  return dayjs(now).tz(zone).format('YYYY-MM-DD');
}

/** Current wall-clock time in `zone`. */
export function nowHHmm(zone: string, now: Date = new Date()): HHmm {
  return dayjs(now).tz(zone).format('HH:mm');
}

/** Calendar arithmetic on an ISODate (zone-free). */
export function addDays(date: ISODate, n: number): ISODate {
  return dayjs.utc(date).add(n, 'day').format('YYYY-MM-DD');
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: ISODate, to: ISODate): number {
  return dayjs.utc(to).diff(dayjs.utc(from), 'day');
}

/** The UTC instant of wall-clock `date time` in `zone`. */
export function zonedToInstant(date: ISODate, time: HHmm, zone: string): ISOTimestamp {
  return dayjs.tz(`${date}T${time}:00`, zone).toISOString();
}

/** Google-style local dateTime string 'YYYY-MM-DDTHH:mm:00' (pair it with an explicit timeZone). */
export function localDateTime(date: ISODate, time: HHmm): string {
  return `${date}T${time}:00`;
}

/** Adds minutes to a wall-clock date+time (zone-free arithmetic). */
export function addMinutesLocal(date: ISODate, time: HHmm, minutes: number): { date: ISODate; time: HHmm } {
  const d = dayjs.utc(`${date}T${time}:00Z`).add(minutes, 'minute');
  return { date: d.format('YYYY-MM-DD'), time: d.format('HH:mm') };
}

/** Calendar date of an instant as seen in `zone`. */
export function localDateOf(instant: ISOTimestamp | Date, zone: string): ISODate {
  return dayjs(instant).tz(zone).format('YYYY-MM-DD');
}

/** Wall-clock time of an instant (or Google dateTime with offset) in `zone`, 'HH:mm'. */
export function formatTime(instant: ISOTimestamp | Date, zone: string): HHmm {
  return dayjs(instant).tz(zone).format('HH:mm');
}

/** Calendar fetch window: 30 days back → 120 days ahead (UTC instants for timeMin/timeMax). */
export function calendarWindow(
  now: Date,
  opts: { backDays: number; aheadDays: number } = CALENDAR_WINDOW,
): { timeMin: ISOTimestamp; timeMax: ISOTimestamp } {
  const base = dayjs(now).utc().startOf('day');
  return {
    timeMin: base.subtract(opts.backDays, 'day').toISOString(),
    timeMax: base.add(opts.aheadDays, 'day').toISOString(),
  };
}

/** Epoch ms of an event start; all-day dates are taken as local midnight in `zone`. */
export function eventStartMs(start: CalEvent['start'], zone: string): number {
  if (start.dateTime) return dayjs(start.dateTime).valueOf();
  if (start.date) return dayjs.tz(`${start.date}T00:00:00`, zone).valueOf();
  return 0;
}

/** Local calendar date an event starts on in `zone`. */
export function eventStartDate(start: CalEvent['start'], zone: string): ISODate {
  if (start.date) return start.date;
  if (start.dateTime) return localDateOf(start.dateTime, zone);
  return '';
}

/** Minutes from `now` until the task is due (date-only tasks use `defaultTime`). Negative when past. */
export function minutesUntil(date: ISODate, time: HHmm | null, zone: string, now: Date, defaultTime: HHmm = '09:00'): number {
  const due = dayjs.tz(`${date}T${time ?? defaultTime}:00`, zone);
  return Math.round(due.diff(dayjs(now), 'minute', true));
}

/** "just now", "5 min ago", "2 h ago", "yesterday", "3 days ago", or a date for older. */
export function formatRelative(instant: ISOTimestamp, now: Date): string {
  const mins = Math.floor((now.getTime() - new Date(instant).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return dayjs(instant).format('D MMM YYYY');
}

/** Short due label relative to `today`: "Today", "Tomorrow", "Yesterday", "Mon 3 Mar", "3 Mar 2027"; with " · 17:00" when timed. */
export function formatDueLabel(date: ISODate, time: HHmm | null, today: ISODate): string {
  const diff = daysBetween(today, date);
  let label: string;
  if (diff === 0) label = 'Today';
  else if (diff === 1) label = 'Tomorrow';
  else if (diff === -1) label = 'Yesterday';
  else if (dayjs.utc(date).year() === dayjs.utc(today).year()) label = dayjs.utc(date).format('ddd D MMM');
  else label = dayjs.utc(date).format('D MMM YYYY');
  return time ? `${label} · ${time}` : label;
}

/** Day heading for agendas: "Today · Sat 28 Nov", "Sun 29 Nov". */
export function formatDayHeading(date: ISODate, today: ISODate): string {
  const pretty = dayjs.utc(date).format('ddd D MMM');
  const diff = daysBetween(today, date);
  if (diff === 0) return `Today · ${pretty}`;
  if (diff === 1) return `Tomorrow · ${pretty}`;
  return pretty;
}

const zoneCache = new Map<string, boolean>();

/** True when `zone` is an IANA zone this runtime knows. */
export function isValidTimeZone(zone: string): boolean {
  if (!zone) return false;
  const cached = zoneCache.get(zone);
  if (cached !== undefined) return cached;
  let ok: boolean;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    ok = true;
  } catch {
    ok = false;
  }
  zoneCache.set(zone, ok);
  return ok;
}

/** `zone` when valid, else `fallback` (default 'UTC'). Use before any dayjs.tz call on stored data. */
export function safeTimeZone(zone: string | null | undefined, fallback = 'UTC'): string {
  return zone && isValidTimeZone(zone) ? zone : fallback;
}

/**
 * Epoch ms of a wall-clock due moment in `zone` (date-only → 00:00 local). Invalid zones fall back
 * to UTC so sorting never throws.
 */
export function dueInstantMs(date: ISODate, time: HHmm | null, zone: string): number {
  return dayjs.tz(`${date}T${time ?? '00:00'}:00`, safeTimeZone(zone)).valueOf();
}
