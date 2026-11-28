import { describe, expect, it } from 'vitest';
import { fakeTask } from '../../../test/fakeBackend';
import { calEvent, merged } from './fixtures';
import {
  agendaDays, buildEventInsertBody, buildEventPatch, calendarLabel, defaultEventForm, endsNextDay, eventTimeLabel, eventTitle,
  flagTargets, formFromEvent, isLongTimedEvent, ownerBadges, tasksForView, toGridItems, validateEventForm, type EventForm,
} from '../calendarUi';

const names = (r: 'A' | 'B') => (r === 'A' ? 'Asha' : 'Ben');
const zone = 'Europe/London';

describe('labels', () => {
  it('formats timed, all-day, multi-day and overnight events in the zone', () => {
    expect(eventTimeLabel(calEvent(), zone)).toBe('09:00–10:00');
    expect(eventTimeLabel(calEvent(), 'America/New_York')).toBe('04:00–05:00');
    expect(eventTimeLabel(calEvent({ allDay: true, start: { date: '2026-11-28' }, end: { date: '2026-11-29' } }), zone)).toBe('All day');
    expect(eventTimeLabel(calEvent({ allDay: true, start: { date: '2026-11-28' }, end: { date: '2026-12-01' } }), zone)).toBe('All day · until Mon 30 Nov');
    expect(eventTimeLabel(calEvent({ start: { dateTime: '2026-11-28T22:00:00Z' }, end: { dateTime: '2026-11-29T01:00:00Z' } }), zone)).toBe('22:00 – Sun 29 Nov 01:00');
  });

  it('uses glossary names and the private label', () => {
    expect(calendarLabel('ours', names)).toBe('Ours');
    expect(calendarLabel('B', names)).toBe("Ben's calendar");
    expect(eventTitle(calEvent({ isPrivateHidden: true, summary: '' }))).toBe('Private (details hidden)');
    expect(eventTitle(calEvent({ summary: '  ' }))).toBe('(No title)');
  });

  it('shows the Ours badge for Ours events and both initials for a deduped joint event', () => {
    expect(ownerBadges(merged(calEvent({ source: 'ours' })))).toEqual({ ours: true, people: [] });
    expect(ownerBadges(merged(calEvent(), { people: ['A', 'B'] }))).toEqual({ ours: false, people: ['A', 'B'] });
  });
});

describe('event form', () => {
  const base: EventForm = defaultEventForm({ date: '2026-11-28', time: '17:00' });

  it('defaults to one hour on my calendar', () => {
    expect(base).toMatchObject({ target: 'mine', startTime: '17:00', endTime: '18:00', allDay: false, lastDate: '2026-11-28' });
    expect(defaultEventForm({ date: '2026-11-28', nowTime: '14:20' }).startTime).toBe('15:00');
  });

  it('builds an insert body with explicit timeZone and default reminders', () => {
    const body = buildEventInsertBody({ ...base, title: ' Dinner ', location: 'Home', notes: '' }, zone);
    expect(body).toEqual({
      summary: 'Dinner', location: 'Home',
      start: { dateTime: '2026-11-28T17:00:00', timeZone: zone },
      end: { dateTime: '2026-11-28T18:00:00', timeZone: zone },
      reminders: { useDefault: true },
    });
  });

  it('ends on the next day when the end time is before the start', () => {
    const f = { ...base, title: 'Late', startTime: '22:00', endTime: '01:00' };
    expect(endsNextDay(f)).toBe(true);
    expect(buildEventInsertBody(f, zone).end).toEqual({ dateTime: '2026-11-29T01:00:00', timeZone: zone });
  });

  it('uses an exclusive end date for all-day events and clears dateTime on patch', () => {
    const f = { ...base, title: 'Trip', allDay: true, lastDate: '2026-11-30' };
    expect(buildEventInsertBody(f, zone)).toMatchObject({ start: { date: '2026-11-28' }, end: { date: '2026-12-01' } });
    expect(buildEventPatch(f, zone)).toMatchObject({ start: { date: '2026-11-28', dateTime: null, timeZone: null } });
    expect(buildEventPatch(base, zone)).toMatchObject({ start: { date: null, timeZone: zone } });
  });

  it('validates title, times and last day', () => {
    expect(validateEventForm(base).title).toBeTruthy();
    expect(validateEventForm({ ...base, title: 'x', endTime: '17:00' }).endTime).toBeTruthy();
    expect(validateEventForm({ ...base, title: 'x', allDay: true, lastDate: '2026-11-27' }).lastDate).toBeTruthy();
    expect(validateEventForm({ ...base, title: 'x' })).toEqual({});
  });

  it('round-trips an existing event into the form', () => {
    expect(formFromEvent(calEvent(), zone)).toMatchObject({ title: 'Dentist', date: '2026-11-28', startTime: '09:00', endTime: '10:00', target: 'mine' });
    expect(formFromEvent(calEvent({ source: 'ours', allDay: true, start: { date: '2026-11-28' }, end: { date: '2026-11-30' } }), zone))
      .toMatchObject({ target: 'ours', allDay: true, lastDate: '2026-11-29' });
    expect(isLongTimedEvent(calEvent({ end: { dateTime: '2026-11-30T10:00:00Z' } }), zone)).toBe(true);
    expect(isLongTimedEvent(calEvent(), zone)).toBe(false);
  });
});

describe('share targets', () => {
  it('patches the instance, or the series parent (plus a stale instance flag)', () => {
    expect(flagTargets(calEvent({ id: 'i1', recurringEventId: 'p1' }), 'instance')).toEqual(['i1']);
    expect(flagTargets(calEvent({ id: 'i1', recurringEventId: 'p1' }), 'series')).toEqual(['p1']);
    expect(flagTargets(calEvent({ id: 'i1', recurringEventId: 'p1', showOnShared: '0' }), 'series')).toEqual(['p1', 'i1']);
    expect(flagTargets(calEvent({ id: 'x' }), 'series')).toEqual(['x']);
  });
});

describe('task chips and agenda', () => {
  const ours = fakeTask({ id: 't1', title: 'Pay rent', list: 'ours', assignees: ['A', 'B'], dueDate: '2026-11-29' });
  const bens = fakeTask({ id: 't2', title: 'Car MOT', list: 'B', assignees: ['B'], dueDate: '2026-11-28', dueTime: '08:00' });
  const done = fakeTask({ id: 't3', list: 'A', assignees: ['A'], dueDate: '2026-11-28', status: 'done' });
  const undated = fakeTask({ id: 't4', dueDate: null });

  it('filters chips by view and drops done or undated to-dos', () => {
    const all = [ours, bens, done, undated];
    expect(tasksForView(all, 'everything').map((t) => t.id)).toEqual(['t1', 't2']);
    expect(tasksForView(all, 'ours').map((t) => t.id)).toEqual(['t1']);
    expect(tasksForView(all, 'A').map((t) => t.id)).toEqual(['t1']);
    expect(tasksForView(all, 'B').map((t) => t.id)).toEqual(['t1', 't2']);
  });

  it('groups events then chips per day inside the range', () => {
    const e1 = merged(calEvent());
    const early = merged(calEvent({ id: 'old', iCalUID: 'old', start: { dateTime: '2026-11-01T09:00:00Z' }, end: { dateTime: '2026-11-01T10:00:00Z' } }));
    const days = agendaDays([early, e1], [ours, bens], zone, { from: '2026-11-28', to: '2026-12-31' });
    expect(days.map((d) => d.date)).toEqual(['2026-11-28', '2026-11-29']);
    expect(days[0]?.items.map((i) => i.kind)).toEqual(['event', 'task']);
  });

  it('maps rows and chips to schedule items in wall-clock time', () => {
    const items = toGridItems([merged(calEvent())], [ours], zone);
    expect(items[0]).toMatchObject({ start: '2026-11-28 09:00:00', end: '2026-11-28 10:00:00', color: 'terracotta', payload: { kind: 'event' } });
    expect(items[1]).toMatchObject({ title: 'To-do: Pay rent', start: '2026-11-29 00:00:00', end: '2026-11-30 00:00:00', payload: { kind: 'task', key: 't1' } });
  });
});
