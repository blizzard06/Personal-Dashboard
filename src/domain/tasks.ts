/**
 * Task rules: list/assignee rules, permissions, sorting, smart filters, Today grouping.
 * OWNER: domain-builder. Pure, no I/O.
 * - Personal list ('A' | 'B'): assignees = [owner]; editable only by the owner; the partner may only
 *   tick done/undone (status/completedAt/completedBy).
 * - 'ours': editable by either; assignees chosen (A, B or both). "Both" = one joint job.
 */
import type { HHmm, ISODate, ListId, Role, Task, UserProfile } from './types';

const notImplemented = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

/** Owner of a personal list; null for 'ours'. */
export function ownerOfList(list: ListId): Role | null {
  return list === 'ours' ? null : list;
}

/** Assignees implied by a list: personal → [owner]; 'ours' → `requested` (deduped, A before B), default ['A','B'] when empty. */
export function assigneesForList(list: ListId, requested?: Role[]): Role[] {
  return notImplemented('assigneesForList');
}

/** Full edit (title, date, list, delete...): ours → anyone; personal → owner only. */
export function canEditTask(task: Task, me: Role): boolean {
  return notImplemented('canEditTask');
}

/** Tick done/undone: both people on every list (partner's personal list included). */
export function canTick(task: Task, me: Role): boolean {
  return notImplemented('canTick');
}

/** Open task whose due moment has passed (date before today, or today with dueTime < nowTime). */
export function isOverdue(task: Task, today: ISODate, nowTime?: HHmm): boolean {
  return notImplemented('isOverdue');
}

/**
 * Default sort: overdue first, then due date/time ascending (date-only before timed on the same
 * day), undated last by sortOrder; ties by createdAt. Done tasks after open ones (by completedAt desc).
 * Returns a new array.
 */
export function sortTasks(tasks: Task[], today: ISODate, nowTime?: HHmm): Task[] {
  return notImplemented('sortTasks');
}

export type SmartFilter = 'assignedToMe' | 'overdue' | 'upcoming' | 'noDate';
export const SMART_FILTER_LABELS: Record<SmartFilter, string> = {
  assignedToMe: 'Assigned to me', overdue: 'Overdue', upcoming: 'Upcoming', noDate: 'No date',
};

/** Applies a smart filter to OPEN tasks ('upcoming' = due today or later). Returns a new array. */
export function smartFilter(tasks: Task[], filter: SmartFilter, me: Role, today: ISODate, nowTime?: HHmm): Task[] {
  return notImplemented('smartFilter');
}

/** Tasks visible on a list tab, optionally including done ones. */
export function tasksForList(tasks: Task[], list: ListId, opts?: { showCompleted?: boolean }): Task[] {
  return notImplemented('tasksForList');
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
export function groupForToday(tasks: Task[], me: Role, today: ISODate, nowTime?: HHmm): TodayGroups {
  return notImplemented('groupForToday');
}

export interface ListChangeEffect {
  /** Assignees after the change. */
  assignees: Role[];
  removed: Role[];
  added: Role[];
  /** True when someone loses their reminder → UI shows "<Partner> will no longer be reminded" inline. */
  needsConfirm: boolean;
}
/** Effect of moving a task to `newList` (and, for 'ours', `newAssignees`). */
export function listChangeEffect(task: Pick<Task, 'list' | 'assignees'>, newList: ListId, newAssignees?: Role[]): ListChangeEffect {
  return notImplemented('listChangeEffect');
}

/** "Done by Ben, 2 h ago" for done tasks; null for open ones. Uses profiles for names. */
export function doneByLabel(task: Task, profiles: Partial<Record<Role, UserProfile>>, now: Date): string | null {
  return notImplemented('doneByLabel');
}

/** Patch that ticks a task done by `me` at `now` (or reopens it when done=false). */
export function tickPatch(done: boolean, me: Role, now: Date): Pick<Task, 'status' | 'completedAt' | 'completedBy'> {
  return done
    ? { status: 'done', completedAt: now.toISOString(), completedBy: me }
    : { status: 'open', completedAt: null, completedBy: null };
}
