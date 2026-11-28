import { describe, expect, it } from 'vitest';
import {
  addDays, addMinutesLocal, calendarWindow, daysBetween, dueInstantMs, eventStartDate, eventStartMs, formatDayHeading,
  formatDueLabel, formatRelative, formatTime, isValidHHmm, isValidISODate, isValidTimeZone, localDateOf, localDateTime,
  minutesUntil, nowHHmm, safeTimeZone, todayISO, zonedToInstant,
} from '../time';

describe('validation', () => {
  it('ISO dates', () => {
    expect(isValidISODate('2026-11-28')).toBe(true);
    expect(isValidISODate('2028-02-29')).toBe(true);
    expect(isValidISODate('2026-02-29')).toBe(false);
    expect(isValidISODate('2026-13-01')).toBe(false);
    expect(isValidISODate('26-11-28')).toBe(false);
    expect(isValidISODate('')).toBe(false);
  });

  it('HH:mm', () => {
    expect(isValidHHmm('00:00')).toBe(true);
    expect(isValidHHmm('23:59')).toBe(true);
    expect(isValidHHmm('24:00')).toBe(false);
    expect(isValidHHmm('9:00')).toBe(false);
  });

  it('time zones', () => {
    expect(isValidTimeZone('Europe/London')).toBe(true);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(safeTimeZone('Asia/Tokyo')).toBe('Asia/Tokyo');
    expect(safeTimeZone('Not/AZone')).toBe('UTC');
    expect(safeTimeZone(null, 'Europe/Paris')).toBe('Europe/Paris');
  });
});

describe('zoned clocks', () => {
  const now = new Date('2026-11-28T23:30:00Z');
  it('today and now in a zone', () => {
    expect(todayISO('Europe/London', now)).toBe('2026-11-28');
    expect(todayISO('Pacific/Auckland', now)).toBe('2026-11-29');
    expect(todayISO('America/Los_Angeles', now)).toBe('2026-11-28');
    expect(nowHHmm('America/Los_Angeles', now)).toBe('15:30');
    expect(nowHHmm('Asia/Kolkata', now)).toBe('05:00');
  });

  it('wall clock ↔ instant, including DST', () => {
    expect(zonedToInstant('2026-07-01', '09:00', 'Europe/London')).toBe('2026-07-01T08:00:00.000Z');
    expect(zonedToInstant('2026-12-01', '09:00', 'Europe/London')).toBe('2026-12-01T09:00:00.000Z');
    expect(zonedToInstant('2026-12-01', '17:00', 'America/New_York')).toBe('2026-12-01T22:00:00.000Z');
    expect(localDateOf('2026-12-01T23:30:00Z', 'Asia/Tokyo')).toBe('2026-12-02');
    expect(formatTime('2026-12-01T23:30:00Z', 'Asia/Tokyo')).toBe('08:30');
    expect(dueInstantMs('2026-12-01', '17:00', 'America/New_York')).toBe(Date.parse('2026-12-01T22:00:00Z'));
    expect(dueInstantMs('2026-12-01', null, 'Bad/Zone')).toBe(Date.parse('2026-12-01T00:00:00Z'));
  });

  it('minutesUntil uses the default time for date-only tasks', () => {
    const at = new Date('2026-12-01T08:00:00Z');
    expect(minutesUntil('2026-12-01', '08:30', 'Europe/London', at)).toBe(30);
    expect(minutesUntil('2026-12-01', null, 'Europe/London', at)).toBe(60);
    expect(minutesUntil('2026-12-01', '07:00', 'Europe/London', at)).toBe(-60);
  });
});

describe('date arithmetic', () => {
  it('adds days across month, year and leap boundaries', () => {
    expect(addDays('2026-11-28', 3)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2031-04-02', -270)).toBe('2030-07-06');
  });

  it('daysBetween is unaffected by DST', () => {
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2026-11-30', '2026-11-28')).toBe(-2);
  });

  it('local date-time strings', () => {
    expect(localDateTime('2026-12-01', '17:00')).toBe('2026-12-01T17:00:00');
    expect(addMinutesLocal('2026-12-01', '23:50', 15)).toEqual({ date: '2026-12-02', time: '00:05' });
  });
});

describe('calendar helpers', () => {
  it('window is 30 days back to 120 days ahead from the UTC day start', () => {
    expect(calendarWindow(new Date('2026-11-28T15:00:00Z'))).toEqual({
      timeMin: '2026-10-29T00:00:00.000Z', timeMax: '2027-03-28T00:00:00.000Z',
    });
  });

  it('event start helpers', () => {
    expect(eventStartDate({ date: '2026-12-24' }, 'Asia/Tokyo')).toBe('2026-12-24');
    expect(eventStartDate({ dateTime: '2026-12-01T23:30:00Z' }, 'Asia/Tokyo')).toBe('2026-12-02');
    expect(eventStartDate({}, 'UTC')).toBe('');
    expect(eventStartMs({ dateTime: '2026-12-01T10:00:00+01:00' }, 'UTC')).toBe(Date.parse('2026-12-01T09:00:00Z'));
    expect(eventStartMs({ date: '2026-12-01' }, 'America/New_York')).toBe(Date.parse('2026-12-01T05:00:00Z'));
    expect(eventStartMs({}, 'UTC')).toBe(0);
  });
});

describe('labels', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  it('relative times', () => {
    expect(formatRelative('2026-11-28T11:59:30Z', now)).toBe('just now');
    expect(formatRelative('2026-11-28T11:55:00Z', now)).toBe('5 min ago');
    expect(formatRelative('2026-11-28T10:00:00Z', now)).toBe('2 h ago');
    expect(formatRelative('2026-11-27T12:00:00Z', now)).toBe('yesterday');
    expect(formatRelative('2026-11-25T12:00:00Z', now)).toBe('3 days ago');
    expect(formatRelative('2026-10-01T12:00:00Z', now)).toBe('1 Oct 2026');
  });

  it('due labels', () => {
    const today = '2026-11-28';
    expect(formatDueLabel('2026-11-28', null, today)).toBe('Today');
    expect(formatDueLabel('2026-11-29', '17:00', today)).toBe('Tomorrow · 17:00');
    expect(formatDueLabel('2026-11-27', null, today)).toBe('Yesterday');
    expect(formatDueLabel('2026-12-07', null, today)).toBe('Mon 7 Dec');
    expect(formatDueLabel('2027-03-03', null, today)).toBe('3 Mar 2027');
  });

  it('day headings', () => {
    expect(formatDayHeading('2026-11-28', '2026-11-28')).toBe('Today · Sat 28 Nov');
    expect(formatDayHeading('2026-11-29', '2026-11-28')).toBe('Tomorrow · Sun 29 Nov');
    expect(formatDayHeading('2026-11-30', '2026-11-28')).toBe('Mon 30 Nov');
  });
});
