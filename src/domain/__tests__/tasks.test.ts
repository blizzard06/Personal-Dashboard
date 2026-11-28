import { describe, expect, it } from 'vitest';
import {
  assigneesForList, canEditTask, canTick, doneByLabel, groupForToday, isOverdue, listChangeEffect, ownerOfList,
  smartFilter, sortTasks, tasksForList, tickPatch,
} from '../tasks';
import type { Task } from '../types';
import { NOW_ISO, PROFILES, task } from './domainFixtures';

const ids = (ts: Task[]) => ts.map((t) => t.id);
const TODAY = '2026-11-28';

describe('lists and assignees', () => {
  it('ownerOfList', () => {
    expect(ownerOfList('A')).toBe('A');
    expect(ownerOfList('B')).toBe('B');
    expect(ownerOfList('ours')).toBeNull();
  });

  it('personal list → [owner], ignoring requested assignees', () => {
    expect(assigneesForList('A')).toEqual(['A']);
    expect(assigneesForList('B', ['A'])).toEqual(['B']);
    expect(assigneesForList('A', ['A', 'B'])).toEqual(['A']);
  });

  it('ours → requested, deduped, A before B; both when empty', () => {
    expect(assigneesForList('ours', ['B'])).toEqual(['B']);
    expect(assigneesForList('ours', ['B', 'A', 'B'])).toEqual(['A', 'B']);
    expect(assigneesForList('ours', [])).toEqual(['A', 'B']);
    expect(assigneesForList('ours')).toEqual(['A', 'B']);
  });
});

describe('permissions', () => {
  const asha = task({ list: 'A', assignees: ['A'] });
  const ours = task({ list: 'ours' });

  it('owner may edit their personal list; partner may not', () => {
    expect(canEditTask(asha, 'A')).toBe(true);
    expect(canEditTask(asha, 'B')).toBe(false);
    expect(canEditTask(task({ list: 'B', assignees: ['B'] }), 'A')).toBe(false);
  });

  it('either may edit Ours', () => {
    expect(canEditTask(ours, 'A')).toBe(true);
    expect(canEditTask(ours, 'B')).toBe(true);
  });

  it('partner may only tick a personal-list task (tick yes, edit no)', () => {
    expect(canTick(asha, 'B')).toBe(true);
    expect(canEditTask(asha, 'B')).toBe(false);
    expect(canTick(asha, 'A')).toBe(true);
    expect(canTick(ours, 'B')).toBe(true);
  });

  it('nobody edits or ticks a deleted task', () => {
    const gone = task({ list: 'ours', deletedAt: NOW_ISO });
    expect(canEditTask(gone, 'A')).toBe(false);
    expect(canTick(gone, 'A')).toBe(false);
  });

  it('tickPatch ticks and reopens', () => {
    const now = new Date('2026-11-28T10:00:00Z');
    expect(tickPatch(true, 'B', now)).toEqual({ status: 'done', completedAt: '2026-11-28T10:00:00.000Z', completedBy: 'B' });
    expect(tickPatch(false, 'B', now)).toEqual({ status: 'open', completedAt: null, completedBy: null });
  });
});

describe('listChangeEffect', () => {
  it('moving Ours(both) → my list removes the partner and needs confirmation', () => {
    const e = listChangeEffect({ list: 'ours', assignees: ['A', 'B'] }, 'A');
    expect(e).toEqual({ assignees: ['A'], removed: ['B'], added: [], needsConfirm: true });
  });

  it('moving my list → partner’s list swaps the assignee', () => {
    const e = listChangeEffect({ list: 'A', assignees: ['A'] }, 'B');
    expect(e).toEqual({ assignees: ['B'], removed: ['A'], added: ['B'], needsConfirm: true });
  });

  it('moving my list → Ours keeps assignees unless new ones are given', () => {
    expect(listChangeEffect({ list: 'A', assignees: ['A'] }, 'ours')).toEqual({ assignees: ['A'], removed: [], added: [], needsConfirm: false });
    expect(listChangeEffect({ list: 'A', assignees: ['A'] }, 'ours', ['A', 'B'])).toEqual({ assignees: ['A', 'B'], removed: [], added: ['B'], needsConfirm: false });
    expect(listChangeEffect({ list: 'A', assignees: ['A'] }, 'ours', ['B'])).toEqual({ assignees: ['B'], removed: ['A'], added: ['B'], needsConfirm: true });
  });

  it('changing assignees within Ours', () => {
    expect(listChangeEffect({ list: 'ours', assignees: ['A', 'B'] }, 'ours', ['B']).removed).toEqual(['A']);
    expect(listChangeEffect({ list: 'ours', assignees: ['B'] }, 'ours', ['A', 'B']).needsConfirm).toBe(false);
  });

  it('no change → nothing to confirm', () => {
    expect(listChangeEffect({ list: 'B', assignees: ['B'] }, 'B')).toEqual({ assignees: ['B'], removed: [], added: [], needsConfirm: false });
  });

  it('moving Ours(B only) → A list', () => {
    expect(listChangeEffect({ list: 'ours', assignees: ['B'] }, 'A')).toEqual({ assignees: ['A'], removed: ['B'], added: ['A'], needsConfirm: true });
  });
});

describe('isOverdue', () => {
  it('date before today is overdue; after is not', () => {
    expect(isOverdue(task({ dueDate: '2026-11-27' }), TODAY)).toBe(true);
    expect(isOverdue(task({ dueDate: '2026-11-29' }), TODAY)).toBe(false);
  });

  it('date-only today is not overdue until tomorrow', () => {
    expect(isOverdue(task({ dueDate: TODAY }), TODAY, '23:59')).toBe(false);
  });

  it('timed today is overdue once the time has passed (strictly)', () => {
    const t = task({ dueDate: TODAY, dueTime: '17:00' });
    expect(isOverdue(t, TODAY, '16:59')).toBe(false);
    expect(isOverdue(t, TODAY, '17:00')).toBe(false);
    expect(isOverdue(t, TODAY, '17:01')).toBe(true);
    expect(isOverdue(t, TODAY)).toBe(false); // no time given → only the date counts
  });

  it('done, deleted and undated tasks are never overdue', () => {
    expect(isOverdue(task({ dueDate: '2026-01-01', status: 'done' }), TODAY)).toBe(false);
    expect(isOverdue(task({ dueDate: '2026-01-01', deletedAt: NOW_ISO }), TODAY)).toBe(false);
    expect(isOverdue(task({ dueDate: null }), TODAY)).toBe(false);
  });

  describe('with an instant: each task judged in its own zone', () => {
    // 21:30 UTC = 21:30 London = 16:30 New York = 10:30 next day Auckland.
    const now = new Date('2026-12-01T21:30:00Z');

    it('a 17:00 New York task is not yet overdue at 21:30 London', () => {
      const ny = task({ dueDate: '2026-12-01', dueTime: '17:00', timeZone: 'America/New_York' });
      expect(isOverdue(ny, now)).toBe(false);
      // Zone-naive use (viewer's London clock) would say overdue:
      expect(isOverdue(ny, '2026-12-01', '21:30')).toBe(true);
      expect(isOverdue(ny, new Date('2026-12-01T22:01:00Z'))).toBe(true);
    });

    it('a date-only Auckland task for 1 Dec is overdue once it is 2 Dec there', () => {
      const akl = task({ dueDate: '2026-12-01', timeZone: 'Pacific/Auckland' });
      expect(isOverdue(akl, now)).toBe(true);
      expect(isOverdue(task({ dueDate: '2026-12-01', timeZone: 'Europe/London' }), now)).toBe(false);
    });

    it('an invalid zone falls back to UTC instead of throwing', () => {
      expect(isOverdue(task({ dueDate: '2026-12-01', dueTime: '21:00', timeZone: 'Not/AZone' }), now)).toBe(true);
    });
  });
});

describe('sortTasks', () => {
  it('overdue first, then by due date/time, undated last by sortOrder, done at the end', () => {
    const t = {
      undated2: task({ id: 'undated2', sortOrder: 2 }),
      undated1: task({ id: 'undated1', sortOrder: 1 }),
      later: task({ id: 'later', dueDate: '2026-12-05' }),
      todayTimed: task({ id: 'todayTimed', dueDate: TODAY, dueTime: '18:00' }),
      todayDateOnly: task({ id: 'todayDateOnly', dueDate: TODAY }),
      todayMorning: task({ id: 'todayMorning', dueDate: TODAY, dueTime: '08:00' }),
      overdueNew: task({ id: 'overdueNew', dueDate: '2026-11-27' }),
      overdueOld: task({ id: 'overdueOld', dueDate: '2026-11-01' }),
      doneOld: task({ id: 'doneOld', status: 'done', completedAt: '2026-11-01T00:00:00Z', dueDate: '2026-11-01' }),
      doneNew: task({ id: 'doneNew', status: 'done', completedAt: '2026-11-27T00:00:00Z' }),
    };
    const sorted = sortTasks(Object.values(t), TODAY, '09:00');
    expect(ids(sorted)).toEqual([
      'overdueOld', 'overdueNew', 'todayMorning', // 08:00 has passed at 09:00 → overdue
      'todayDateOnly', 'todayTimed', 'later', 'undated1', 'undated2', 'doneNew', 'doneOld',
    ]);
  });

  it('date-only before timed on the same day; ties by sortOrder then createdAt', () => {
    const a = task({ id: 'a', dueDate: '2026-12-02', dueTime: '00:00' });
    const b = task({ id: 'b', dueDate: '2026-12-02' });
    const c = task({ id: 'c', sortOrder: 5, createdAt: '2026-11-02T00:00:00Z' });
    const d = task({ id: 'd', sortOrder: 5, createdAt: '2026-11-01T00:00:00Z' });
    expect(ids(sortTasks([a, b, c, d], TODAY))).toEqual(['b', 'a', 'd', 'c']);
  });

  it('orders tasks in different zones by their real due instant', () => {
    // 09:00 Tokyo (00:00Z) comes before 08:00 London (08:00Z) on the same date.
    const london = task({ id: 'london', dueDate: '2026-12-03', dueTime: '08:00', timeZone: 'Europe/London' });
    const tokyo = task({ id: 'tokyo', dueDate: '2026-12-03', dueTime: '09:00', timeZone: 'Asia/Tokyo' });
    expect(ids(sortTasks([london, tokyo], new Date('2026-11-28T12:00:00Z')))).toEqual(['tokyo', 'london']);
  });

  it('does not mutate its input', () => {
    const input = [task({ id: 'x', sortOrder: 2 }), task({ id: 'y', sortOrder: 1 })];
    sortTasks(input, TODAY);
    expect(ids(input)).toEqual(['x', 'y']);
  });
});

describe('smartFilter', () => {
  const tasks = [
    task({ id: 'mineOverdue', list: 'A', assignees: ['A'], dueDate: '2026-11-20' }),
    task({ id: 'oursToday', list: 'ours', assignees: ['A', 'B'], dueDate: TODAY, dueTime: '18:00' }),
    task({ id: 'benUpcoming', list: 'B', assignees: ['B'], dueDate: '2026-12-10' }),
    task({ id: 'benNoDate', list: 'B', assignees: ['B'] }),
    task({ id: 'mineDone', list: 'A', assignees: ['A'], status: 'done', dueDate: '2026-11-01' }),
    task({ id: 'mineDeleted', list: 'A', assignees: ['A'], deletedAt: NOW_ISO }),
    task({ id: 'timedPast', list: 'ours', assignees: ['B'], dueDate: TODAY, dueTime: '08:00' }),
  ];

  it('Assigned to me (open only)', () => {
    expect(ids(smartFilter(tasks, 'assignedToMe', 'A', TODAY, '10:00'))).toEqual(['mineOverdue', 'oursToday']);
    expect(ids(smartFilter(tasks, 'assignedToMe', 'B', TODAY, '10:00'))).toEqual(['oursToday', 'benUpcoming', 'benNoDate', 'timedPast']);
  });

  it('Overdue', () => {
    expect(ids(smartFilter(tasks, 'overdue', 'A', TODAY, '10:00'))).toEqual(['mineOverdue', 'timedPast']);
  });

  it('Upcoming = due today or later and not overdue', () => {
    expect(ids(smartFilter(tasks, 'upcoming', 'A', TODAY, '10:00'))).toEqual(['oursToday', 'benUpcoming']);
  });

  it('No date', () => {
    expect(ids(smartFilter(tasks, 'noDate', 'A', TODAY))).toEqual(['benNoDate']);
  });

  it('works with an instant across zones', () => {
    const ny = task({ id: 'ny', dueDate: '2026-12-01', dueTime: '17:00', timeZone: 'America/New_York' });
    const now = new Date('2026-12-01T21:30:00Z');
    expect(ids(smartFilter([ny], 'upcoming', 'A', now))).toEqual(['ny']);
    expect(ids(smartFilter([ny], 'overdue', 'A', now))).toEqual([]);
  });
});

describe('tasksForList', () => {
  const tasks = [
    task({ id: 'a1', list: 'A' }), task({ id: 'a2', list: 'A', status: 'done' }), task({ id: 'a3', list: 'A', deletedAt: NOW_ISO }),
    task({ id: 'o1', list: 'ours' }), task({ id: 'b1', list: 'B' }),
  ];
  it('filters by list and hides done unless asked; never deleted', () => {
    expect(ids(tasksForList(tasks, 'A'))).toEqual(['a1']);
    expect(ids(tasksForList(tasks, 'A', { showCompleted: true }))).toEqual(['a1', 'a2']);
    expect(ids(tasksForList(tasks, 'ours'))).toEqual(['o1']);
    expect(ids(tasksForList(tasks, 'B'))).toEqual(['b1']);
  });
});

describe('groupForToday', () => {
  const tasks = [
    task({ id: 'od', list: 'A', assignees: ['A'], dueDate: '2026-11-25' }),
    task({ id: 'odTimed', list: 'ours', assignees: ['A', 'B'], dueDate: TODAY, dueTime: '08:00' }),
    task({ id: 'today', list: 'ours', assignees: ['A', 'B'], dueDate: TODAY }),
    task({ id: 'todayLater', list: 'A', assignees: ['A'], dueDate: TODAY, dueTime: '20:00' }),
    task({ id: 'tomorrow', list: 'A', assignees: ['A'], dueDate: '2026-11-29' }),
    task({ id: 'day7', list: 'A', assignees: ['A'], dueDate: '2026-12-05' }),
    task({ id: 'day8', list: 'A', assignees: ['A'], dueDate: '2026-12-06' }),
    task({ id: 'benOd', list: 'B', assignees: ['B'], dueDate: '2026-11-20' }),
    task({ id: 'benOursOd', list: 'ours', assignees: ['B'], dueDate: '2026-11-26' }),
    task({ id: 'benToday', list: 'B', assignees: ['B'], dueDate: TODAY }),
    task({ id: 'doneOd', list: 'A', assignees: ['A'], dueDate: '2026-11-01', status: 'done' }),
    task({ id: 'deletedOd', list: 'A', assignees: ['A'], dueDate: '2026-11-01', deletedAt: NOW_ISO }),
    task({ id: 'noDate', list: 'A', assignees: ['A'] }),
  ];

  it('groups my tasks and collapses the partner’s overdue ones', () => {
    const g = groupForToday(tasks, 'A', TODAY, '09:00');
    expect(ids(g.overdue)).toEqual(['od', 'odTimed']);
    expect(ids(g.dueToday)).toEqual(['today', 'todayLater']);
    expect(ids(g.next7)).toEqual(['tomorrow', 'day7']);
    expect(ids(g.partnerOverdue)).toEqual(['benOd', 'benOursOd']);
  });

  it('from Ben’s side', () => {
    const g = groupForToday(tasks, 'B', TODAY, '09:00');
    expect(ids(g.overdue)).toEqual(['benOd', 'benOursOd', 'odTimed']);
    expect(ids(g.dueToday)).toEqual(['benToday', 'today']); // same moment → tie broken by id
    expect(ids(g.next7)).toEqual([]);
    expect(ids(g.partnerOverdue)).toEqual(['od']);
  });

  it('judges each task in its own zone when given an instant', () => {
    // 2026-11-28T23:30Z: London 23:30 on the 28th; Auckland 12:30 on the 29th; LA 15:30 on the 28th.
    const now = new Date('2026-11-28T23:30:00Z');
    const akl = task({ id: 'akl', list: 'A', assignees: ['A'], dueDate: '2026-11-29', timeZone: 'Pacific/Auckland' });
    const aklTimed = task({ id: 'aklTimed', list: 'A', assignees: ['A'], dueDate: '2026-11-29', dueTime: '12:00', timeZone: 'Pacific/Auckland' });
    const la = task({ id: 'la', list: 'A', assignees: ['A'], dueDate: '2026-11-28', dueTime: '16:00', timeZone: 'America/Los_Angeles' });
    const london = task({ id: 'london', list: 'A', assignees: ['A'], dueDate: '2026-11-29', timeZone: 'Europe/London' });
    const g = groupForToday([akl, aklTimed, la, london], 'A', now);
    expect(ids(g.overdue)).toEqual(['aklTimed']);
    expect(ids(g.dueToday)).toEqual(['akl', 'la']);
    expect(ids(g.next7)).toEqual(['london']);
  });
});

describe('doneByLabel', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  it('"Done by Ben, 2 h ago" using first names', () => {
    const t = task({ status: 'done', completedBy: 'B', completedAt: '2026-11-28T10:00:00Z' });
    expect(doneByLabel(t, PROFILES, now)).toBe('Done by Ben, 2 h ago');
  });
  it('falls back to demo names without profiles', () => {
    const t = task({ status: 'done', completedBy: 'A', completedAt: '2026-11-28T11:59:40Z' });
    expect(doneByLabel(t, {}, now)).toBe('Done by Asha, just now');
  });
  it('handles missing fields and open tasks', () => {
    expect(doneByLabel(task({ status: 'done', completedBy: null, completedAt: null }), PROFILES, now)).toBe('Done');
    expect(doneByLabel(task({ status: 'done', completedBy: 'B', completedAt: null }), PROFILES, now)).toBe('Done by Ben');
    expect(doneByLabel(task({ status: 'open' }), PROFILES, now)).toBeNull();
  });
});
