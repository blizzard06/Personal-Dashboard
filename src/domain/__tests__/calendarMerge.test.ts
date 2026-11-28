import { describe, expect, it } from 'vitest';
import {
  canEditEvent, canMoveToOurs, dedupeKey, effectiveShowOnShared, filterView, groupByDay, mergeEvents, needsParentFlag,
  normaliseGoogleEvent, parentFlagKey, type ShowOnSharedFlag,
} from '../calendarMerge';
import type { MergedEvent } from '../types';
import { ev } from './domainFixtures';

const noFlags = new Map<string, ShowOnSharedFlag>();
const opts = { parentFlags: noFlags, timeZone: 'Europe/London' };

describe('normaliseGoogleEvent', () => {
  const raw = {
    id: 'abc_20261201T100000Z',
    status: 'confirmed',
    summary: 'Dinner with <b>Sam</b>',
    description: '<script>alert(1)</script>',
    location: 'The Pub',
    htmlLink: 'https://www.google.com/calendar/event?eid=abc',
    iCalUID: 'abc@google.com',
    recurringEventId: 'abc',
    originalStartTime: { dateTime: '2026-12-01T10:00:00+00:00', timeZone: 'Europe/London' },
    start: { dateTime: '2026-12-01T10:00:00+00:00', timeZone: 'Europe/London' },
    end: { dateTime: '2026-12-01T11:00:00+00:00', timeZone: 'Europe/London' },
    organizer: { email: 'a@example.com', self: true },
    eventType: 'default',
    attendees: [{ email: 'b@example.com', responseStatus: 'accepted' }, { email: 'a@example.com', self: true, responseStatus: 'tentative' }],
    extendedProperties: { private: { showOnShared: '0' } },
  };

  it('maps the Google resource', () => {
    const e = normaliseGoogleEvent(raw, 'A', 'a@example.com');
    expect(e).not.toBeNull();
    expect(e).toMatchObject({
      id: 'abc_20261201T100000Z', calendarId: 'a@example.com', source: 'A', status: 'confirmed',
      summary: 'Dinner with <b>Sam</b>', description: '<script>alert(1)</script>', location: 'The Pub', allDay: false,
      iCalUID: 'abc@google.com', recurringEventId: 'abc', originalStartTime: '2026-12-01T10:00:00.000Z',
      organizerSelf: true, eventType: 'default', isPrivateHidden: false, showOnShared: '0',
      hdKind: null, hdTaskId: null, hdFor: null, selfResponse: 'tentative',
      start: { dateTime: '2026-12-01T10:00:00+00:00', timeZone: 'Europe/London' },
    });
  });

  it('reads alert markers and all-day dates', () => {
    const e = normaliseGoogleEvent({
      id: 'x1', start: { date: '2026-12-24' }, end: { date: '2026-12-25' },
      extendedProperties: { private: { hdKind: 'deadline', hdTaskId: 't1', hdFor: 'B' } },
    }, 'deadlinesB', 'dl-b');
    expect(e).toMatchObject({ allDay: true, hdKind: 'deadline', hdTaskId: 't1', hdFor: 'B', status: 'confirmed', eventType: 'default', selfResponse: null, organizerSelf: false, recurringEventId: null, originalStartTime: null, summary: '', iCalUID: '' });
  });

  it('marks private events the viewer cannot read and strips their text', () => {
    const e = normaliseGoogleEvent({ id: 'p1', visibility: 'private', start: { dateTime: '2026-12-01T10:00:00Z' }, end: { dateTime: '2026-12-01T11:00:00Z' } }, 'B', 'b@example.com');
    expect(e?.isPrivateHidden).toBe(true);
    expect(e?.summary).toBe('');
    // A private event whose details ARE readable is not hidden.
    expect(normaliseGoogleEvent({ id: 'p2', visibility: 'private', summary: 'Dentist' }, 'B', 'b')?.isPrivateHidden).toBe(false);
    expect(normaliseGoogleEvent({ id: 'p3', visibility: 'confidential', summary: '  ' }, 'B', 'b')?.isPrivateHidden).toBe(true);
  });

  it('canonicalises originalStartTime so copies in different zones match', () => {
    const a = normaliseGoogleEvent({ id: 'i1', iCalUID: 'u', originalStartTime: { dateTime: '2026-12-01T11:00:00+01:00' } }, 'A', 'a');
    const b = normaliseGoogleEvent({ id: 'i1', iCalUID: 'u', originalStartTime: { dateTime: '2026-12-01T05:00:00-05:00' } }, 'B', 'b');
    expect(a && dedupeKey(a)).toBe(b && dedupeKey(b));
    expect(normaliseGoogleEvent({ id: 'i2', originalStartTime: { date: '2026-12-01' } }, 'A', 'a')?.originalStartTime).toBe('2026-12-01');
  });

  it('rejects junk and unsafe values', () => {
    expect(normaliseGoogleEvent(null, 'A', 'a')).toBeNull();
    expect(normaliseGoogleEvent('x', 'A', 'a')).toBeNull();
    expect(normaliseGoogleEvent([], 'A', 'a')).toBeNull();
    expect(normaliseGoogleEvent({ summary: 'no id' }, 'A', 'a')).toBeNull();
    const e = normaliseGoogleEvent({
      id: 'j', summary: 42, htmlLink: 'javascript:alert(1)', status: 'weird', attendees: 'nope',
      extendedProperties: { private: { showOnShared: 'yes', hdFor: 'C', hdKind: 'other' } },
    }, 'A', 'a');
    expect(e).toMatchObject({ summary: '', htmlLink: '', status: 'confirmed', selfResponse: null, showOnShared: null, hdFor: null, hdKind: null });
    expect(normaliseGoogleEvent({ id: 'k', status: 'cancelled' }, 'A', 'a')?.status).toBe('cancelled');
    expect(normaliseGoogleEvent({ id: 'k', attendees: [{ self: true, responseStatus: 'maybe' }] }, 'A', 'a')?.selfResponse).toBeNull();
  });
});

describe('flags', () => {
  it('needsParentFlag only for recurring instances without their own flag', () => {
    expect(needsParentFlag(ev({ recurringEventId: 's1' }))).toBe(true);
    expect(needsParentFlag(ev({ recurringEventId: 's1', showOnShared: '0' }))).toBe(false);
    expect(needsParentFlag(ev({ recurringEventId: null }))).toBe(false);
  });

  it('instance flag wins over the series: instance "0" beats series "1"', () => {
    expect(effectiveShowOnShared(ev({ recurringEventId: 's1', showOnShared: '0' }), '1')).toBe(false);
    expect(effectiveShowOnShared(ev({ recurringEventId: 's1', showOnShared: '1' }), '0')).toBe(true);
    expect(effectiveShowOnShared(ev({ recurringEventId: 's1', showOnShared: null }), '1')).toBe(true);
    expect(effectiveShowOnShared(ev({ recurringEventId: 's1', showOnShared: null }), '0')).toBe(false);
    expect(effectiveShowOnShared(ev({ recurringEventId: 's1', showOnShared: null }), undefined)).toBe(false);
    expect(effectiveShowOnShared(ev({ recurringEventId: null, showOnShared: null }), '1')).toBe(false);
    expect(effectiveShowOnShared(ev({ recurringEventId: null, showOnShared: '1' }), undefined)).toBe(true);
  });

  it('dedupeKey uses iCalUID + originalStartTime, else calendar + id', () => {
    expect(dedupeKey(ev({ iCalUID: 'u1', originalStartTime: null }))).toBe('u1|');
    expect(dedupeKey(ev({ iCalUID: 'u1', originalStartTime: '2026-12-01T10:00:00.000Z' }))).toBe('u1|2026-12-01T10:00:00.000Z');
    expect(dedupeKey(ev({ id: 'x', calendarId: 'cal', iCalUID: '' }))).toBe('cal|x');
  });
});

describe('mergeEvents', () => {
  it('dedupes a joint invitation on both primaries into one row with both initials', () => {
    const aCopy = ev({ id: 'inv', calendarId: 'a@example.com', source: 'A', iCalUID: 'joint@x', organizerSelf: true, selfResponse: 'accepted' });
    const bCopy = ev({ id: 'inv', calendarId: 'b@example.com', source: 'B', iCalUID: 'joint@x', organizerSelf: false, selfResponse: 'accepted' });
    const rows = mergeEvents({ A: [aCopy], B: [bCopy] }, opts);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.people).toEqual(['A', 'B']);
    expect(rows[0]?.event).toBe(aCopy); // organiser's copy
    expect(rows[0]?.inOurs).toBe(false);
  });

  it('B viewing a joint invite organised by A gets B’s own copy (to share / edit / delete)', () => {
    const aCopy = ev({ id: 'inv', calendarId: 'a@example.com', source: 'A', iCalUID: 'joint@x', organizerSelf: true, selfResponse: 'accepted' });
    const bCopy = ev({ id: 'inv', calendarId: 'b@example.com', source: 'B', iCalUID: 'joint@x', organizerSelf: false, selfResponse: 'accepted' });
    const asB = mergeEvents({ A: [aCopy], B: [bCopy] }, { ...opts, viewer: 'B' });
    expect(asB[0]?.event).toBe(bCopy);
    expect(asB[0]?.copies).toEqual([aCopy, bCopy]);
    expect(mergeEvents({ A: [aCopy], B: [bCopy] }, { ...opts, viewer: 'A' })[0]?.event).toBe(aCopy);
  });

  it('flaggedBy says whose copy is in Ours, so the viewer only sees "Stop showing" for their own flag', () => {
    const aCopy = ev({ id: 'inv', calendarId: 'a@example.com', source: 'A', iCalUID: 'joint@y', showOnShared: '1' });
    const bCopy = ev({ id: 'inv', calendarId: 'b@example.com', source: 'B', iCalUID: 'joint@y', showOnShared: null });
    const row = mergeEvents({ A: [aCopy], B: [bCopy] }, { ...opts, viewer: 'B' })[0]!;
    expect(row.inOurs).toBe(true);
    expect(row.flaggedBy).toEqual(['A']);
  });

  it('the viewer’s declined copy does not beat a going copy; Ours still wins', () => {
    const aCopy = ev({ id: 'inv', source: 'A', iCalUID: 'j3', organizerSelf: true, selfResponse: 'accepted' });
    const bCopy = ev({ id: 'inv', calendarId: 'b', source: 'B', iCalUID: 'j3', organizerSelf: false, selfResponse: 'declined' });
    expect(mergeEvents({ A: [aCopy], B: [bCopy] }, { ...opts, viewer: 'B' })[0]?.event).toBe(aCopy);
    const oCopy = ev({ id: 'inv', calendarId: 'ours', source: 'ours', iCalUID: 'j4' });
    const b2 = ev({ id: 'inv', calendarId: 'b', source: 'B', iCalUID: 'j4' });
    expect(mergeEvents({ ours: [oCopy], B: [b2] }, { ...opts, viewer: 'B' })[0]?.event).toBe(oCopy);
  });

  it("treats a bare event on the partner's calendar (no title, notes or place) as private", () => {
    const bare = ev({ id: 'p1', calendarId: 'b', source: 'B', iCalUID: 'p1', summary: '', description: '', location: '' });
    expect(mergeEvents({ B: [bare] }, { ...opts, viewer: 'A' })[0]?.event.isPrivateHidden).toBe(true);
    // Not on my own calendar, and not without a viewer.
    expect(mergeEvents({ B: [bare] }, { ...opts, viewer: 'B' })[0]?.event.isPrivateHidden).toBe(false);
    expect(mergeEvents({ B: [bare] }, opts)[0]?.event.isPrivateHidden).toBe(false);
  });

  it('prefers the organiser copy even when it is B’s', () => {
    const aCopy = ev({ id: 'inv', source: 'A', iCalUID: 'j2', organizerSelf: false });
    const bCopy = ev({ id: 'inv', calendarId: 'b', source: 'B', iCalUID: 'j2', organizerSelf: true });
    expect(mergeEvents({ A: [aCopy], B: [bCopy] }, opts)[0]?.event).toBe(bCopy);
  });

  it('keeps recurring instances separate (originalStartTime) but dedupes each across people', () => {
    const mk = (source: 'A' | 'B', day: string) => ev({
      id: `s_${day}`, calendarId: source, source, iCalUID: 'series@x', recurringEventId: 's',
      originalStartTime: `2026-12-${day}T10:00:00.000Z`, start: { dateTime: `2026-12-${day}T10:00:00Z` }, end: { dateTime: `2026-12-${day}T11:00:00Z` },
    });
    const rows = mergeEvents({ A: [mk('A', '01'), mk('A', '08')], B: [mk('B', '01'), mk('B', '08')] }, opts);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.people.join() === 'A,B')).toBe(true);
  });

  it('declined invitations: struck-through copy when everyone declined; decliner dropped otherwise', () => {
    const onlyDeclined = ev({ id: 'd1', source: 'B', calendarId: 'b', iCalUID: 'd1', organizerSelf: false, selfResponse: 'declined' });
    let rows = mergeEvents({ B: [onlyDeclined] }, opts);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.event.selfResponse).toBe('declined');
    expect(rows[0]?.people).toEqual(['B']);

    const aGoing = ev({ id: 'd2', source: 'A', iCalUID: 'd2', organizerSelf: false, selfResponse: 'accepted' });
    const bDeclined = ev({ id: 'd2', source: 'B', calendarId: 'b', iCalUID: 'd2', organizerSelf: true, selfResponse: 'declined' });
    rows = mergeEvents({ A: [aGoing], B: [bDeclined] }, opts);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.people).toEqual(['A']);
    expect(rows[0]?.event).toBe(aGoing); // a non-declined copy is preferred over the organiser's declined one
  });

  it('effective flag precedence: instance "0" beats series "1" in the Ours view', () => {
    const flags = new Map<string, ShowOnSharedFlag>([[parentFlagKey('a@example.com', 'series'), '1']]);
    const base = { calendarId: 'a@example.com', source: 'A' as const, iCalUID: 'series@x', recurringEventId: 'series' };
    const inherits = ev({ ...base, id: 'i1', originalStartTime: '2026-12-01T10:00:00.000Z' });
    const optedOut = ev({ ...base, id: 'i2', originalStartTime: '2026-12-08T10:00:00.000Z', showOnShared: '0', start: { dateTime: '2026-12-08T10:00:00Z' }, end: { dateTime: '2026-12-08T11:00:00Z' } });
    const rows = mergeEvents({ A: [inherits, optedOut] }, { ...opts, parentFlags: flags });
    const byId = new Map(rows.map((r) => [r.event.id, r]));
    expect(byId.get('i1')?.inOurs).toBe(true);
    expect(byId.get('i2')?.inOurs).toBe(false);
    expect(byId.get('i1')?.seriesShared).toBe(true);
    expect(byId.get('i2')?.seriesShared).toBe(true);
    expect(filterView(rows, 'ours').map((r) => r.event.id)).toEqual(['i1']);
  });

  it('instance "1" on an unflagged series shows only that instance', () => {
    const flags = new Map<string, ShowOnSharedFlag>([[parentFlagKey('a', 's'), null]]);
    const one = ev({ calendarId: 'a', id: 'x1', iCalUID: 's@x', recurringEventId: 's', originalStartTime: '1', showOnShared: '1' });
    const two = ev({ calendarId: 'a', id: 'x2', iCalUID: 's@x', recurringEventId: 's', originalStartTime: '2' });
    const rows = mergeEvents({ A: [one, two] }, { ...opts, parentFlags: flags });
    expect(filterView(rows, 'ours').map((r) => r.event.id)).toEqual(['x1']);
    expect(rows.every((r) => !r.seriesShared)).toBe(true);
  });

  it('Ours calendar events are in Ours; an Ours event also on a primary is one row', () => {
    const oursEv = ev({ id: 'o', calendarId: 'ours-cal', source: 'ours', iCalUID: 'o@x', organizerSelf: false });
    const aCopy = ev({ id: 'o', calendarId: 'a', source: 'A', iCalUID: 'o@x', organizerSelf: false, selfResponse: 'accepted' });
    const rows = mergeEvents({ ours: [oursEv], A: [aCopy] }, opts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ inOurs: true, people: ['A'] });
    expect(rows[0]?.event).toBe(oursEv);
    const oursOnly = mergeEvents({ ours: [ev({ source: 'ours', calendarId: 'ours-cal' })] }, opts);
    expect(oursOnly[0]).toMatchObject({ inOurs: true, people: [] });
  });

  it('never shows Deadlines calendars, alert events or cancelled events', () => {
    const rows = mergeEvents({
      deadlinesA: [ev({ source: 'deadlinesA', hdKind: 'deadline' })],
      deadlinesB: [ev({ source: 'deadlinesB' })],
      A: [ev({ id: 'alertOnPrimary', hdKind: 'deadline' }), ev({ id: 'cancelled', status: 'cancelled' }), ev({ id: 'keep' })],
    }, opts);
    expect(rows.map((r) => r.event.id)).toEqual(['keep']);
  });

  it('keeps private hidden events (as busy blocks) and prefers a readable copy', () => {
    const hidden = ev({ id: 'p', source: 'B', calendarId: 'b', summary: '', isPrivateHidden: true });
    const rows = mergeEvents({ B: [hidden] }, opts);
    expect(rows[0]?.event.isPrivateHidden).toBe(true);
    expect(rows[0]?.people).toEqual(['B']);
    expect(filterView(rows, 'A')).toEqual([]);

    const readable = ev({ id: 'q', source: 'A', iCalUID: 'q@x', organizerSelf: false, summary: 'Party' });
    const hiddenCopy = ev({ id: 'q', source: 'B', calendarId: 'b', iCalUID: 'q@x', organizerSelf: true, summary: '', isPrivateHidden: true });
    expect(mergeEvents({ A: [readable], B: [hiddenCopy] }, opts)[0]?.event).toBe(readable);
  });

  it('sorts by start, all-day first within a day, across sources', () => {
    const allDay = ev({ id: 'allday', start: { date: '2026-12-01' }, end: { date: '2026-12-02' }, allDay: true });
    const early = ev({ id: 'early', source: 'B', calendarId: 'b', start: { dateTime: '2026-12-01T08:00:00Z' }, end: { dateTime: '2026-12-01T09:00:00Z' } });
    const late = ev({ id: 'late', start: { dateTime: '2026-12-01T18:00:00Z' }, end: { dateTime: '2026-12-01T19:00:00Z' } });
    const prevDay = ev({ id: 'prev', source: 'ours', calendarId: 'o', start: { dateTime: '2026-11-30T23:00:00Z' }, end: { dateTime: '2026-11-30T23:30:00Z' } });
    const rows = mergeEvents({ A: [late, allDay], B: [early], ours: [prevDay] }, opts);
    expect(rows.map((r) => r.event.id)).toEqual(['prev', 'allday', 'early', 'late']);
  });

  it('orders by the display zone: 23:30Z is the next day in Tokyo', () => {
    const lateUtc = ev({ id: 'lateUtc', start: { dateTime: '2026-12-01T23:30:00Z' }, end: { dateTime: '2026-12-02T00:30:00Z' } });
    const allDay2 = ev({ id: 'allDay2', start: { date: '2026-12-02' }, end: { date: '2026-12-03' }, allDay: true });
    expect(mergeEvents({ A: [lateUtc, allDay2] }, { ...opts, timeZone: 'Asia/Tokyo' }).map((r) => r.event.id)).toEqual(['allDay2', 'lateUtc']);
    expect(mergeEvents({ A: [lateUtc, allDay2] }, { ...opts, timeZone: 'Europe/London' }).map((r) => r.event.id)).toEqual(['lateUtc', 'allDay2']);
  });

  it('counts the same copy listed twice once', () => {
    const e = ev({ id: 'dup' });
    expect(mergeEvents({ A: [e, { ...e }] }, opts)).toHaveLength(1);
  });

  it('returns [] for no input', () => {
    expect(mergeEvents({}, opts)).toEqual([]);
  });
});

describe('filterView', () => {
  const rows: MergedEvent[] = [
    { key: '1', event: ev(), people: ['A'], inOurs: false, seriesShared: false },
    { key: '2', event: ev(), people: ['A', 'B'], inOurs: true, seriesShared: false },
    { key: '3', event: ev({ source: 'ours' }), people: [], inOurs: true, seriesShared: false },
    { key: '4', event: ev({ source: 'B' }), people: ['B'], inOurs: false, seriesShared: false },
  ];
  it('filters per view', () => {
    expect(filterView(rows, 'everything').map((r) => r.key)).toEqual(['1', '2', '3', '4']);
    expect(filterView(rows, 'ours').map((r) => r.key)).toEqual(['2', '3']);
    expect(filterView(rows, 'A').map((r) => r.key)).toEqual(['1', '2']);
    expect(filterView(rows, 'B').map((r) => r.key)).toEqual(['2', '4']);
  });
});

describe('groupByDay', () => {
  it('groups by local date and spreads multi-day all-day events (end exclusive)', () => {
    const trip = ev({ id: 'trip', start: { date: '2026-12-01' }, end: { date: '2026-12-04' }, allDay: true });
    const meeting = ev({ id: 'meet', start: { dateTime: '2026-12-02T09:00:00Z' }, end: { dateTime: '2026-12-02T10:00:00Z' } });
    const late = ev({ id: 'late', start: { dateTime: '2026-12-02T23:30:00Z' }, end: { dateTime: '2026-12-03T00:30:00Z' } });
    const rows = mergeEvents({ A: [trip, meeting, late] }, opts);
    const days = groupByDay(rows, 'Europe/London');
    expect(days.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(days[1]?.events.map((m) => m.event.id)).toEqual(['trip', 'meet', 'late']);
    // The 23:30–00:30 event touches the 3rd too.
    expect(days[2]?.events.map((m) => m.event.id)).toEqual(['trip', 'late']);
    // In Tokyo the 23:30Z event falls on the 3rd.
    const tokyo = groupByDay(rows, 'Asia/Tokyo');
    expect(tokyo.find((d) => d.date === '2026-12-03')?.events.map((m) => m.event.id)).toEqual(['trip', 'late']);
  });

  it('a one-day all-day event appears once; bad end dates do not loop', () => {
    const one = ev({ id: 'one', start: { date: '2026-12-05' }, end: { date: '2026-12-06' }, allDay: true });
    const broken = ev({ id: 'broken', start: { date: '2026-12-07' }, end: { date: '2026-12-01' }, allDay: true });
    const days = groupByDay(mergeEvents({ A: [one, broken] }, opts), 'UTC');
    expect(days.map((d) => [d.date, d.events.length])).toEqual([['2026-12-05', 1], ['2026-12-07', 1]]);
  });
});

describe('editing and moving', () => {
  const row = (patch: Parameters<typeof ev>[0]): MergedEvent => ({ key: 'k', event: ev(patch), people: [], inOurs: false, seriesShared: false });

  it('my events and Ours events are editable; partner’s are read-only', () => {
    expect(canEditEvent(row({ source: 'A' }), 'A')).toBe(true);
    expect(canEditEvent(row({ source: 'A' }), 'B')).toBe(false);
    expect(canEditEvent(row({ source: 'ours' }), 'B')).toBe(true);
    expect(canEditEvent(row({ source: 'B', isPrivateHidden: true }), 'B')).toBe(false);
  });

  it('"Move it to Ours" only for my own, single, default events', () => {
    expect(canMoveToOurs(ev({ organizerSelf: true, recurringEventId: null, eventType: 'default' }))).toEqual({ ok: true });
    const notMine = canMoveToOurs(ev({ organizerSelf: false }));
    expect(notMine.ok).toBe(false);
    const recurring = canMoveToOurs(ev({ recurringEventId: 's1' }));
    expect(recurring.ok).toBe(false);
    if (!recurring.ok) expect(recurring.reason).toMatch(/Repeating events/);
    const birthday = canMoveToOurs(ev({ eventType: 'birthday' }));
    expect(birthday.ok).toBe(false);
    if (!birthday.ok) expect(birthday.reason).toMatch(/birthday/);
    expect(canMoveToOurs(ev({ source: 'ours' })).ok).toBe(false);
  });
});
