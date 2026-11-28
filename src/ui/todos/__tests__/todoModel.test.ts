import { describe, expect, it } from 'vitest';
import type { Category, TaskAlert } from '../../../domain/types';
import { fakeProfile, fakeTask } from '../../../test/fakeBackend';
import {
  UNCATEGORISED_KEY, alertPreviewLine, alertRowState, categoryFilterIds, dueSoonWarning, groupTasksByCategory, joinNames,
  parseEmoji, recentlyCompleted, reorderPlan, taskPatch,
} from '../todoModel';

const NOW = new Date('2026-11-28T12:00:00Z'); // 12:00 in Europe/London

function cat(id: string, name: string, parentId: string | null, sortOrder: number, patch: Partial<Category> = {}): Category {
  return { id, name, emoji: null, parentId, childCount: 0, sortOrder, archivedAt: null, createdBy: 'A', updatedAt: NOW.toISOString(), deletedAt: null, ...patch };
}

const cats: Category[] = [
  cat('home', 'Home', null, 1, { childCount: 1 }),
  cat('repairs', 'Repairs', 'home', 1),
  cat('money', 'Money', null, 2, { childCount: 1 }),
  cat('ins', 'Insurance', 'money', 1),
  cat('old', 'Old', null, 3, { archivedAt: NOW.toISOString() }),
];

const alert = (state: TaskAlert['state'], lastError: string | null = null): TaskAlert => ({ calendarId: 'c', eventId: 'e', version: 1, state, lastError, syncedAt: null });

describe('groupTasksByCategory', () => {
  it('groups by top-level then sub-category in tree order, archived kept, unknown → Uncategorised last', () => {
    const tasks = [
      fakeTask({ id: 't1', categoryId: 'ins', dueDate: '2026-12-05' }),
      fakeTask({ id: 't2', categoryId: 'money' }),
      fakeTask({ id: 't3', categoryId: 'repairs' }),
      fakeTask({ id: 't4', categoryId: 'gone' }),
      fakeTask({ id: 't5', categoryId: null }),
      fakeTask({ id: 't6', categoryId: 'old' }),
      fakeTask({ id: 't7', categoryId: 'ins', dueDate: '2026-12-01' }),
    ];
    const groups = groupTasksByCategory(tasks, cats, NOW);
    expect(groups.map((g) => g.key)).toEqual(['home', 'money', 'old', UNCATEGORISED_KEY]);
    const home = groups[0];
    expect(home?.tasks).toEqual([]);
    expect(home?.children.map((c) => c.key)).toEqual(['repairs']);
    const money = groups[1];
    expect(money?.tasks.map((t) => t.id)).toEqual(['t2']);
    expect(money?.children[0]?.tasks.map((t) => t.id)).toEqual(['t7', 't1']); // sorted by due date
    expect(money?.total).toBe(3);
    expect(groups[3]?.tasks.map((t) => t.id).sort()).toEqual(['t4', 't5']);
  });

  it('leaves out empty categories', () => {
    expect(groupTasksByCategory([], cats, NOW)).toEqual([]);
  });
});

describe('categoryFilterIds', () => {
  it('includes the sub-categories of a top-level category', () => {
    expect([...categoryFilterIds(cats, 'money')].sort()).toEqual(['ins', 'money']);
    expect([...categoryFilterIds(cats, 'ins')]).toEqual(['ins']);
  });
});

describe('recentlyCompleted', () => {
  it('keeps done tasks from the last 30 days, newest first', () => {
    const tasks = [
      fakeTask({ id: 'a', status: 'done', completedAt: '2026-11-27T10:00:00Z' }),
      fakeTask({ id: 'b', status: 'done', completedAt: '2026-10-01T10:00:00Z' }),
      fakeTask({ id: 'c', status: 'done', completedAt: '2026-11-28T10:00:00Z' }),
      fakeTask({ id: 'd', status: 'open' }),
    ];
    expect(recentlyCompleted(tasks, NOW).map((t) => t.id)).toEqual(['c', 'a']);
  });
});

describe('alertRowState', () => {
  const setUp = { A: fakeProfile('A', { deadlinesCalendarId: 'dl-a' }), B: fakeProfile('B', { deadlinesCalendarId: 'dl-b' }) };

  it('is none without a due date or when done', () => {
    expect(alertRowState(fakeTask({ dueDate: null }), setUp, true).kind).toBe('none');
    expect(alertRowState(fakeTask({ dueDate: '2026-12-01', status: 'done' }), setUp, true).kind).toBe('none');
  });
  it('is ok when every assignee is ok', () => {
    expect(alertRowState(fakeTask({ dueDate: '2026-12-01', alerts: { A: alert('ok'), B: alert('ok') } }), setUp, false).kind).toBe('ok');
  });
  it('is broken on error (with detail), and on pending without a token', () => {
    expect(alertRowState(fakeTask({ dueDate: '2026-12-01', alerts: { A: alert('ok'), B: alert('error', 'No access') } }), setUp, true))
      .toEqual({ kind: 'broken', detail: 'No access' });
    expect(alertRowState(fakeTask({ dueDate: '2026-12-01', alerts: { A: alert('pending'), B: alert('ok') } }), setUp, false).kind).toBe('broken');
  });
  it('is syncing on pending with a token', () => {
    expect(alertRowState(fakeTask({ dueDate: '2026-12-01', alerts: { A: alert('pending') } , assignees: ['A'] }), setUp, true).kind).toBe('syncing');
  });
  it('is waiting when an assignee is not set up yet', () => {
    const profiles = { A: setUp.A, B: fakeProfile('B') };
    expect(alertRowState(fakeTask({ dueDate: '2026-12-01', alerts: { A: alert('ok'), B: alert('pending') } }), profiles, false))
      .toEqual({ kind: 'waiting', roles: ['B'] });
  });
});

describe('copy helpers', () => {
  it('joins names', () => {
    expect(joinNames(['Asha'])).toBe('Asha');
    expect(joinNames(['Asha', 'Ben'])).toBe('Asha and Ben');
  });
  it('builds the alert preview line', () => {
    expect(alertPreviewLine(['A', 'B'], (r) => (r === 'A' ? 'Asha' : 'Ben'))).toBe('Reminders: Asha and Ben, through Google Calendar');
  });
});

describe('dueSoonWarning', () => {
  const z = 'Europe/London';
  it('warns when due in less than an hour', () => {
    expect(dueSoonWarning('2026-11-28', '12:30', z, NOW, '09:00')).toMatch(/less than an hour/);
  });
  it('warns when the time has passed', () => {
    expect(dueSoonWarning('2026-11-28', '11:00', z, NOW, '09:00')).toMatch(/already passed/);
    expect(dueSoonWarning('2026-11-28', null, z, NOW, '09:00')).toMatch(/09:00 reminder time has passed/);
    expect(dueSoonWarning('2026-11-20', null, z, NOW, '09:00')).toMatch(/date has passed/);
  });
  it('is quiet otherwise', () => {
    expect(dueSoonWarning('2026-11-28', '14:00', z, NOW, '09:00')).toBeNull();
    expect(dueSoonWarning('2026-11-29', null, z, NOW, '09:00')).toBeNull();
    expect(dueSoonWarning(null, null, z, NOW, '09:00')).toBeNull();
  });
});

describe('reorderPlan', () => {
  it('swaps and renumbers, returning only changed entries', () => {
    const sibs = [{ id: 'a', sortOrder: 1 }, { id: 'b', sortOrder: 2 }, { id: 'c', sortOrder: 3 }];
    expect(reorderPlan(sibs, 1, -1)).toEqual([{ id: 'b', sortOrder: 1 }, { id: 'a', sortOrder: 2 }]);
    expect(reorderPlan(sibs, 0, -1)).toEqual([]);
    expect(reorderPlan(sibs, 2, 1)).toEqual([]);
  });
  it('fixes duplicate sort orders', () => {
    const sibs = [{ id: 'a', sortOrder: 5 }, { id: 'b', sortOrder: 5 }];
    expect(reorderPlan(sibs, 0, 1)).toEqual([{ id: 'b', sortOrder: 1 }, { id: 'a', sortOrder: 2 }]);
  });
});

describe('parseEmoji', () => {
  it('accepts one emoji or empty', () => {
    expect(parseEmoji('')).toEqual({ ok: true, value: null });
    expect(parseEmoji(' 🏠 ')).toEqual({ ok: true, value: '🏠' });
    expect(parseEmoji('👨‍👩‍👧')).toEqual({ ok: true, value: '👨‍👩‍👧' });
  });
  it('rejects several characters or letters', () => {
    expect(parseEmoji('🏠🏠').ok).toBe(false);
    expect(parseEmoji('x').ok).toBe(false);
  });
});

describe('taskPatch', () => {
  it('returns only changed fields and drops the time with the date', () => {
    const t = fakeTask({ title: 'Call', dueDate: '2026-12-01', dueTime: '10:00' });
    expect(taskPatch(t, { title: ' Call ', notes: '', list: t.list, assignees: ['B', 'A'], categoryId: null, dueDate: '2026-12-01', dueTime: '10:00' })).toEqual({});
    expect(taskPatch(t, { title: 'Call mum', notes: '', list: t.list, assignees: ['A'], categoryId: null, dueDate: null, dueTime: '10:00' }))
      .toEqual({ title: 'Call mum', assignees: ['A'], dueDate: null, dueTime: null });
  });
});

describe('no-time reminder note (per assignee)', () => {
  it("uses the assignee's own default time and zone, not mine", async () => {
    const { assigneeAlertTimes, noTimeNote } = await import('../todoModel');
    const nameOf = (r: 'A' | 'B') => (r === 'A' ? 'Asha' : 'Ben');
    const byRole = {
      A: { defaultAlertTime: '09:00', timeZone: 'Europe/London' },
      B: { defaultAlertTime: '07:30', timeZone: 'America/New_York' },
    };
    const onlyBen = assigneeAlertTimes(['B'], byRole, 'Europe/London');
    expect(onlyBen).toEqual([{ role: 'B', time: '07:30', zone: 'America/New_York' }]);
    expect(noTimeNote(onlyBen, 'A', 'Europe/London', nameOf)).toBe("No time set, so Ben's reminder comes at 07:30 (Ben's time) on the day.");
    const both = assigneeAlertTimes(['A', 'B'], byRole, 'Europe/London');
    expect(noTimeNote(both, 'A', 'Europe/London', nameOf)).toBe("No time set: you at 09:00, Ben at 07:30 (Ben's time) on the day.");
    const mine = assigneeAlertTimes(['A'], byRole, 'Europe/London');
    expect(noTimeNote(mine, 'A', 'Europe/London', nameOf)).toBe('No time set, so the reminder comes at 09:00 on the day.');
  });
});
