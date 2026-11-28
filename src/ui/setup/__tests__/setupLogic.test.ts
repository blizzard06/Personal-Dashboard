/** Pure Setup & Health logic (OWNER: ui-docs-setup-builder). */
import { describe, expect, it } from 'vitest';
import type { CalendarListEntry } from '../../../services/backend';
import type { Household } from '../../../domain/types';
import { DEFAULT_HOUSEHOLD } from '../../../domain/defaults';
import { fakeProfile } from '../../../test/fakeBackend';
import { buildHealthRows, countRed, formatReminder, permissionProblems, type HealthInput, problemOf } from '../healthChecks';
import { matchCalendars } from '../calendarMatch';
import { monthlyReminderBody, nextMonthStart, testPopupBody, writeTestBody } from '../setupEvents';

const cal = (p: Partial<CalendarListEntry> & { id: string }): CalendarListEntry => ({
  summary: p.id, accessRole: 'owner', primary: false, selected: true, hidden: false, defaultReminders: [], ...p,
});

const LIST: CalendarListEntry[] = [
  cal({ id: 'asha@example.com', summary: 'asha@example.com', primary: true }),
  cal({ id: 'dl-a', summary: 'Deadlines · Asha', defaultReminders: [{ method: 'popup', minutes: 1440 }, { method: 'email', minutes: 1440 }] }),
  cal({ id: 'dl-b', summary: 'Deadlines · Ben', accessRole: 'writer' }),
  cal({ id: 'ours', summary: 'Ours', defaultReminders: [{ method: 'popup', minutes: 30 }] }),
  cal({ id: 'ben@example.com', summary: 'ben@example.com', accessRole: 'reader' }),
  cal({ id: 'work', summary: 'Asha · Work' }),
  cal({ id: 'holidays', summary: 'Holidays in UK', accessRole: 'reader' }),
];

describe('matchCalendars', () => {
  it('matches by name and lists extra candidates I own or can write', () => {
    const m = matchCalendars(LIST, { me: fakeProfile('A'), partner: fakeProfile('B'), household: null, myEmail: 'asha@example.com', partnerEmail: 'ben@example.com' });
    expect(m.myPrimary?.id).toBe('asha@example.com');
    expect(m.myDeadlines?.id).toBe('dl-a');
    expect(m.partnerDeadlines?.id).toBe('dl-b');
    expect(m.ours?.id).toBe('ours');
    expect(m.partnerPrimary?.id).toBe('ben@example.com');
    expect(m.extraCandidates.map((c) => c.id)).toEqual(['work']);
  });

  it('keeps saved choices over name matches', () => {
    const me = fakeProfile('A', { deadlinesCalendarId: 'work', extraCalendarIds: ['gone'] });
    const m = matchCalendars(LIST, { me, partner: null, household: { ...DEFAULT_HOUSEHOLD, oursCalendarId: 'ours' }, myEmail: null, partnerEmail: null });
    expect(m.myDeadlines?.id).toBe('work');
    expect(m.extraSelected).toEqual([]);
  });
});

describe('setup events', () => {
  it('test pop-up is 3 minutes ahead with explicit popup 1 + email 1 overrides', () => {
    const now = new Date('2026-11-28T10:00:00.000Z');
    const { body, startsAt } = testPopupBody(now, 'Europe/London');
    expect(startsAt.toISOString()).toBe('2026-11-28T10:03:00.000Z');
    expect(body.reminders).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 1 }, { method: 'email', minutes: 1 }] });
    expect((body.start as { dateTime: string }).dateTime).toBe('2026-11-28T10:03:00.000Z');
    expect(JSON.stringify(body)).not.toContain('deadline');
  });

  it('write test is in the past with no reminders', () => {
    const body = writeTestBody('2026-11-28', 'Europe/London');
    expect((body.start as { dateTime: string }).dateTime).toBe('2026-11-27T03:00:00');
    expect(body.reminders).toEqual({ useDefault: false, overrides: [] });
  });

  it('monthly reminder repeats from the 1st of next month', () => {
    expect(nextMonthStart('2026-12-15')).toBe('2027-01-01');
    const body = monthlyReminderBody('2026-11-28', '09:00', 'Europe/London', 'https://duo.example');
    expect(body.recurrence).toEqual(['RRULE:FREQ=MONTHLY']);
    expect((body.start as { dateTime: string }).dateTime).toBe('2026-12-01T09:00:00');
    expect((body.end as { dateTime: string }).dateTime).toBe('2026-12-01T09:15:00');
    expect(String(body.description)).toContain('https://duo.example/settings');
  });
});

describe('permissionProblems', () => {
  it('flags anyone, domain, groups and other users; allows me and the partner as reader', () => {
    expect(permissionProblems([
      { id: '1', type: 'user', role: 'owner', emailAddress: 'asha@example.com' },
      { id: '2', type: 'user', role: 'reader', emailAddress: 'Ben@Example.com' },
    ], 'asha@example.com', 'ben@example.com')).toEqual([]);
    const p = permissionProblems([
      { id: '3', type: 'anyone', role: 'reader' },
      { id: '4', type: 'domain', role: 'reader' },
      { id: '5', type: 'user', role: 'reader', emailAddress: 'eve@example.com' },
      { id: '6', type: 'user', role: 'writer', emailAddress: 'ben@example.com' },
    ], 'asha@example.com', 'ben@example.com');
    expect(p).toHaveLength(4);
    expect(p[0]).toMatch(/Anyone with the link/);
  });
});

function input(patch: Partial<HealthInput> = {}): HealthInput {
  const household: Household = { ...DEFAULT_HOUSEHOLD, oursCalendarId: 'ours', lastExportAt: '2026-11-20T00:00:00.000Z' };
  const checks = { consentInProduction: true, sharesAccepted: true, phoneNotifications: true, passkey: true, inactiveAccountManager: true };
  return {
    myRole: 'A',
    me: fakeProfile('A', { deadlinesCalendarId: 'dl-a', primaryCalendarId: 'asha@example.com', lastTestPopupConfirmedAt: '2026-11-25T00:00:00.000Z', setupChecks: checks }),
    partner: fakeProfile('B', { deadlinesCalendarId: 'dl-b', primaryCalendarId: 'ben@example.com', lastTestPopupConfirmedAt: '2026-11-25T00:00:00.000Z', setupChecks: checks }),
    myName: 'Asha', partnerName: 'Ben', household, now: new Date('2026-11-28T10:00:00.000Z'),
    calendarConnected: true,
    grantedScopes: ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'],
    calendar: { status: 'ok', list: LIST, error: null },
    partnerRead: { 'ben@example.com': { state: 'ok', at: new Date() } },
    writeTest: { state: 'ok', at: new Date() },
    drive: { status: 'ok', findings: [], checkedCount: 3, error: null },
    ...patch,
  };
}

const state = (rows: ReturnType<typeof buildHealthRows>, id: string) => rows.find((r) => r.id === id)?.state;

describe('buildHealthRows', () => {
  it('is all green when everything is set up', () => {
    const rows = buildHealthRows(input());
    expect(rows.filter((r) => r.state !== 'green').map((r) => `${r.id}:${r.state}`)).toEqual([]);
    expect(countRed(rows)).toBe(0);
  });

  it('red when my Deadlines has no popup, or the partner Deadlines is noisy for me', () => {
    const list = LIST.map((c) => (c.id === 'dl-a' ? { ...c, defaultReminders: [] } : c.id === 'dl-b' ? { ...c, defaultReminders: [{ method: 'popup' as const, minutes: 10 }] } : c));
    const rows = buildHealthRows(input({ calendar: { status: 'ok', list, error: null } }));
    expect(state(rows, 'my-deadlines-popup')).toBe('red');
    expect(state(rows, 'partner-deadlines-silent')).toBe('red');
    expect(rows.find((r) => r.id === 'my-deadlines-popup')?.fix?.text).toMatch(/Event notifications/);
  });

  it('unknown (not red) without a calendar token', () => {
    const rows = buildHealthRows(input({ calendarConnected: false, calendar: { status: 'no-token', list: [], error: null } }));
    expect(state(rows, 'my-deadlines-popup')).toBe('unknown');
    expect(state(rows, 'ours-defaults')).toBe('unknown');
    expect(rows.find((r) => r.id === 'my-deadlines-popup')?.action).toBe('connect-calendar');
  });

  it('red when the partner primary cannot be read, write test failed or scopes missing', () => {
    const rows = buildHealthRows(input({
      partnerRead: { 'ben@example.com': { state: 'failed', at: new Date(), message: 'Sharing was removed.' } },
      writeTest: { state: 'failed', at: new Date(), message: 'Forbidden' },
      grantedScopes: ['https://www.googleapis.com/auth/calendar.events'],
    }));
    expect(state(rows, 'partner-primary-readable')).toBe('red');
    expect(state(rows, 'partner-write-test')).toBe('red');
    expect(state(rows, 'scopes')).toBe('red');
  });

  it('partner extra calendars get their own row', () => {
    const partner = fakeProfile('B', { deadlinesCalendarId: 'dl-b', primaryCalendarId: 'ben@example.com', extraCalendarIds: ['gym'] });
    const rows = buildHealthRows(input({ partner }));
    expect(state(rows, 'partner-extra-gym')).toBe('red');
  });

  it('export amber after 35 days; test pop-up red when never confirmed', () => {
    const base = input();
    const rows = buildHealthRows({
      ...base,
      household: { ...base.household, lastExportAt: '2026-10-01T00:00:00.000Z' },
      me: base.me ? { ...base.me, lastTestPopupConfirmedAt: null } : null,
    });
    expect(state(rows, 'last-export')).toBe('amber');
    expect(state(rows, 'test-popup-me')).toBe('red');
  });

  it('passkeys red until BOTH have ticked; partner status visible', () => {
    const base = input();
    const partner = base.partner ? { ...base.partner, setupChecks: { ...base.partner.setupChecks, passkey: false } } : null;
    const rows = buildHealthRows({ ...base, partner });
    expect(state(rows, 'passkeys')).toBe('red');
    expect(rows.find((r) => r.id === 'passkeys')?.detail).toContain('Ben');
    expect(state(rows, 'partner-setup')).toBe('amber');
  });

  it('Drive findings are red and list the problem', () => {
    const rows = buildHealthRows(input({ drive: { status: 'ok', findings: [{ fileId: 'f', label: '"Passport"', problems: ['Anyone with the link can open it'] }], checkedCount: 2, error: null } }));
    expect(state(rows, 'drive-permissions')).toBe('red');
    expect(rows.find((r) => r.id === 'drive-permissions')?.detail).toContain('Anyone with the link');
    // What couldn't be checked is amber, never green.
    const linkOnly = buildHealthRows(input({ drive: { status: 'ok', findings: [], checkedCount: 2, error: null, linkOnly: ['"Passport"'] } }));
    expect(state(linkOnly, 'drive-permissions')).toBe('amber');
    expect(linkOnly.find((r) => r.id === 'drive-permissions')?.detail).toMatch(/added by link/);
    const unchecked = buildHealthRows(input({ drive: { status: 'ok', findings: [], checkedCount: 1, error: null, unchecked: ['"Lease"'] } }));
    expect(state(unchecked, 'drive-permissions')).toBe('amber');
    const notUsed = buildHealthRows(input({ drive: { status: 'not-used', findings: [], checkedCount: 0, error: null, linkOnly: ['"Licence"'] } }));
    expect(state(notUsed, 'drive-permissions')).toBe('amber');
    // A folder the partner isn't on yet is amber and says so.
    const notShared = buildHealthRows(input({ drive: { status: 'ok', findings: [], checkedCount: 2, error: null, notShared: ['Your IDs folder'] } }));
    expect(state(notShared, 'drive-permissions')).toBe('amber');
    expect(notShared.find((r) => r.id === 'drive-permissions')?.detail).toMatch(/Your IDs folder isn't shared with Ben yet/);
  });

  it('the summary names the problem, never the pass-title', () => {
    const rows = buildHealthRows(input({}));
    const exp = rows.find((r) => r.id === 'last-export')!;
    expect(problemOf(exp, 'Ben')).toBe('no backup this month');
    expect(problemOf({ ...exp, id: 'partner-setup' }, 'Ben')).toBe("Ben's setup isn't finished");
  });

  it('waiting for the partner is not red', () => {
    const rows = buildHealthRows(input({ partner: null }));
    expect(state(rows, 'partner-deadlines-silent')).toBe('unknown');
    expect(state(rows, 'partner-write-test')).toBe('unknown');
  });
});

describe('formatReminder', () => {
  it('reads like Google Calendar', () => {
    expect(formatReminder({ method: 'popup', minutes: 1440 })).toBe('pop-up 1 day');
    expect(formatReminder({ method: 'popup', minutes: 0 })).toBe('pop-up at the start');
    expect(formatReminder({ method: 'email', minutes: 120 })).toBe('email 2 hours');
    expect(formatReminder({ method: 'popup', minutes: 30 })).toBe('pop-up 30 min');
  });
});
