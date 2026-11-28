import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CalEvent, CalendarSource } from '../../../domain/types';

// The shared normaliser is owned by the domain builder; a small stand-in keeps these tests about
// the HTTP client. It drops cancelled events, like a display normaliser would.
vi.mock('../../../domain/calendarMerge', () => ({
  normaliseGoogleEvent: (raw: unknown, source: CalendarSource, calendarId: string): CalEvent | null => {
    const r = raw as { id?: string; status?: string; summary?: string; extendedProperties?: { private?: Record<string, string> } };
    if (!r?.id || r.status === 'cancelled') return null;
    const p = r.extendedProperties?.private ?? {};
    return {
      id: r.id, calendarId, source, summary: r.summary ?? '', description: '', location: '', start: {}, end: {}, allDay: false,
      htmlLink: '', iCalUID: r.id, recurringEventId: null, originalStartTime: null, organizerSelf: true, eventType: 'default',
      status: 'confirmed', isPrivateHidden: false, showOnShared: null,
      hdKind: p.hdKind === 'deadline' ? 'deadline' : null, hdTaskId: p.hdTaskId ?? null, hdFor: p.hdFor === 'A' || p.hdFor === 'B' ? p.hdFor : null,
      selfResponse: null,
    };
  },
}));

import { createCalendarClient } from '../calendarClient';
import { GoogleApiError } from '../errors';
import { StubTokens, googleError, jsonResponse, noSleep, scriptedFetch } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const CAL = 'dl-a@group.calendar.google.com';

function client(replies: Parameters<typeof scriptedFetch>[0], tokens = new StubTokens()) {
  const f = scriptedFetch(replies);
  const sleeps: number[] = [];
  const c = createCalendarClient({ tokens, fetchImpl: f.fetchImpl, sleep: async (ms) => { sleeps.push(ms); }, random: () => 0 });
  return { c, ...f, sleeps, tokens };
}

describe('calendarClient requests', () => {
  it('lists events with singleEvents, the window and paging, sending the Bearer token', async () => {
    const { c, requests } = client([
      jsonResponse(200, { items: [{ id: 'e1', summary: 'One' }], nextPageToken: 'p2' }),
      jsonResponse(200, { items: [{ id: 'e2', summary: 'Two' }, { id: 'e3', status: 'cancelled' }] }),
    ]);
    const evs = await c.listEvents(CAL, 'A', '2026-10-29T00:00:00.000Z', '2027-03-28T00:00:00.000Z');
    expect(evs.map((e) => e.id)).toEqual(['e1', 'e2']);
    const u = new URL(requests[0]!.url);
    expect(u.pathname).toBe(`/calendar/v3/calendars/${encodeURIComponent(CAL)}/events`);
    expect(u.searchParams.get('singleEvents')).toBe('true');
    expect(u.searchParams.get('showDeleted')).toBe('false');
    expect(u.searchParams.get('maxResults')).toBe('2500');
    expect(u.searchParams.get('timeMin')).toBe('2026-10-29T00:00:00.000Z');
    expect(new URL(requests[1]!.url).searchParams.get('pageToken')).toBe('p2');
    expect(requests[0]!.headers.Authorization).toBe('Bearer cal-token');
  });

  it('inserts / patches / deletes / moves with sendUpdates=none', async () => {
    const { c, requests } = client([
      jsonResponse(200, { id: 'abcde1' }),
      jsonResponse(200, { id: 'abcde1' }),
      new Response(null, { status: 204 }),
      jsonResponse(200, { id: 'abcde1' }),
    ]);
    expect(await c.insertEvent(CAL, { id: 'abcde1', summary: 'Due: x' })).toEqual({ id: 'abcde1' });
    await c.patchEvent(CAL, 'abcde1', { summary: 'Due: y' });
    await c.deleteEvent(CAL, 'abcde1');
    await c.moveEvent(CAL, 'abcde1', 'ours@group.calendar.google.com');
    expect(requests.map((r) => [r.method, new URL(r.url).searchParams.get('sendUpdates')])).toEqual([
      ['POST', 'none'], ['PATCH', 'none'], ['DELETE', 'none'], ['POST', 'none'],
    ]);
    expect(requests[0]!.body).toEqual({ id: 'abcde1', summary: 'Due: x' });
    expect(new URL(requests[3]!.url).searchParams.get('destination')).toBe('ours@group.calendar.google.com');
  });

  it('throws 409 conflict on a duplicate id', async () => {
    const { c } = client([googleError(409, 'duplicate', 'The requested identifier already exists.')]);
    await expect(c.insertEvent(CAL, { id: 'abcde1' })).rejects.toMatchObject({ status: 409, kind: 'conflict' });
  });

  it('getEvent returns cancelled events (fallback normaliser) and null for 404/410', async () => {
    const { c } = client([
      jsonResponse(200, { id: 'abcde1', status: 'cancelled', extendedProperties: { private: { hdKind: 'deadline', hdTaskId: 't1', hdFor: 'A' } } }),
      googleError(404, 'notFound'),
      googleError(410, 'deleted'),
    ]);
    expect(await c.getEvent(CAL, 'abcde1', 'deadlinesA')).toMatchObject({ id: 'abcde1', status: 'cancelled', hdTaskId: 't1', hdFor: 'A' });
    expect(await c.getEvent(CAL, 'x', 'deadlinesA')).toBeNull();
    expect(await c.getEvent(CAL, 'y', 'deadlinesA')).toBeNull();
  });

  it('deleting an already-deleted event (410) succeeds', async () => {
    const { c } = client([googleError(410, 'deleted')]);
    await expect(c.deleteEvent(CAL, 'abcde1')).resolves.toBeUndefined();
  });

  it('lists by private property', async () => {
    const { c, requests } = client([jsonResponse(200, { items: [{ id: 'a1', extendedProperties: { private: { hdKind: 'deadline' } } }] })]);
    const evs = await c.listByPrivateProperty(CAL, 'deadlinesA', 'hdKind', 'deadline');
    expect(evs.map((e) => e.hdKind)).toEqual(['deadline']);
    expect(new URL(requests[0]!.url).searchParams.get('privateExtendedProperty')).toBe('hdKind=deadline');
  });

  it('maps the calendar list', async () => {
    const { c } = client([jsonResponse(200, { items: [
      { id: 'asha@example.com', summary: 'asha@example.com', accessRole: 'owner', primary: true, selected: true, defaultReminders: [{ method: 'popup', minutes: 10 }, { method: 'sms', minutes: 5 }] },
      { id: 'dl', summary: 'Deadlines', summaryOverride: 'Deadlines · Asha', accessRole: 'writer' },
    ] })]);
    expect(await c.listCalendars()).toEqual([
      { id: 'asha@example.com', summary: 'asha@example.com', accessRole: 'owner', primary: true, selected: true, hidden: false, defaultReminders: [{ method: 'popup', minutes: 10 }] },
      { id: 'dl', summary: 'Deadlines · Asha', accessRole: 'writer', primary: false, selected: false, hidden: false, defaultReminders: [] },
    ]);
  });
});

describe('calendarClient retries and errors', () => {
  it('backs off on 429, 403 rateLimitExceeded and 5xx, then succeeds', async () => {
    const { c, requests, sleeps } = client([
      googleError(429, 'rateLimitExceeded'),
      googleError(503, 'backendError'),
      jsonResponse(200, { items: [] }),
    ]);
    await c.listEvents(CAL, 'A', 'a', 'b');
    expect(requests).toHaveLength(3);
    expect(sleeps).toEqual([500, 1000]);
  });

  it('honours Retry-After', async () => {
    const { c, sleeps } = client([
      jsonResponse(429, { error: { code: 429, message: 'slow down' } }, { 'Retry-After': '2' }),
      jsonResponse(200, { items: [] }),
    ]);
    await c.listEvents(CAL, 'A', 'a', 'b');
    expect(sleeps).toEqual([2000]);
  });

  it('gives up after 3 attempts', async () => {
    const { c, requests } = client([googleError(500, 'x'), googleError(500, 'x'), googleError(500, 'x')]);
    await expect(c.patchEvent(CAL, 'abcde1', {})).rejects.toMatchObject({ kind: 'server' });
    expect(requests).toHaveLength(3);
  });

  it('does not retry 5xx on an insert without an id (could duplicate), but does with a deterministic id', async () => {
    const a = client([googleError(500, 'x')]);
    await expect(a.c.insertEvent(CAL, { summary: 'user event' })).rejects.toMatchObject({ kind: 'server' });
    expect(a.requests).toHaveLength(1);
    const b = client([googleError(500, 'x'), jsonResponse(200, { id: 'abcde1' })]);
    await expect(b.c.insertEvent(CAL, { id: 'abcde1' })).resolves.toEqual({ id: 'abcde1' });
  });

  it('retries a network failure on reads, then reports network', async () => {
    const { c, requests } = client([new TypeError('Failed to fetch'), new TypeError('Failed to fetch'), new TypeError('Failed to fetch')]);
    await expect(c.getEvent(CAL, 'abcde1', 'deadlinesA')).rejects.toMatchObject({ kind: 'network' });
    expect(requests).toHaveLength(3);
  });

  it('does not call Google while offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const { c, requests } = client([]);
    await expect(c.listEvents(CAL, 'A', 'a', 'b')).rejects.toMatchObject({ kind: 'network', reason: 'offline' });
    expect(requests).toHaveLength(0);
  });

  it('401 → auth error, token dropped from the broker, no retry', async () => {
    const { c, requests, tokens } = client([googleError(401, 'authError', 'Invalid Credentials')]);
    await expect(c.listEvents(CAL, 'A', 'a', 'b')).rejects.toMatchObject({ kind: 'auth' });
    expect(requests).toHaveLength(1);
    expect(tokens.invalidated).toEqual(['cal-token']);
  });

  it('403 insufficientPermissions → scope', async () => {
    const { c } = client([googleError(403, 'insufficientPermissions')]);
    await expect(c.listCalendars()).rejects.toMatchObject({ kind: 'scope' });
  });

  it('403/404 on a whole calendar → sharingRevoked with the calendar id', async () => {
    const a = client([googleError(404, 'notFound')]);
    await expect(a.c.listByPrivateProperty(CAL, 'deadlinesB', 'hdKind', 'deadline')).rejects.toMatchObject({ kind: 'sharingRevoked', calendarId: CAL });
    const b = client([googleError(403, 'requiredAccessLevel', 'You need to have writer access to this calendar.')]);
    await expect(b.c.insertEvent(CAL, { id: 'abcde1' })).rejects.toMatchObject({ kind: 'sharingRevoked', calendarId: CAL });
    const c2 = client([googleError(404, 'notFound')]);
    await expect(c2.c.patchEvent(CAL, 'abcde1', {})).rejects.toMatchObject({ kind: 'notFound' });
  });

  it('without a token, rejects with auth before any request', async () => {
    const tokens = new StubTokens();
    tokens.tokens = {};
    const { c, requests } = client([], tokens);
    await expect(c.listCalendars()).rejects.toBeInstanceOf(GoogleApiError);
    expect(requests).toHaveLength(0);
  });
});

describe('whoAmI', () => {
  it('reads email and sub from userinfo', async () => {
    const { c, requests } = client([jsonResponse(200, { sub: '1234', email: 'asha@example.com' })]);
    expect(await c.whoAmI()).toEqual({ email: 'asha@example.com', sub: '1234' });
    expect(requests[0]!.url).toBe('https://www.googleapis.com/oauth2/v3/userinfo');
  });

  it('falls back to the primary calendar id when userinfo is not allowed (no token drop)', async () => {
    const { c, tokens } = client([googleError(401, 'authError'), jsonResponse(200, { id: 'asha@example.com' })]);
    expect(await c.whoAmI()).toEqual({ email: 'asha@example.com', sub: null });
    expect(tokens.invalidated).toEqual([]);
  });

  it('uses the Drive token when only Drive is connected', async () => {
    const tokens = new StubTokens();
    tokens.tokens = { drive: 'drive-token' };
    const { c, requests } = client([jsonResponse(200, { sub: '1', email: 'asha@example.com' })], tokens);
    await c.whoAmI();
    expect(requests[0]!.headers.Authorization).toBe('Bearer drive-token');
  });
});
