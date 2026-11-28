/**
 * Task rules: list/assignee rules, permissions, sorting, smart filters, Today grouping.
 * OWNER: domain-builder. Pure, no I/O.
 * - Personal list ('A' | 'B'): assignees = [owner]; editable only by the owner; the partner may only
 *   tick done/undone (status/completedAt/completedBy).
 * - 'ours': editable by either; assignees chosen (A, B or both). "Both" = one joint job.
 */
import type { HHmm, ISODate, ListId, Role, Task, UserProfile } from './types';
import { DEMO_NAMES } from './defaults';
import { daysBetween, dueInstantMs, formatRelative, nowHHmm, safeTimeZone, todayISO } from './time';

/**
 * "Now" for task rules. Either:
 * - an ISODate (+ optional `nowTime`): the viewer's wall clock, compared zone-naively with every
 *   task's dueDate/dueTime (fine when everyone shares one zone), or
 * - a Date (the current instant): each task is judged in ITS OWN `timeZone` (today and the current
 *   time are computed per task), so a 17:00 New York task is overdue at 22:01 London time.
 *   Prefer passing `new Date()`.
 */
export type TaskClock = ISODate | Date;

interface LocalNow { today: ISODate; nowTime: HHmm | undefined }

function localNow(task: Pick<Task, 'timeZone'>, clock: TaskClock, nowTime?: HHmm): LocalNow {
  if (clock instanceof Date) {
    const zone = safeTimeZone(task.timeZone);
    return { today: todayISO(zone, clock), nowTime: nowHHmm(zone, clock) };
  }
  return { today: clock, nowTime };
}

const isLiveOpen = (t: Task) => t.deletedAt == null && t.status === 'open';

/** Owner of a personal list; null for 'ours'. */
export function ownerOfList(list: ListId): Role | null {
  return list === 'ours' ? null : list;
}

/** Assignees implied by a list: personal → [owner]; 'ours' → `requested` (deduped, A before B), default ['A','B'] when empty. */
export function assigneesForList(list: ListId, requested?: Role[]): Role[] {
  const owner = ownerOfList(list);
  if (owner) return [owner];
  const set = new Set((requested ?? []).filter((r): r is Role => r === 'A' || r === 'B'));
  const out = (['A', 'B'] as const).filter((r) => set.has(r));
  return out.length ? out : ['A', 'B'];
}

/** Full edit (title, date, list, delete...): ours → anyone; personal → owner only. */
export function canEditTask(task: Task, me: Role): boolean {
  if (task.deletedAt != null) return false;
  return task.list === 'ours' || task.list === me;
}

/** Tick done/undone: both people on every list (partner's personal list included). */
export function canTick(task: Task, me: Role): boolean {
  void me; // Both people may tick on every list; `me` kept for a uniform permission API.
  return task.deletedAt == null;
}

/**
 * Open task whose due moment has passed (date before today, or today with dueTime < nowTime).
 * Date-only tasks become overdue the day after. See TaskClock for zones.
 */
export function isOverdue(task: Task, today: TaskClock, nowTime?: HHmm): boolean {
  if (task.status !== 'open' || task.deletedAt != null || !task.dueDate) return false;
  const local = localNow(task, today, nowTime);
  if (task.dueDate < local.today) return true;
  if (task.dueDate > local.today) return false;
  return task.dueTime != null && local.nowTime != null && task.dueTime < local.nowTime;
}

function cmp(a: number | string, b: number | string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Default sort: overdue first, then due date/time ascending (date-only before timed on the same
 * day; tasks in different zones ordered by their real due instant), undated last by sortOrder;
 * ties by createdAt. Done tasks after open ones (by completedAt desc). Returns a new array.
 */
export function sortTasks(tasks: Task[], today: TaskClock, nowTime?: HHmm): Task[] {
  const keyed = tasks.map((t) => ({
    t,
    done: t.status === 'done',
    overdue: isOverdue(t, today, nowTime),
    due: t.dueDate ? dueInstantMs(t.dueDate, t.dueTime, t.timeZone) : null,
  }));
  keyed.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.done) {
      return cmp(b.t.completedAt ?? '', a.t.completedAt ?? '') || cmp(a.t.id, b.t.id);
    }
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    if ((a.due == null) !== (b.due == null)) return a.due == null ? 1 : -1;
    if (a.due != null && b.due != null) {
      const byDue = cmp(a.due, b.due);
      if (byDue) return byDue;
      const timed = cmp(a.t.dueTime == null ? 0 : 1, b.t.dueTime == null ? 0 : 1);
      if (timed) return timed;
    }
    return cmp(a.t.sortOrder, b.t.sortOrder) || cmp(a.t.createdAt, b.t.createdAt) || cmp(a.t.id, b.t.id);
  });
  return keyed.map((k) => k.t);
}

export type SmartFilter = 'assignedToMe' | 'overdue' | 'upcoming' | 'noDate';
export const SMART_FILTER_LABELS: Record<SmartFilter, string> = {
  assignedToMe: 'Assigned to me', overdue: 'Overdue', upcoming: 'Upcoming', noDate: 'No date',
};

/**
 * Applies a smart filter to OPEN, non-deleted tasks ('upcoming' = due today or later and not
 * overdue). Keeps input order (sort separately). Returns a new array.
 */
export function smartFilter(tasks: Task[], filter: SmartFilter, me: Role, today: TaskClock, nowTime?: HHmm): Task[] {
  return tasks.filter((t) => {
    if (!isLiveOpen(t)) return false;
    switch (filter) {
      case 'assignedToMe':
        return t.assignees.includes(me);
      case 'overdue':
        return isOverdue(t, today, nowTime);
      case 'upcoming': {
        if (!t.dueDate) return false;
        const local = localNow(t, today, nowTime);
        return t.dueDate >= local.today && !isOverdue(t, today, nowTime);
      }
      case 'noDate':
        return t.dueDate == null;
    }
  });
}

/** Tasks visible on a list tab (never soft-deleted ones), optionally including done ones. */
export function tasksForList(tasks: Task[], list: ListId, opts?: { showCompleted?: boolean }): Task[] {
  const showCompleted = opts?.showCompleted ?? false;
  return tasks.filter((t) => t.deletedAt == null && t.list === list && (showCompleted || t.status === 'open'));
}

export interface TodayGroups {
  /** Mine (I'm an assignee), open, overdue. Sorted. */
  overdue: Task[];
  /** Mine, open, due today and not overdue. */
  dueToday: Task[];
  /** Mine, open, due in the next 7 days (tomorrow..today+7). */
  next7: Task[];
  /** Partner's open overdue tasks where I'm not an assignee (collapsed "<Partner>'s overdue (n)"). */
  partnerOverdue: Task[];
}
/** Today page groups. "Today" is judged per task in its own zone when `today` is a Date. */
export function groupForToday(tasks: Task[], me: Role, today: TaskClock, nowTime?: HHmm): TodayGroups {
  const groups: TodayGroups = { overdue: [], dueToday: [], next7: [], partnerOverdue: [] };
  for (const t of tasks) {
    if (!isLiveOpen(t) || !t.dueDate) continue;
    const overdue = isOverdue(t, today, nowTime);
    const mine = t.assignees.includes(me);
    if (!mine) {
      if (overdue) groups.partnerOverdue.push(t);
      continue;
    }
    if (overdue) {
      groups.overdue.push(t);
      continue;
    }
    const diff = daysBetween(localNow(t, today, nowTime).today, t.dueDate);
    if (diff === 0) groups.dueToday.push(t);
    else if (diff >= 1 && diff <= 7) groups.next7.push(t);
  }
  return {
    overdue: sortTasks(groups.overdue, today, nowTime),
    dueToday: sortTasks(groups.dueToday, today, nowTime),
    next7: sortTasks(groups.next7, today, nowTime),
    partnerOverdue: sortTasks(groups.partnerOverdue, today, nowTime),
  };
}

export interface ListChangeEffect {
  /** Assignees after the change. */
  assignees: Role[];
  removed: Role[];
  added: Role[];
  /** True when someone loses their reminder → UI shows "<Partner> will no longer be reminded" inline. */
  needsConfirm: boolean;
}
/**
 * Effect of moving a task to `newList` (and, for 'ours', `newAssignees`). Moving to 'ours'
 * without `newAssignees` keeps the task's current assignees, so nobody silently gains or loses a
 * reminder. Moving to a personal list always assigns its owner only.
 */
export function listChangeEffect(task: Pick<Task, 'list' | 'assignees'>, newList: ListId, newAssignees?: Role[]): ListChangeEffect {
  const requested = newList === 'ours' && newAssignees === undefined ? task.assignees : newAssignees;
  const assignees = assigneesForList(newList, requested);
  const before = new Set(task.assignees);
  const after = new Set(assignees);
  const removed = (['A', 'B'] as const).filter((r) => before.has(r) && !after.has(r));
  const added = (['A', 'B'] as const).filter((r) => after.has(r) && !before.has(r));
  return { assignees, removed, added, needsConfirm: removed.length > 0 };
}

function firstName(role: Role, profiles: Partial<Record<Role, UserProfile>>): string {
  return profiles[role]?.displayName.trim().split(/\s+/)[0] || DEMO_NAMES[role];
}

/** "Done by Ben, 2 h ago" for done tasks; null for open ones. Uses profiles for names. */
export function doneByLabel(task: Task, profiles: Partial<Record<Role, UserProfile>>, now: Date): string | null {
  if (task.status !== 'done') return null;
  const who = task.completedBy ? `Done by ${firstName(task.completedBy, profiles)}` : 'Done';
  return task.completedAt ? `${who}, ${formatRelative(task.completedAt, now)}` : who;
}

/** Patch that ticks a task done by `me` at `now` (or reopens it when done=false). */
export function tickPatch(done: boolean, me: Role, now: Date): Pick<Task, 'status' | 'completedAt' | 'completedBy'> {
  return done
    ? { status: 'done', completedAt: now.toISOString(), completedBy: me }
    : { status: 'open', completedAt: null, completedBy: null };
}
