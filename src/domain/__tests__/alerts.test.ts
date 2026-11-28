import { describe, expect, it } from 'vitest';
import {
  alertDeepLink, alertEventId, alertMatchesSpec, alertNeedsAttention, alertSummary, buildAlertEventBody, buildAlertPatch,
  desiredAlerts, planReconcile, serverConfirmsOrphan, specWithVersion, type AlertSpec, type ReconcileAction,
} from '../alerts';
import type { CalEvent, Role, Task, UserProfile } from '../types';
import { defaultProfile } from '../defaults';
import { dayjs } from '../time';

const NOW = '2026-11-28T09:00:00.000Z';
const APP = 'https://duo.example.app/';
const CAL_A = 'dl-a@group.calendar.google.com';
const CAL_B = 'dl-b@group.calendar.google.com';

function profile(role: Role, patch: Partial<UserProfile> = {}): UserProfile {
  const name = role === 'A' ? 'Asha' : 'Ben';
  return {
    ...defaultProfile({ uid: `u-${role}`, role, email: `${name}@example.com`, displayName: name, timeZone: 'Europe/London', now: NOW }),
    deadlinesCalendarId: role === 'A' ? CAL_A : CAL_B,
    ...patch,
  };
}
const profiles = { A: profile('A'), B: profile('B') };

function task(patch: Partial<Task> = {}): Task {
  return {
    id: 't1', title: 'Renew car insurance', notes: '', list: 'ours', assignees: ['A', 'B'], categoryId: null,
    dueDate: '2026-12-15', dueTime: '17:00', timeZone: 'Europe/London', status: 'open', completedAt: null, completedBy: null,
    sourceDocId: null, createdBy: 'B', createdAt: NOW, updatedAt: NOW, sortOrder: 1, alerts: {}, repeat: null, deletedAt: null,
    ...patch,
  };
}

/** A CalEvent as Google would return it for a spec (dateTime with offset). */
function eventFor(spec: AlertSpec, patch: Partial<CalEvent> = {}): CalEvent {
  const g = (p: { dateTime: string; timeZone: string }) => ({ dateTime: dayjs.tz(p.dateTime, p.timeZone).format('YYYY-MM-DDTHH:mm:ssZ'), timeZone: p.timeZone });
  return {
    id: spec.eventId, calendarId: spec.calendarId, source: spec.recipient === 'A' ? 'deadlinesA' : 'deadlinesB',
    summary: spec.summary, description: spec.description, location: '', start: g(spec.start), end: g(spec.end), allDay: false,
    htmlLink: '', iCalUID: `${spec.eventId}@google.com`, recurringEventId: null, originalStartTime: null, organizerSelf: true,
    eventType: 'default', status: 'confirmed', isPrivateHidden: false, showOnShared: null,
    hdKind: 'deadline', hdTaskId: spec.taskId, hdFor: spec.recipient, selfResponse: null,
    ...patch,
  };
}

function specsOf(t: Task, p: Partial<Record<Role, UserProfile>> = profiles) {
  return desiredAlerts(t, p, null, { appUrl: APP });
}

const types = (actions: ReconcileAction[]) => actions.map((a) => a.type);

describe('alertSummary', () => {
  it('prefixes ordinary tasks with "Due:"', () => {
    expect(alertSummary({ title: 'Pay the plumber', sourceDocId: null })).toBe('Due: Pay the plumber');
    expect(alertSummary({ title: '  Book   MOT ', sourceDocId: null })).toBe('Due: Book MOT');
  });

  it('uses renewal titles as-is and never includes numbers', () => {
    expect(alertSummary({ title: "Renew Asha's passport", sourceDocId: 'doc-1' })).toBe("Renew Asha's passport");
    expect(alertSummary({ title: "Renew Asha's passport 123456789", sourceDocId: 'doc-1' })).toBe("Renew Asha's passport");
    expect(alertSummary({ title: "Renew Ben's driving licence (BEN99-123) 2031", sourceDocId: 'doc-2' })).toBe("Renew Ben's driving licence");
    expect(alertSummary({ title: '123 456', sourceDocId: 'doc-3' })).toBe('Renew a document');
    const s = alertSummary({ title: "Renew Asha's passport #X1234567", sourceDocId: 'doc-1' });
    expect(s).not.toMatch(/\d/);
  });
});

describe('desiredAlerts', () => {
  it('creates one timed 15-minute alert per assignee on their own Deadlines calendar', () => {
    const d = specsOf(task());
    expect(d.blocked).toEqual([]);
    expect(d.specs).toHaveLength(2);
    const [a, b] = d.specs;
    expect(a).toMatchObject({
      taskId: 't1', recipient: 'A', calendarId: CAL_A, version: 1, eventId: alertEventId('t1', 'A', 1),
      summary: 'Due: Renew car insurance', description: 'https://duo.example.app/todos?task=t1',
      start: { dateTime: '2026-12-15T17:00:00', timeZone: 'Europe/London' },
      end: { dateTime: '2026-12-15T17:15:00', timeZone: 'Europe/London' },
    });
    expect(b?.calendarId).toBe(CAL_B);
    expect(b?.eventId).toBe(alertEventId('t1', 'B', 1));
  });

  it("starts date-only tasks at the assignee's defaultAlertTime in the assignee's zone", () => {
    const p = { A: profile('A', { defaultAlertTime: '07:45', timeZone: 'Asia/Tokyo' }), B: profile('B', { defaultAlertTime: '08:30', timeZone: 'America/New_York' }) };
    const d = specsOf(task({ dueTime: null, timeZone: 'Europe/London' }), p);
    expect(d.specs.map((s) => [s.recipient, s.start, s.end])).toEqual([
      ['A', { dateTime: '2026-12-15T07:45:00', timeZone: 'Asia/Tokyo' }, { dateTime: '2026-12-15T08:00:00', timeZone: 'Asia/Tokyo' }],
      ['B', { dateTime: '2026-12-15T08:30:00', timeZone: 'America/New_York' }, { dateTime: '2026-12-15T08:45:00', timeZone: 'America/New_York' }],
    ]);
  });

  it('keeps timed tasks in the task zone for both people and handles a 23:50 start crossing midnight', () => {
    const p = { A: profile('A'), B: profile('B', { timeZone: 'America/New_York' }) };
    const d = specsOf(task({ dueTime: '23:50', timeZone: 'Europe/Paris' }), p);
    for (const s of d.specs) {
      expect(s.start).toEqual({ dateTime: '2026-12-15T23:50:00', timeZone: 'Europe/Paris' });
      expect(s.end).toEqual({ dateTime: '2026-12-16T00:05:00', timeZone: 'Europe/Paris' });
    }
  });

  it('falls back to 09:00 and valid zones when profile data is bad', () => {
    const p = { A: profile('A', { defaultAlertTime: 'nonsense', timeZone: 'Not/AZone' }) };
    const d = specsOf(task({ assignees: ['A'], dueTime: null, timeZone: 'Europe/London' }), p);
    expect(d.specs[0]?.start).toEqual({ dateTime: '2026-12-15T09:00:00', timeZone: 'Europe/London' });
  });

  it('wants nothing for done, deleted or undated tasks', () => {
    expect(specsOf(task({ status: 'done' }))).toEqual({ specs: [], blocked: [] });
    expect(specsOf(task({ deletedAt: NOW }))).toEqual({ specs: [], blocked: [] });
    expect(specsOf(task({ dueDate: null }))).toEqual({ specs: [], blocked: [] });
  });

  it('blocks recipients who are not set up and dedupes assignees', () => {
    const d = specsOf(task({ assignees: ['B', 'A', 'B'] }), { A: profile('A'), B: profile('B', { deadlinesCalendarId: null }) });
    expect(d.specs.map((s) => s.recipient)).toEqual(['A']);
    expect(d.blocked).toEqual([{ recipient: 'B', reason: 'not-set-up' }]);
    expect(specsOf(task({ assignees: ['B'] }), { A: profile('A') }).blocked).toEqual([{ recipient: 'B', reason: 'not-set-up' }]);
  });

  it('uses the stored version', () => {
    const d = specsOf(task({ assignees: ['A'], alerts: { A: { calendarId: CAL_A, eventId: 'x', version: 4, state: 'ok', lastError: null, syncedAt: NOW } } }));
    expect(d.specs[0]?.version).toBe(4);
    expect(d.specs[0]?.eventId).toBe(alertEventId('t1', 'A', 4));
  });
});

describe('event bodies', () => {
  const spec = specsOf(task({ assignees: ['A'] })).specs[0] as AlertSpec;

  it('builds the insert body per the brief', () => {
    expect(buildAlertEventBody(spec)).toEqual({
      id: spec.eventId,
      summary: 'Due: Renew car insurance',
      description: alertDeepLink(APP, 't1'),
      start: { dateTime: '2026-12-15T17:00:00', timeZone: 'Europe/London' },
      end: { dateTime: '2026-12-15T17:15:00', timeZone: 'Europe/London' },
      reminders: { useDefault: true },
      transparency: 'transparent',
      status: 'confirmed',
      extendedProperties: { private: { hdKind: 'deadline', hdTaskId: 't1', hdFor: 'A' } },
    });
  });

  it('builds a patch without the id', () => {
    const p = buildAlertPatch(spec);
    expect(p).not.toHaveProperty('id');
    expect(p.reminders).toEqual({ useDefault: true });
  });

  it('matches events returned with an offset or as local time, and rejects differences', () => {
    expect(alertMatchesSpec(eventFor(spec), spec)).toBe(true);
    expect(alertMatchesSpec(eventFor(spec, { start: { dateTime: '2026-12-15T17:00:00', timeZone: 'Europe/London' }, end: { dateTime: '2026-12-15T17:15:00', timeZone: 'Europe/London' } }), spec)).toBe(true);
    expect(alertMatchesSpec(eventFor(spec, { start: { dateTime: '2026-12-15T17:00:00Z' }, end: { dateTime: '2026-12-15T17:15:00Z' } }), spec)).toBe(true);
    expect(alertMatchesSpec(eventFor(spec, { status: 'cancelled' }), spec)).toBe(false);
    expect(alertMatchesSpec(eventFor(spec, { summary: 'Due: other' }), spec)).toBe(false);
    expect(alertMatchesSpec(eventFor(spec, { description: 'hi' }), spec)).toBe(false);
    expect(alertMatchesSpec(eventFor(spec, { hdFor: 'B' }), spec)).toBe(false);
    expect(alertMatchesSpec(eventFor(spec, { start: { dateTime: '2026-12-15T18:00:00+00:00', timeZone: 'Europe/London' } }), spec)).toBe(false);
    expect(alertMatchesSpec(eventFor(spec, { start: { dateTime: '2026-12-15T18:00:00+01:00', timeZone: 'Europe/Paris' } }), spec)).toBe(false);
    expect(alertMatchesSpec(eventFor(spec, { allDay: true, start: { date: '2026-12-15' }, end: { date: '2026-12-16' } }), spec)).toBe(false);
  });
});

describe('planReconcile', () => {
  const plan = (tasks: Task[], existing: CalEvent[], p: Partial<Record<Role, UserProfile>> = profiles) =>
    planReconcile({ tasks, profiles: p, household: null, existing, appUrl: APP, now: NOW });

  it('inserts missing alerts for both assignees', () => {
    const actions = plan([task()], []);
    expect(types(actions)).toEqual(['insert', 'insert']);
  });

  it('marks ok when the events exist and the stored state is stale, and does nothing when all is ok', () => {
    const t = task();
    const evs = specsOf(t).specs.map((s) => eventFor(s));
    const first = plan([t], evs);
    expect(types(first)).toEqual(['markOk', 'markOk']);
    const okTask = task({ alerts: Object.fromEntries(first.map((a) => (a.type === 'markOk' ? [a.recipient, a.alert] : ['x', null]))) });
    expect(plan([okTask], evs)).toEqual([]);
  });

  it('patches on reschedule', () => {
    const before = specsOf(task()).specs.map((s) => eventFor(s));
    const actions = plan([task({ dueDate: '2026-12-20' })], before);
    expect(types(actions)).toEqual(['patch', 'patch']);
    const p = actions[0];
    expect(p?.type === 'patch' && p.spec.start.dateTime).toBe('2026-12-20T17:00:00');
  });

  it("reassigning Both → A deletes B's alert (unassigned)", () => {
    const evs = specsOf(task()).specs.map((s) => eventFor(s));
    const actions = plan([task({ assignees: ['A'] })], evs);
    expect(actions.filter((a) => a.type === 'delete')).toEqual([
      expect.objectContaining({ type: 'delete', taskId: 't1', recipient: 'B', reason: 'unassigned' }),
    ]);
  });

  it('completing, deleting or removing the date makes both alerts delete candidates', () => {
    const evs = specsOf(task()).specs.map((s) => eventFor(s));
    const reasons = (t: Task[]) => plan(t, evs).map((a) => (a.type === 'delete' ? a.reason : a.type));
    expect(reasons([task({ status: 'done' })])).toEqual(['task-done', 'task-done']);
    expect(reasons([task({ deletedAt: NOW })])).toEqual(['task-deleted', 'task-deleted']);
    expect(reasons([task({ dueDate: null })])).toEqual(['no-due-date', 'no-due-date']);
    expect(reasons([])).toEqual(['task-missing', 'task-missing']);
  });

  it('never deletes the alert of a recipient who is merely not set up / not loaded', () => {
    const evs = specsOf(task()).specs.map((s) => eventFor(s));
    const actions = plan([task()], evs, { A: profile('A') });
    expect(actions.filter((a) => a.type === 'delete')).toEqual([]);
    expect(actions).toContainEqual({ type: 'markPending', taskId: 't1', recipient: 'B', reason: 'not-set-up' });
  });

  it('does not re-mark pending when already pending', () => {
    const t = task({ alerts: { B: { calendarId: null, eventId: null, version: 1, state: 'pending', lastError: null, syncedAt: null } } });
    expect(plan([t], [], { A: profile('A') }).filter((a) => a.type === 'markPending')).toEqual([]);
  });

  it('bumps the version when the stored ok event is gone (deleted by hand → cancelled tombstone)', () => {
    const t = task({ assignees: ['A'], alerts: { A: { calendarId: CAL_A, eventId: alertEventId('t1', 'A', 1), version: 1, state: 'ok', lastError: null, syncedAt: NOW } } });
    const actions = plan([t], []);
    expect(actions).toHaveLength(1);
    const a = actions[0];
    expect(a?.type).toBe('insert');
    if (a?.type === 'insert') {
      expect(a.spec.version).toBe(2);
      expect(a.spec.eventId).toBe(alertEventId('t1', 'A', 2));
    }
  });

  it('adopts a newer version another device already created, and marks superseded older ones for deletion', () => {
    const t = task({ assignees: ['A'] });
    const v1 = specsOf(t).specs[0] as AlertSpec;
    const v3 = specWithVersion(v1, 3);
    const actions = plan([t], [eventFor(v1), eventFor(v3)]);
    expect(types(actions)).toEqual(['markOk', 'delete']);
    expect(actions[0]).toMatchObject({ type: 'markOk', alert: { version: 3, eventId: v3.eventId } });
    expect(actions[1]).toMatchObject({ type: 'delete', reason: 'superseded', event: { id: v1.eventId } });
  });

  it('ignores cancelled and non-deadline events', () => {
    const evs = specsOf(task()).specs.map((s) => eventFor(s, { status: 'cancelled' }));
    expect(types(plan([], evs))).toEqual([]);
    expect(types(plan([], [eventFor(specsOf(task()).specs[0] as AlertSpec, { hdKind: null })]))).toEqual([]);
  });

  it('orders actions inserts, patches, markOk, markPending, deletes', () => {
    const tPatch = task({ id: 'p', assignees: ['A'] });
    const tOk = task({ id: 'o', assignees: ['A'] });
    const tIns = task({ id: 'i', assignees: ['A'] });
    const tPend = task({ id: 'q', assignees: ['B'] });
    const pSpec = specsOf(tPatch).specs[0] as AlertSpec;
    const oSpec = specsOf(tOk).specs[0] as AlertSpec;
    const orphan = eventFor(specsOf(task({ id: 'gone', assignees: ['A'] })).specs[0] as AlertSpec);
    const actions = plan([tPend, tPatch, tOk, tIns], [orphan, eventFor(pSpec, { summary: 'old' }), eventFor(oSpec)], { A: profile('A') });
    expect(types(actions)).toEqual(['insert', 'patch', 'markOk', 'markPending', 'delete']);
  });
});

describe('serverConfirmsOrphan', () => {
  const t = task();
  const [a, b] = specsOf(t).specs as [AlertSpec, AlertSpec];
  const confirm = (server: Task | null, ev: CalEvent, p: Partial<Record<Role, UserProfile>> = profiles) => serverConfirmsOrphan(ev, server, p, null, { appUrl: APP });

  it('confirms when the server says missing / deleted / done / undated / unassigned', () => {
    expect(confirm(null, eventFor(a))).toBe(true);
    expect(confirm(task({ deletedAt: NOW }), eventFor(a))).toBe(true);
    expect(confirm(task({ status: 'done' }), eventFor(a))).toBe(true);
    expect(confirm(task({ dueDate: null }), eventFor(a))).toBe(true);
    expect(confirm(task({ assignees: ['A'] }), eventFor(b))).toBe(true);
  });

  it('refuses when the server still wants exactly this event, or the recipient is not set up', () => {
    expect(confirm(t, eventFor(a))).toBe(false);
    expect(confirm(t, eventFor(b), { A: profile('A') })).toBe(false);
  });

  it('confirms an older superseded version but keeps a newer one', () => {
    const server = task({ alerts: { A: { calendarId: CAL_A, eventId: alertEventId('t1', 'A', 2), version: 2, state: 'ok', lastError: null, syncedAt: NOW } } });
    expect(confirm(server, eventFor(a))).toBe(true); // v1 < v2
    expect(confirm(server, eventFor(specWithVersion(a, 3)))).toBe(false); // v3 > v2: another device's newer alert
  });

  it('never deletes events that are not ours', () => {
    expect(confirm(null, eventFor(a, { hdKind: null }))).toBe(false);
  });
});

describe('alertNeedsAttention', () => {
  it('is true for pending/error/missing alerts on tasks that want one', () => {
    expect(alertNeedsAttention(task(), 'A')).toBe(true);
    expect(alertNeedsAttention(task({ alerts: { A: { calendarId: CAL_A, eventId: 'e', version: 1, state: 'error', lastError: 'x', syncedAt: null } } }), 'A')).toBe(true);
    expect(alertNeedsAttention(task({ alerts: { A: { calendarId: CAL_A, eventId: 'e', version: 1, state: 'ok', lastError: null, syncedAt: NOW } } }), 'A')).toBe(false);
    expect(alertNeedsAttention(task({ status: 'done' }), 'A')).toBe(false);
    expect(alertNeedsAttention(task({ dueDate: null }), 'A')).toBe(false);
    expect(alertNeedsAttention(task({ assignees: ['B'] }), 'A')).toBe(false);
  });
});
