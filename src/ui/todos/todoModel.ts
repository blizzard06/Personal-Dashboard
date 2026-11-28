/**
 * Pure view-model helpers for the To-dos screens (no React, no I/O). OWNER: ui-todos-builder.
 * Business rules live in domain/tasks.ts and domain/categories.ts; this file only shapes data
 * for display (grouping, alert icon state, editor warnings, reorder plans, patches).
 */
import type { Category, HHmm, ISODate, ListId, Role, Task, UserProfile } from '../../domain/types';
import { buildTree } from '../../domain/categories';
import { sortTasks } from '../../domain/tasks';
import { isValidHHmm, minutesUntil, safeTimeZone, todayISO } from '../../domain/time';
import { DEFAULT_ALERT_TIME } from '../../domain/defaults';

/** Group key for tasks without a (live) category. */
export const UNCATEGORISED_KEY = 'uncategorised';

export interface TaskSubGroup { key: string; category: Category; tasks: Task[] }
export interface TaskGroup {
  key: string;
  /** null = Uncategorised. */
  category: Category | null;
  /** Tasks filed directly on this (top-level) category. */
  tasks: Task[];
  /** Sub-categories that have tasks, in tree order. */
  children: TaskSubGroup[];
  total: number;
}

/**
 * Groups tasks by top-level category, then sub-category, in tree order (archived categories
 * included so their to-dos never disappear). Unknown/deleted categories → Uncategorised (last).
 * Each bucket is sorted with the domain's default sort. Empty buckets are left out.
 */
export function groupTasksByCategory(tasks: Task[], categories: Category[], now: Date): TaskGroup[] {
  const tree = buildTree(categories, { includeArchived: true });
  const place = new Map<string, { top: string; child: string | null }>();
  for (const node of tree) {
    place.set(node.category.id, { top: node.category.id, child: null });
    for (const c of node.children) place.set(c.id, { top: node.category.id, child: c.id });
  }
  const buckets = new Map<string, Task[]>();
  const push = (key: string, t: Task) => {
    const list = buckets.get(key) ?? [];
    list.push(t);
    buckets.set(key, list);
  };
  for (const t of tasks) {
    const p = t.categoryId != null ? place.get(t.categoryId) : undefined;
    push(p ? (p.child ?? p.top) : UNCATEGORISED_KEY, t);
  }
  const sorted = (key: string) => sortTasks(buckets.get(key) ?? [], now);

  const groups: TaskGroup[] = [];
  for (const node of tree) {
    const own = sorted(node.category.id);
    const children = node.children
      .map((c) => ({ key: c.id, category: c, tasks: sorted(c.id) }))
      .filter((g) => g.tasks.length > 0);
    const total = own.length + children.reduce((n, g) => n + g.tasks.length, 0);
    if (total > 0) groups.push({ key: node.category.id, category: node.category, tasks: own, children, total });
  }
  const uncategorised = sorted(UNCATEGORISED_KEY);
  if (uncategorised.length > 0) {
    groups.push({ key: UNCATEGORISED_KEY, category: null, tasks: uncategorised, children: [], total: uncategorised.length });
  }
  return groups;
}

/** A category id plus its live children (filtering by a top-level category includes its sub-categories). */
export function categoryFilterIds(categories: Category[], id: string): Set<string> {
  const ids = new Set<string>([id]);
  for (const c of categories) if (c.deletedAt == null && c.parentId === id) ids.add(c.id);
  return ids;
}

/** Done tasks completed within `days` (newest first) — the "Show completed" section. */
export function recentlyCompleted(tasks: Task[], now: Date, days = 30): Task[] {
  const cutoff = now.getTime() - days * 86_400_000;
  return tasks
    .filter((t) => t.status === 'done' && t.deletedAt == null && (t.completedAt == null || Date.parse(t.completedAt) >= cutoff))
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
}

export type AlertRowState =
  /** No reminder expected (no due date, done, deleted). */
  | { kind: 'none' }
  /** Every assignee's alert is on Google Calendar. */
  | { kind: 'ok' }
  /** Waiting for the reconciler (a token exists). */
  | { kind: 'syncing' }
  /** Red: "Alert not set — tap to fix". */
  | { kind: 'broken'; detail: string | null }
  /** Someone isn't set up yet, so their reminder waits (not an error). */
  | { kind: 'waiting'; roles: Role[] };

/**
 * Alert icon state for a row. Error beats everything; a pending alert for a set-up recipient
 * is red when there is no calendar token (nothing will set it until someone taps), otherwise
 * "syncing". Recipients without a Deadlines calendar are "waiting" (they flush automatically).
 */
export function alertRowState(task: Task, profiles: Partial<Record<Role, UserProfile>>, hasCalendarToken: boolean): AlertRowState {
  if (task.status !== 'open' || task.deletedAt != null || task.dueDate == null || task.assignees.length === 0) return { kind: 'none' };
  let broken: { detail: string | null } | null = null;
  let syncing = false;
  const waiting: Role[] = [];
  for (const r of task.assignees) {
    const a = task.alerts[r];
    if (a?.state === 'ok') continue;
    if (a?.state === 'error') {
      broken = broken ?? { detail: a.lastError };
      continue;
    }
    const setUp = profiles[r]?.deadlinesCalendarId != null;
    if (!setUp) waiting.push(r);
    else if (!hasCalendarToken) broken = broken ?? { detail: null };
    else syncing = true;
  }
  if (broken) return { kind: 'broken', detail: broken.detail };
  if (syncing) return { kind: 'syncing' };
  if (waiting.length > 0) return { kind: 'waiting', roles: waiting };
  return { kind: 'ok' };
}

/** "Asha", "Asha and Ben". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;
}

/** Editor preview: "Reminders: Asha and Ben, through Google Calendar". */
export function alertPreviewLine(assignees: Role[], nameOf: (r: Role) => string): string {
  return `Reminders: ${joinNames(assignees.map(nameOf))}, through Google Calendar`;
}

/**
 * Warning for a due moment that is too close (< 1 hour) or already past. Date-only tasks are
 * reminded at `defaultAlertTime`. Returns null when there is nothing to warn about.
 */
/** When a to-do has no due time, each assignee's reminder comes at THEIR default time, in THEIR zone (alerts.alertTiming). */
export interface AssigneeAlertTime { role: Role; time: HHmm; zone: string }

export function assigneeAlertTimes(
  assignees: readonly Role[],
  byRole: Partial<Record<Role, Pick<UserProfile, 'defaultAlertTime' | 'timeZone'>>>,
  fallbackZone: string,
): AssigneeAlertTime[] {
  return assignees.map((role) => {
    const p = byRole[role];
    const time = p?.defaultAlertTime && isValidHHmm(p.defaultAlertTime) ? p.defaultAlertTime : DEFAULT_ALERT_TIME;
    return { role, time, zone: safeTimeZone(p?.timeZone ?? fallbackZone) };
  });
}

/**
 * The "No time set" line under the reminder preview: one time when everyone's is the same (and in
 * my zone), otherwise per person, e.g. "Ben: 08:00 (his time)".
 */
export function noTimeNote(times: AssigneeAlertTime[], me: Role, myZone: string, nameOf: (r: Role) => string): string {
  if (times.length === 0) return '';
  const first = times[0]!;
  const same = times.every((t) => t.time === first.time && t.zone === first.zone);
  const zoneNote = (t: AssigneeAlertTime) => (t.zone !== safeTimeZone(myZone) ? ` (${t.role === me ? 'your' : `${nameOf(t.role)}'s`} time)` : '');
  if (same && times.length > 1) return `No time set, so the reminders come at ${first.time}${zoneNote(first)} on the day.`;
  if (same) {
    return first.role === me
      ? `No time set, so the reminder comes at ${first.time}${zoneNote(first)} on the day.`
      : `No time set, so ${nameOf(first.role)}'s reminder comes at ${first.time}${zoneNote(first)} on the day.`;
  }
  return `No time set: ${times.map((t) => `${t.role === me ? 'you' : nameOf(t.role)} at ${t.time}${zoneNote(t)}`).join(', ')} on the day.`;
}

export function dueSoonWarning(dueDate: ISODate | null, dueTime: HHmm | null, zone: string, now: Date, defaultAlertTime: HHmm): string | null {
  if (!dueDate) return null;
  const z = safeTimeZone(zone);
  const today = todayISO(z, now);
  if (dueDate < today) return 'This date has passed, so the to-do will show as overdue and no reminder will pop up.';
  const mins = minutesUntil(dueDate, dueTime, z, now, defaultAlertTime);
  if (mins < 0) {
    return dueTime
      ? 'That time has already passed, so no reminder will pop up.'
      : `The ${defaultAlertTime} reminder time has passed for today, so no reminder will pop up. Add a time to get one.`;
  }
  if (mins < 60) return 'Due in less than an hour, so the reminder may arrive late.';
  return null;
}

/**
 * New sortOrder values after moving `siblings[index]` one step up/down. Siblings are renumbered
 * 1..n in the new order; only changed entries are returned. Out-of-range moves return [].
 */
export function reorderPlan(siblings: Pick<Category, 'id' | 'sortOrder'>[], index: number, dir: -1 | 1): { id: string; sortOrder: number }[] {
  const target = index + dir;
  if (index < 0 || index >= siblings.length || target < 0 || target >= siblings.length) return [];
  const order = [...siblings];
  const a = order[index];
  const b = order[target];
  if (!a || !b) return [];
  order[index] = b;
  order[target] = a;
  return order
    .map((c, i) => ({ id: c.id, sortOrder: i + 1, before: c.sortOrder }))
    .filter((c) => c.sortOrder !== c.before)
    .map(({ id, sortOrder }) => ({ id, sortOrder }));
}

/** Count user-perceived characters (grapheme clusters) where Intl.Segmenter exists. */
function graphemeCount(s: string): number {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: 'grapheme' }) => { segment(s: string): Iterable<unknown> } }).Segmenter;
  if (Seg) return Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(s)).length;
  return Array.from(s).length > 8 ? 99 : 1;
}

/** Normalises the optional category emoji: '' → null; a single emoji/character → it; otherwise an error. */
export function parseEmoji(raw: string): { ok: true; value: string | null } | { ok: false; reason: string } {
  const s = raw.trim();
  if (!s) return { ok: true, value: null };
  if (graphemeCount(s) !== 1) return { ok: false, reason: 'Use a single emoji, or leave it empty.' };
  if (/^[\p{L}\p{N}]$/u.test(s)) return { ok: false, reason: 'Use an emoji rather than a letter or number.' };
  return { ok: true, value: s };
}

export interface TaskForm {
  title: string;
  notes: string;
  list: ListId;
  assignees: Role[];
  categoryId: string | null;
  dueDate: ISODate | null;
  dueTime: HHmm | null;
}

const sameRoles = (a: Role[], b: Role[]) => a.length === b.length && a.every((r) => b.includes(r));

/** Only the fields that changed (title trimmed; time cleared with the date). Empty object = no change. */
export function taskPatch(task: Task, form: TaskForm): Partial<Task> {
  const next = normaliseForm(form);
  const patch: Partial<Task> = {};
  if (next.title !== task.title) patch.title = next.title;
  if (next.notes !== task.notes) patch.notes = next.notes;
  if (next.list !== task.list) patch.list = next.list;
  if (!sameRoles(next.assignees, task.assignees)) patch.assignees = next.assignees;
  if (next.categoryId !== task.categoryId) patch.categoryId = next.categoryId;
  if (next.dueDate !== task.dueDate) patch.dueDate = next.dueDate;
  if (next.dueTime !== task.dueTime) patch.dueTime = next.dueTime;
  return patch;
}

export function normaliseForm(form: TaskForm): TaskForm {
  return {
    ...form,
    title: form.title.trim().replace(/\s+/g, ' '),
    notes: form.notes.replace(/\s+$/, ''),
    dueTime: form.dueDate ? form.dueTime : null,
  };
}

/** Owner-aware label for a list: "Asha's list" / "Ours". */
export function listLabel(list: ListId, nameOf: (r: Role) => string): string {
  return list === 'ours' ? 'Ours' : `${nameOf(list)}'s list`;
}
