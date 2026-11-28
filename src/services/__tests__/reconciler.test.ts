import { describe, expect, it } from 'vitest';
import { createReconciler, MAX_CONSECUTIVE_FAILURES, type ReconcileRunOptions } from '../reconciler';
import { alertEventId, buildAlertEventBody, desiredAlerts, type AlertSpec } from '../../domain/alerts';
import { MAX_DELETIONS_PER_RUN } from '../../domain/defaults';
import { GoogleApiError } from '../google/errors';
import type { Role, Task, UserProfile } from '../../domain/types';
import { APP_URL, CAL_A, CAL_B, FakeCalendar, FakeStore, FakeTokens, NOW, pending, profile, task } from './fakes';

function setup(tasks: Task[], opts: { profiles?: Partial<Record<Role, UserProfile>>; me?: Role | null } = {}) {
  const store = new FakeStore(tasks);
  const calendar = new FakeCalendar();
  const tokens = new FakeTokens();
  let profiles: Partial<Record<Role, UserProfile>> = opts.profiles ?? { A: profile('A'), B: profile('B') };
  const me = opts.me === undefined ? 'A' : opts.me;
  const rec = createReconciler({
    store, calendar, tokens, me: () => me, getProfiles: () => profiles, getHousehold: () => null, appUrl: APP_URL, now: () => NOW,
  });
  const run = (o?: ReconcileRunOptions) => rec.run(store.listenerTasks(), o);
  return { store, calendar, tokens, rec, run, setProfiles: (p: Partial<Record<Role, UserProfile>>) => { profiles = p; } };
}

const idA = (t: Task, v = 1) => alertEventId(t.id, 'A', v);
const idB = (t: Task, v = 1) => alertEventId(t.id, 'B', v);

function specFor(t: Task, role: Role): AlertSpec {
  const s = desiredAlerts(t, { A: profile('A'), B: profile('B') }, null, { appUrl: APP_URL }).specs.find((x) => x.recipient === role);
  if (!s) throw new Error('no spec');
  return s;
}

describe('reconciler: assign', () => {
  it('Both → one alert on each person’s Deadlines calendar, marked ok and logged', async () => {
    const t = task({ alerts: { A: pending(), B: pending() } });
    const { store, calendar, run } = setup([t]);
    const r = await run();
    expect(r).toMatchObject({ inserted: 2, patched: 0, deleted: 0, recreated: 0, markedOk: 2, errors: [], paused: null, skipped: null });
    expect(calendar.liveEvent(CAL_A, idA(t))).toMatchObject({ summary: 'Due: Renew car insurance', hdKind: 'deadline', hdTaskId: t.id, hdFor: 'A' });
    expect(calendar.liveEvent(CAL_B, idB(t))).toMatchObject({ hdFor: 'B' });
    const body = calendar.events.get(`${CAL_A}|${idA(t)}`)?.body;
    expect(body).toMatchObject({
      reminders: { useDefault: true }, transparency: 'transparent',
      start: { dateTime: '2026-12-15T17:00:00', timeZone: 'Europe/London' }, end: { dateTime: '2026-12-15T17:15:00', timeZone: 'Europe/London' },
      description: `${APP_URL}/todos?task=${t.id}`,
    });
    expect(store.get(t.id).alerts.A).toMatchObject({ state: 'ok', calendarId: CAL_A, eventId: idA(t), version: 1, lastError: null });
    expect(store.get(t.id).alerts.B).toMatchObject({ state: 'ok', calendarId: CAL_B, eventId: idB(t), version: 1 });
    expect(store.logs.map((l) => [l.action, l.recipient, l.eventId, l.by])).toEqual([
      ['insert', 'A', idA(t), 'A'],
      ['insert', 'B', idB(t), 'A'],
    ]);
    expect(r.log).toHaveLength(2);
  });

  it('is idempotent: a second run writes nothing', async () => {
    const t = task();
    const { calendar, run, store } = setup([t]);
    await run();
    const writes = store.alertWrites.length;
    const r = await run();
    expect(r).toMatchObject({ inserted: 0, patched: 0, deleted: 0, markedOk: 0 });
    expect(calendar.count('insertEvent')).toBe(2);
    expect(store.alertWrites.length).toBe(writes);
  });

  it.each([
    [['A'] as Role[], [CAL_A]],
    [['B'] as Role[], [CAL_B]],
  ])('assignees %j → alerts only on %j', async (assignees, cals) => {
    const t = task({ assignees, list: assignees[0] ?? 'ours' });
    const { calendar, run } = setup([t]);
    const r = await run();
    expect(r.inserted).toBe(1);
    expect(calendar.live().map((e) => e.calendarId)).toEqual(cals);
  });

  it('renewal tasks get the title as summary, without numbers', async () => {
    const t = task({ title: "Renew Asha's passport 123456789", sourceDocId: 'doc-1', assignees: ['A'], list: 'A', dueTime: '09:00' });
    const { calendar, run } = setup([t]);
    await run();
    const ev = calendar.liveEvent(CAL_A, idA(t));
    expect(ev?.summary).toBe("Renew Asha's passport");
    expect(ev?.summary).not.toMatch(/\d/);
  });

  it("date-only tasks start at the assignee's defaultAlertTime in the assignee's zone", async () => {
    const t = task({ dueTime: null, timeZone: 'Europe/London' });
    const profiles = { A: profile('A', { defaultAlertTime: '07:30', timeZone: 'Asia/Tokyo' }), B: profile('B', { defaultAlertTime: '08:00', timeZone: 'America/New_York' }) };
    const { calendar, run } = setup([t], { profiles });
    await run();
    expect(calendar.events.get(`${CAL_A}|${idA(t)}`)?.body.start).toEqual({ dateTime: '2026-12-15T07:30:00', timeZone: 'Asia/Tokyo' });
    expect(calendar.events.get(`${CAL_B}|${idB(t)}`)?.body.start).toEqual({ dateTime: '2026-12-15T08:00:00', timeZone: 'America/New_York' });
    expect(calendar.events.get(`${CAL_B}|${idB(t)}`)?.body.end).toEqual({ dateTime: '2026-12-15T08:15:00', timeZone: 'America/New_York' });
  });
});

describe('reconciler: changes', () => {
  it("reassign Both → A deletes B's alert (server-confirmed) and keeps A's", async () => {
    const t = task();
    const { store, calendar, run } = setup([t]);
    await run();
    store.update(t.id, { assignees: ['A'] });
    const r = await run();
    expect(r).toMatchObject({ deleted: 1, inserted: 0, patched: 0 });
    expect(store.serverReads).toEqual([t.id]);
    expect(calendar.liveEvent(CAL_B, idB(t))).toBeNull();
    expect(calendar.liveEvent(CAL_A, idA(t))).not.toBeNull();
    expect(store.logs.at(-1)).toMatchObject({ action: 'delete', recipient: 'B', eventId: idB(t), taskId: t.id });
    // The deleted id is a tombstone: B's stored alert now points at the next version.
    expect(store.get(t.id).alerts.B).toMatchObject({ state: 'pending', version: 2, eventId: null });
  });

  it('reschedule patches the existing events in place', async () => {
    const t = task();
    const { store, calendar, run } = setup([t]);
    await run();
    store.update(t.id, { dueDate: '2026-12-20', dueTime: '08:15' });
    const r = await run();
    expect(r).toMatchObject({ patched: 2, inserted: 0, deleted: 0 });
    expect(calendar.events.get(`${CAL_A}|${idA(t)}`)?.body.start).toEqual({ dateTime: '2026-12-20T08:15:00', timeZone: 'Europe/London' });
    expect(calendar.live()).toHaveLength(2);
    expect(store.logs.filter((l) => l.action === 'patch')).toHaveLength(2);
    expect(store.get(t.id).alerts.A).toMatchObject({ state: 'ok', version: 1 });
  });

  it('complete deletes both alerts; reopen creates fresh ones with a new version', async () => {
    const t = task();
    const { store, calendar, run } = setup([t]);
    await run();
    store.update(t.id, { status: 'done', completedAt: NOW.toISOString(), completedBy: 'B' });
    const r1 = await run();
    expect(r1.deleted).toBe(2);
    expect(calendar.live()).toHaveLength(0);

    store.update(t.id, { status: 'open', completedAt: null, completedBy: null });
    const r2 = await run();
    expect(r2).toMatchObject({ inserted: 2, recreated: 0, errors: [] });
    expect(calendar.liveEvent(CAL_A, idA(t, 2))).not.toBeNull();
    expect(calendar.liveEvent(CAL_B, idB(t, 2))).not.toBeNull();
    expect(store.get(t.id).alerts.A).toMatchObject({ state: 'ok', version: 2, eventId: idA(t, 2) });
  });

  it('reopen still works when the version bump after deletion was never saved (409 tombstone → recreate)', async () => {
    const t = task({ assignees: ['A'] });
    const { store, calendar, run } = setup([t]);
    await run();
    const okAlert = store.get(t.id).alerts.A;
    store.update(t.id, { status: 'done' });
    await run();
    // Pretend the pending/v2 write was lost: the task still says ok v1, with the stored eventId cleared
    // (so planReconcile cannot know) and state pending.
    store.update(t.id, { status: 'open', alerts: { A: { ...okAlert!, state: 'pending' } } });
    const r = await run();
    expect(r).toMatchObject({ recreated: 1, inserted: 0 });
    expect(calendar.liveEvent(CAL_A, idA(t, 2))).not.toBeNull();
    expect(store.get(t.id).alerts.A).toMatchObject({ state: 'ok', version: 2 });
    expect(store.logs.at(-1)).toMatchObject({ action: 'recreate', eventId: idA(t, 2) });
  });

  it('soft delete removes the alerts (task missing from the listener, server says deleted)', async () => {
    const t = task();
    const { store, calendar, run } = setup([t]);
    await run();
    store.update(t.id, { deletedAt: NOW.toISOString() });
    const r = await run();
    expect(r.deleted).toBe(2);
    expect(calendar.live()).toHaveLength(0);
    expect(store.logs.filter((l) => l.action === 'delete').map((l) => l.detail)).toEqual(['Removed alert (task-missing)', 'Removed alert (task-missing)']);
  });

  it('an alert deleted by hand in Google Calendar comes back as a new version', async () => {
    const t = task({ assignees: ['A'] });
    const { store, calendar, run } = setup([t]);
    await run();
    calendar.deleteByHand(CAL_A, idA(t));
    const r = await run();
    expect(r.inserted).toBe(1);
    expect(calendar.liveEvent(CAL_A, idA(t, 2))).not.toBeNull();
    expect(store.get(t.id).alerts.A).toMatchObject({ state: 'ok', version: 2, eventId: idA(t, 2) });
  });
});

describe('reconciler: 409 handling', () => {
  it('concurrent insert by the other device: 409 → read back confirmed → ok, no duplicate', async () => {
    const t = task({ assignees: ['A'] });
    const { store, calendar, run } = setup([t]);
    calendar.beforeCall = (op, cal, id) => {
      if (op === 'insertEvent' && id === idA(t) && !calendar.events.has(`${cal}|${id}`)) calendar.put(CAL_A, buildAlertEventBody(specFor(t, 'A')));
    };
    const r = await run();
    expect(r).toMatchObject({ inserted: 0, markedOk: 1, errors: [] });
    expect(calendar.count('getEvent')).toBe(1);
    expect(calendar.live()).toHaveLength(1);
    expect(store.get(t.id).alerts.A).toMatchObject({ state: 'ok', eventId: idA(t), version: 1 });
    expect(store.logs).toEqual([]); // nothing was written by this device
  });

  it('409 on an id whose event differs: read back, patch to the spec, then ok', async () => {
    const t = task({ assignees: ['A'] });
    const { store, calendar, run } = setup([t]);
    calendar.beforeCall = (op, cal, id) => {
      if (op === 'insertEvent' && !calendar.events.has(`${cal}|${id}`)) calendar.put(CAL_A, { ...buildAlertEventBody(specFor(t, 'A')), summary: 'Due: old title' });
    };
    const r = await run();
    expect(r).toMatchObject({ patched: 1, markedOk: 1 });
    expect(calendar.liveEvent(CAL_A, idA(t))?.summary).toBe('Due: Renew car insurance');
    expect(store.get(t.id).alerts.A?.state).toBe('ok');
  });

  it('409 on a cancelled tombstone: bump the version, insert the new id, log recreate', async () => {
    const t = task({ assignees: ['A'] });
    const { store, calendar, run } = setup([t]);
    calendar.put(CAL_A, buildAlertEventBody(specFor(t, 'A')), 'cancelled');
    const r = await run();
    expect(r).toMatchObject({ recreated: 1, inserted: 0, errors: [] });
    expect(calendar.liveEvent(CAL_A, idA(t, 2))).toMatchObject({ hdTaskId: t.id, hdFor: 'A' });
    expect(store.get(t.id).alerts.A).toMatchObject({ state: 'ok', version: 2, eventId: idA(t, 2) });
    expect(store.logs).toEqual([expect.objectContaining({ action: 'recreate', eventId: idA(t, 2) })]);
  });

  it('never marks ok when the 409 read-back fails', async () => {
    const t = task({ assignees: ['A'], alerts: { A: pending() } });
    const { store, calendar, run } = setup([t]);
    calendar.put(CAL_A, buildAlertEventBody(specFor(t, 'A')), 'cancelled');
    calendar.fail('getEvent', new GoogleApiError(503, 'backend error'));
    const r = await run();
    expect(r.errors).toHaveLength(1);
    expect(store.get(t.id).alerts.A?.state).toBe('pending');
  });
});

describe('reconciler: safe deletion', () => {
  it(`deletes at most ${MAX_DELETIONS_PER_RUN} per run, then pauses until a manual run`, async () => {
    const tasks = Array.from({ length: 12 }, () => task({ assignees: ['A'] }));
    const { store, calendar, run } = setup(tasks);
    await run();
    expect(calendar.live()).toHaveLength(12);
    for (const t of tasks) store.update(t.id, { status: 'done' });

    const r1 = await run();
    expect(r1.deleted).toBe(10);
    expect(r1.paused).toMatchObject({ orphanCount: 2 });
    // What a resumed run would remove is listed for the person to check first.
    expect(r1.paused?.candidates).toHaveLength(2);
    expect(r1.paused?.candidates?.[0]).toMatchObject({ reason: expect.any(String), summary: expect.stringMatching(/^Due: /) });
    expect(store.logs.filter((l) => l.action === 'paused')).toHaveLength(1);
    expect(calendar.live()).toHaveLength(2);

    const r2 = await run();
    expect(r2.deleted).toBe(0);
    expect(r2.paused).toMatchObject({ orphanCount: 2 });
    expect(store.logs.filter((l) => l.action === 'paused')).toHaveLength(1);

    const r3 = await run({ manual: true });
    expect(r3.deleted).toBe(2);
    expect(r3.paused).toBeNull();
    expect(calendar.live()).toHaveLength(0);
  });

  it('skips the delete when the server read fails', async () => {
    const t = task({ assignees: ['A'] });
    const { store, calendar, run } = setup([t]);
    await run();
    store.update(t.id, { status: 'done' });
    store.serverRead = async () => {
      throw new Error('unavailable');
    };
    const r = await run();
    expect(r.deleted).toBe(0);
    expect(r.skippedDeletes).toBe(1);
    expect(r.errors[0]?.message).toMatch(/couldn't check the to-do/);
    expect(calendar.liveEvent(CAL_A, idA(t))).not.toBeNull();
    expect(calendar.count('deleteEvent')).toBe(0);
  });

  it('does not delete when the server disagrees with a stale/partial listener snapshot', async () => {
    const t = task();
    const { store, calendar, rec, run } = setup([t]);
    await run();
    // The listener delivers an empty (cached) snapshot; the server still has the open task.
    const r = await rec.run([]);
    expect(r.deleted).toBe(0);
    expect(store.serverReads).toEqual([t.id, t.id]);
    expect(calendar.live()).toHaveLength(2);
  });

  it('never touches events without hdKind=deadline', async () => {
    const { calendar, run } = setup([]);
    calendar.put(CAL_A, { id: 'userevent1', summary: 'Dinner', start: { dateTime: '2026-12-01T19:00:00', timeZone: 'Europe/London' }, end: { dateTime: '2026-12-01T20:00:00', timeZone: 'Europe/London' } });
    const r = await run();
    expect(r.deleted).toBe(0);
    expect(calendar.count('deleteEvent')).toBe(0);
  });
});

describe('reconciler: partner not set up', () => {
  it('keeps the partner alert pending, then flushes it when their Deadlines calendar appears', async () => {
    const t = task({ alerts: { A: pending(), B: pending() } });
    const { store, calendar, run, setProfiles } = setup([t], { profiles: { A: profile('A'), B: profile('B', { deadlinesCalendarId: null }) } });
    const r1 = await run();
    expect(r1).toMatchObject({ inserted: 1, pending: 1, waitingForSetup: ['B'] });
    expect(store.get(t.id).alerts.B?.state).toBe('pending');
    expect(calendar.live(CAL_B)).toHaveLength(0);

    setProfiles({ A: profile('A'), B: profile('B') });
    const r2 = await run();
    expect(r2).toMatchObject({ inserted: 1, pending: 0, waitingForSetup: [] });
    expect(calendar.liveEvent(CAL_B, idB(t))).not.toBeNull();
    expect(store.get(t.id).alerts.B?.state).toBe('ok');
  });

  it('marks a previously ok alert pending when the partner profile has no calendar (and never deletes it)', async () => {
    const t = task();
    const { store, calendar, run, setProfiles } = setup([t]);
    await run();
    setProfiles({ A: profile('A') }); // B's profile missing from the listener
    const r = await run();
    expect(r.deleted).toBe(0);
    expect(calendar.liveEvent(CAL_B, idB(t))).not.toBeNull();
    expect(store.get(t.id).alerts.B?.state).toBe('pending');
  });
});

describe('reconciler: errors and loop breakers', () => {
  it('skips without a calendar token or session', async () => {
    const t = task();
    const a = setup([t]);
    a.tokens.has.calendar = false;
    expect((await a.run()).skipped).toBe('no-token');
    expect(a.calendar.calls).toEqual([]);
    const b = setup([t], { me: null });
    expect((await b.run()).skipped).toBe('no-session');
  });

  it('auth errors abort the run (rejects) and release the mutex', async () => {
    const t = task();
    const { calendar, rec, run } = setup([t]);
    calendar.fail('listByPrivateProperty', new GoogleApiError(401, 'Invalid Credentials', 'authError'));
    await expect(run()).rejects.toMatchObject({ kind: 'auth' });
    expect(rec.isRunning()).toBe(false);
    expect((await run()).inserted).toBe(2);
  });

  it('marks the alert error with what to do when the partner stopped sharing their Deadlines calendar', async () => {
    const t = task();
    const { store, calendar, run } = setup([t]);
    calendar.revoke(CAL_B);
    await run();
    expect(store.get(t.id).alerts.B).toMatchObject({ state: 'error', lastError: expect.stringMatching(/isn't shared with you any more.*Make changes to events/) });
    expect(store.get(t.id).alerts.A?.state).toBe('ok');
  });

  it('a calendar whose sharing was removed is skipped and reported; the other calendar still works', async () => {
    const t = task();
    const { calendar, run } = setup([t]);
    calendar.revoke(CAL_B);
    const r = await run();
    expect(r.inserted).toBe(1);
    expect(r.calendarProblems).toEqual([expect.objectContaining({ recipient: 'B', calendarId: CAL_B, kind: 'sharingRevoked' })]);
    expect(calendar.calls.filter((c) => c.calendarId === CAL_B).map((c) => c.op)).toEqual(['listByPrivateProperty']);
    // Not retried on the next automatic run…
    const r2 = await run();
    expect(calendar.calls.filter((c) => c.calendarId === CAL_B)).toHaveLength(1);
    expect(r2.calendarProblems?.[0]?.calendarId).toBe(CAL_B);
  });

  it(`stops retrying the same failing call after ${MAX_CONSECUTIVE_FAILURES} failures; a manual run retries`, async () => {
    const t = task({ assignees: ['A'] });
    const { store, calendar, run } = setup([t]);
    calendar.fail('insertEvent', new GoogleApiError(400, 'Bad Request', 'invalid'), { times: 10 });
    for (let i = 0; i < 5; i++) await run();
    expect(calendar.count('insertEvent')).toBe(MAX_CONSECUTIVE_FAILURES);
    expect(store.get(t.id).alerts.A).toMatchObject({ state: 'error' });
    expect(store.get(t.id).alerts.A?.lastError).toMatch(/Stopped retrying/);
    await run({ manual: true });
    expect(calendar.count('insertEvent')).toBe(MAX_CONSECUTIVE_FAILURES + 1);
  });

  it('transient errors leave the alert pending (not error)', async () => {
    const t = task({ assignees: ['A'], alerts: { A: pending() } });
    const { store, calendar, run } = setup([t]);
    calendar.fail('insertEvent', new GoogleApiError(503, 'Backend Error', 'backendError'));
    const r = await run();
    expect(r.errors).toHaveLength(1);
    expect(store.get(t.id).alerts.A?.state).toBe('pending');
    expect((await run()).inserted).toBe(1);
  });

  it('stops patching an event that keeps being changed back (devices fighting)', async () => {
    const t = task({ assignees: ['A'] });
    const { calendar, run } = setup([t]);
    await run();
    for (let i = 0; i < 5; i++) {
      const e = calendar.events.get(`${CAL_A}|${idA(t)}`);
      if (e) e.body = { ...e.body, summary: `Due: tampered ${i}` };
      await run();
    }
    expect(calendar.count('patchEvent')).toBe(3);
  });
});

describe('reconciler: mutex', () => {
  it('never runs concurrently; requests during a run coalesce into one follow-up with the latest tasks', async () => {
    const t1 = task({ assignees: ['A'] });
    const t2 = task({ assignees: ['A'] });
    const { store, calendar, rec } = setup([t1, t2]);
    let active = 0;
    let maxActive = 0;
    const original = calendar.listByPrivateProperty.bind(calendar);
    calendar.listByPrivateProperty = async (...args) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return original(...args);
    };
    const reports: number[] = [];
    rec.onReport((r) => reports.push(r.inserted));
    const p1 = rec.run([store.get(t1.id)]);
    expect(rec.isRunning()).toBe(true);
    const p2 = rec.run([store.get(t1.id)]);
    const p3 = rec.run([store.get(t1.id), store.get(t2.id)]);
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(maxActive).toBe(1);
    expect(r1.inserted).toBe(1);
    expect(r2).toBe(r3); // one follow-up run served both callers
    expect(r2.inserted).toBe(1); // t2, from the latest task list
    expect(reports).toEqual([1, 1]);
    expect(rec.isRunning()).toBe(false);
    expect(rec.lastReport()).toBe(r3);
  });
});

describe('reconciler: Deadlines calendar ids are checked', () => {
  const base = (role: 'A' | 'B', patch: Record<string, unknown>) => ({
    uid: role, role, email: role === 'A' ? 'asha@example.com' : 'ben@example.com', primaryCalendarId: role === 'A' ? 'asha@example.com' : 'ben@example.com',
    extraCalendarIds: [], deadlinesCalendarId: null, ...patch,
  }) as unknown as import('../../domain/types').UserProfile;
  const HH = { oursCalendarId: 'ours@group.calendar.google.com' } as unknown as import('../../domain/types').Household;

  it("refuses a partner's Deadlines id that points at my primary or the Ours calendar", async () => {
    const { safeDeadlineIds } = await import('../reconciler');
    const out = safeDeadlineIds(
      { A: base('A', { deadlinesCalendarId: 'dl-a@group.calendar.google.com' }), B: base('B', { deadlinesCalendarId: 'asha@example.com' }) },
      HH, 'A',
    );
    expect(out.A?.deadlinesCalendarId).toBe('dl-a@group.calendar.google.com');
    expect(out.B?.deadlinesCalendarId).toBeNull();
    const ours = safeDeadlineIds({ A: base('A', { deadlinesCalendarId: 'ours@group.calendar.google.com' }) }, HH, 'A');
    expect(ours.A?.deadlinesCalendarId).toBeNull();
    const ownPrimary = safeDeadlineIds({ A: base('A', { deadlinesCalendarId: 'asha@example.com' }) }, HH, 'A');
    expect(ownPrimary.A?.deadlinesCalendarId).toBeNull();
  });

  it("the partner can't switch off my reconciliation by copying or listing my Deadlines id (DL1, DL2)", async () => {
    const { safeDeadlineIds } = await import('../reconciler');
    const mine = 'dl-a@group.calendar.google.com';
    // DL1: B sets their Deadlines id to mine.
    const dl1 = safeDeadlineIds({ A: base('A', { deadlinesCalendarId: mine }), B: base('B', { deadlinesCalendarId: mine }) }, HH, 'A');
    expect(dl1.A?.deadlinesCalendarId).toBe(mine);
    expect(dl1.B?.deadlinesCalendarId).toBeNull();
    // DL2: B lists my Deadlines id among their extra calendars.
    const dl2 = safeDeadlineIds({ A: base('A', { deadlinesCalendarId: mine }), B: base('B', { deadlinesCalendarId: 'dl-b@group.calendar.google.com', extraCalendarIds: [mine] }) }, HH, 'A');
    expect(dl2.A?.deadlinesCalendarId).toBe(mine);
    expect(dl2.B?.deadlinesCalendarId).toBe('dl-b@group.calendar.google.com');
    // On Ben's device his own id is trusted and mine (now colliding with his) is not used there.
    const onBen = safeDeadlineIds({ A: base('A', { deadlinesCalendarId: mine }), B: base('B', { deadlinesCalendarId: mine }) }, HH, 'B');
    expect(onBen.B?.deadlinesCalendarId).toBe(mine);
    expect(onBen.A?.deadlinesCalendarId).toBeNull();
  });
});
