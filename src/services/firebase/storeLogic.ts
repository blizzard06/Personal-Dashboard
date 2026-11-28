/**
 * Pure DataStore logic shared by the live Firestore store and the demo store. OWNER: data-builder.
 * NO firebase imports here (the demo bundle imports this file): only domain helpers.
 * - builders for new tasks / categories / documents (ids, timestamps, defaults, normalisation),
 * - patch sanitisers (never let a patch change id / createdBy / createdAt / role …),
 * - category move / delete plans as a list of writes with childCount deltas (one batch),
 * - a JS mirror of the Firestore rules' write permissions, used by the demo so it refuses the
 *   same writes the live rules refuse.
 */
import type { NewDocumentInput, NewTaskInput } from '../backend';
import type { Category, DocumentRecord, ISOTimestamp, ListId, Role, Task, UserProfile } from '../../domain/types';
import { ROLES, initialAlerts } from '../../domain/defaults';
import { newId } from '../../domain/ids';
import { canSetParent, nextSortOrder } from '../../domain/categories';
import { canonicalRenewalTitles, isIdentityType } from '../../domain/documents';

/** Error with a Firestore-like `code`, so callers can tell refusals from other failures. */
export class StoreError extends Error {
  readonly code: string;
  constructor(code: 'permission-denied' | 'not-found' | 'invalid-argument' | 'failed-precondition' | 'unauthenticated', message: string) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
  }
}

const live = <T extends { deletedAt: ISOTimestamp | null }>(x: T) => x.deletedAt == null;

/** Assignees that the rules accept for `list`: the owner on a personal list; A/B (deduped, A first) on Ours. */
export function normaliseAssignees(list: ListId, assignees: readonly Role[] | undefined): Role[] {
  if (list === 'A' || list === 'B') return [list];
  const set = new Set((assignees ?? []).filter((r): r is Role => r === 'A' || r === 'B'));
  const out = ROLES.filter((r) => set.has(r));
  return out.length ? out : [...ROLES];
}

/** A complete Task for DataStore.createTask (alerts = initialAlerts, status open, append sortOrder). */
export function buildTask(input: NewTaskInput, me: Role, now: ISOTimestamp, existing: readonly Pick<Task, 'sortOrder'>[], id: string = newId()): Task {
  const title = input.title.trim();
  if (!title) throw new StoreError('invalid-argument', 'A to-do needs a title.');
  const assignees = normaliseAssignees(input.list, input.assignees);
  const dueDate = input.dueDate ?? null;
  return {
    id,
    title,
    notes: input.notes ?? '',
    list: input.list,
    assignees,
    categoryId: input.categoryId ?? null,
    dueDate,
    dueTime: dueDate ? input.dueTime ?? null : null,
    timeZone: input.timeZone,
    status: 'open',
    completedAt: null,
    completedBy: null,
    sourceDocId: input.sourceDocId ?? null,
    createdBy: me,
    createdAt: now,
    updatedAt: now,
    sortOrder: input.sortOrder ?? existing.reduce((m, t) => Math.max(m, t.sortOrder), 0) + 1,
    alerts: initialAlerts(assignees, dueDate),
    repeat: null,
    deletedAt: null,
  };
}

const TASK_IMMUTABLE = ['id', 'createdBy', 'createdAt', 'repeat'] as const;

/**
 * Cleans a task patch: drops immutable fields and undefined values, keeps list/assignees, date/time
 * and status/completion consistent (so the rules accept it), and stamps updatedAt.
 */
export function sanitizeTaskPatch(patch: Partial<Task>, me: Role, now: ISOTimestamp): Partial<Task> {
  const out: Partial<Task> = {};
  for (const [k, v] of Object.entries(patch) as [keyof Task, unknown][]) {
    if (v === undefined || (TASK_IMMUTABLE as readonly string[]).includes(k)) continue;
    (out as Record<string, unknown>)[k] = v;
  }
  if (typeof out.title === 'string') {
    out.title = out.title.trim();
    if (!out.title) throw new StoreError('invalid-argument', 'A to-do needs a title.');
  }
  if (out.list !== undefined) out.assignees = normaliseAssignees(out.list, out.assignees);
  else if (out.assignees !== undefined) {
    const given = out.assignees;
    out.assignees = ROLES.filter((r) => given.includes(r));
  }
  if (out.dueDate === null) out.dueTime = null;
  if (out.status === 'open') {
    out.completedAt = null;
    out.completedBy = null;
  } else if (out.status === 'done') {
    out.completedAt = out.completedAt ?? now;
    out.completedBy = out.completedBy ?? me;
  }
  out.updatedAt = now;
  return out;
}

/** Applies a sanitised patch to a task (demo store; Firestore merges server side). */
export function applyTaskPatch(task: Task, patch: Partial<Task>): Task {
  const next = { ...task, ...patch };
  // A personal list always has exactly its owner as assignee, even if only `list` was patched.
  if (patch.list !== undefined || patch.assignees !== undefined) {
    next.assignees = normaliseAssignees(next.list, patch.assignees ?? task.assignees);
  }
  if (next.dueDate == null) next.dueTime = null;
  return next;
}

// ---------- categories ----------

/** One write of a category batch. `childCountDelta` is applied with increment() in Firestore. */
export interface CategoryWrite {
  id: string;
  /** Full doc for a create; partial patch for an update. */
  set?: Category;
  patch?: Partial<Category>;
  childCountDelta?: number;
}

/** Writes for createCategory (the new doc + the parent's childCount +1). Checks depth 2. */
export function planCategoryCreate(
  categories: readonly Category[],
  input: { name: string; emoji: string | null; parentId: string | null },
  me: Role,
  now: ISOTimestamp,
  id: string = newId(),
): { id: string; writes: CategoryWrite[] } {
  const name = input.name.trim();
  if (!name) throw new StoreError('invalid-argument', 'A category needs a name.');
  if (name.length > 60) throw new StoreError('invalid-argument', 'Category names can be up to 60 characters.');
  const cats = categories.filter(live);
  const parentId = input.parentId ?? null;
  if (parentId != null) {
    const check = canSetParent(cats, null, parentId);
    if (!check.ok) throw new StoreError('failed-precondition', check.reason);
  }
  const category: Category = {
    id, name, emoji: input.emoji?.trim() ? input.emoji.trim() : null, parentId, childCount: 0,
    sortOrder: nextSortOrder(cats.filter((c) => c.parentId === parentId)),
    archivedAt: null, createdBy: me, updatedAt: now, deletedAt: null,
  };
  const writes: CategoryWrite[] = [{ id, set: category }];
  if (parentId != null) writes.push({ id: parentId, patch: { updatedAt: now }, childCountDelta: 1 });
  return { id, writes };
}

/** Writes for moveCategory: the category's new parent + both parents' childCount. Checks depth 2. */
export function planCategoryMove(categories: readonly Category[], id: string, newParentId: string | null, now: ISOTimestamp): CategoryWrite[] {
  const cats = categories.filter(live);
  const cat = cats.find((c) => c.id === id);
  if (!cat) throw new StoreError('not-found', 'That category no longer exists.');
  if (cat.parentId === newParentId) return [];
  if (newParentId != null) {
    const check = canSetParent(cats, id, newParentId);
    if (!check.ok) throw new StoreError('failed-precondition', check.reason);
  }
  const writes: CategoryWrite[] = [{
    id,
    patch: { parentId: newParentId, sortOrder: nextSortOrder(cats.filter((c) => c.parentId === newParentId && c.id !== id)), updatedAt: now },
  }];
  if (cat.parentId != null) writes.push({ id: cat.parentId, patch: { updatedAt: now }, childCountDelta: -1 });
  if (newParentId != null) writes.push({ id: newParentId, patch: { updatedAt: now }, childCountDelta: 1 });
  return writes;
}

export interface CategoryDeleteWrites {
  categories: CategoryWrite[];
  tasks: { id: string; patch: Partial<Task> }[];
}

/**
 * Writes for deleteCategory (soft delete, one batch): the category gets deletedAt; its parent's
 * childCount −1; children promoted to the top level (promoteChildren) or soft-deleted too; tasks of
 * the category (and of deleted children) move to `moveTasksTo` (null = Uncategorised).
 */
export function planCategoryDelete(
  categories: readonly Category[],
  tasks: readonly Task[],
  id: string,
  opts: { moveTasksTo: string | null; promoteChildren: boolean },
  now: ISOTimestamp,
): CategoryDeleteWrites {
  const cats = categories.filter(live);
  const cat = cats.find((c) => c.id === id);
  if (!cat) throw new StoreError('not-found', 'That category no longer exists.');
  const children = cats.filter((c) => c.parentId === id && c.id !== id);
  const childIds = new Set(children.map((c) => c.id));
  const target = opts.moveTasksTo != null && opts.moveTasksTo !== id && !childIds.has(opts.moveTasksTo) && cats.some((c) => c.id === opts.moveTasksTo)
    ? opts.moveTasksTo
    : null;
  const writes: CategoryWrite[] = [{ id, patch: { deletedAt: now, childCount: 0, updatedAt: now } }];
  if (cat.parentId != null) writes.push({ id: cat.parentId, patch: { updatedAt: now }, childCountDelta: -1 });
  let top = nextSortOrder(cats.filter((c) => c.parentId == null));
  for (const child of children) {
    writes.push(opts.promoteChildren
      ? { id: child.id, patch: { parentId: null, sortOrder: top++, updatedAt: now } }
      : { id: child.id, patch: { deletedAt: now, updatedAt: now } });
  }
  const moving = (t: Task) => t.deletedAt == null && t.categoryId != null
    && (t.categoryId === id || (!opts.promoteChildren && childIds.has(t.categoryId)));
  return {
    categories: writes,
    tasks: tasks.filter(moving).map((t) => ({ id: t.id, patch: { categoryId: target, updatedAt: now } })),
  };
}

/** Applies category writes to an in-memory list (demo store). */
export function applyCategoryWrites(categories: readonly Category[], writes: readonly CategoryWrite[]): Category[] {
  const byId = new Map(categories.map((c) => [c.id, c] as const));
  for (const w of writes) {
    if (w.set) {
      byId.set(w.id, w.set);
      continue;
    }
    const cur = byId.get(w.id);
    if (!cur) throw new StoreError('not-found', 'That category no longer exists.');
    const next = { ...cur, ...w.patch };
    if (w.childCountDelta) next.childCount = Math.max(0, cur.childCount + w.childCountDelta);
    byId.set(w.id, next);
  }
  return [...byId.values()];
}

/** Cleans a category patch to the fields updateCategory may change. */
export function sanitizeCategoryPatch(patch: Partial<Pick<Category, 'name' | 'emoji' | 'sortOrder' | 'archivedAt'>>, now: ISOTimestamp): Partial<Category> {
  const out: Partial<Category> = { updatedAt: now };
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new StoreError('invalid-argument', 'A category needs a name.');
    out.name = name;
  }
  if (patch.emoji !== undefined) out.emoji = patch.emoji?.trim() ? patch.emoji.trim() : null;
  if (patch.sortOrder !== undefined) out.sortOrder = patch.sortOrder;
  if (patch.archivedAt !== undefined) out.archivedAt = patch.archivedAt;
  return out;
}

// ---------- documents ----------

/** A complete DocumentRecord for createDocument (isIdentity derived from the type). */
export function buildDocument(input: NewDocumentInput, me: Role, now: ISOTimestamp, id: string = newId()): DocumentRecord {
  const title = input.title.trim();
  if (!title) throw new StoreError('invalid-argument', 'A document needs a name.');
  return {
    ...input,
    id,
    title,
    isIdentity: isIdentityType(input.docType),
    lostOrStolenNote: input.lostOrStolenNote ?? '',
    createdBy: me,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

const DOC_IMMUTABLE = ['id', 'createdBy', 'createdAt'] as const;

/** Cleans a document patch (immutable fields dropped, isIdentity kept in line with docType). */
export function sanitizeDocumentPatch(patch: Partial<DocumentRecord>, now: ISOTimestamp): Partial<DocumentRecord> {
  const out: Partial<DocumentRecord> = {};
  for (const [k, v] of Object.entries(patch) as [keyof DocumentRecord, unknown][]) {
    if (v === undefined || (DOC_IMMUTABLE as readonly string[]).includes(k)) continue;
    (out as Record<string, unknown>)[k] = v;
  }
  if (out.docType !== undefined) out.isIdentity = isIdentityType(out.docType);
  else delete out.isIdentity;
  if (typeof out.title === 'string') {
    out.title = out.title.trim();
    if (!out.title) throw new StoreError('invalid-argument', 'A document needs a name.');
  }
  out.updatedAt = now;
  return out;
}

// ---------- profiles ----------

const PROFILE_IMMUTABLE = ['uid', 'role', 'email', 'sessionsValidAfter'] as const;

/** Cleans a profile patch: uid/role/email never change; sessionsValidAfter only via signOutOtherDevices. */
export function sanitizeProfilePatch(patch: Partial<UserProfile>, now: ISOTimestamp): Partial<UserProfile> {
  const out: Partial<UserProfile> = {};
  for (const [k, v] of Object.entries(patch) as [keyof UserProfile, unknown][]) {
    if (v === undefined || (PROFILE_IMMUTABLE as readonly string[]).includes(k)) continue;
    (out as Record<string, unknown>)[k] = v;
  }
  out.updatedAt = now;
  return out;
}

// ---------- rules mirror (demo) ----------

const DOC_POINTER_KEYS = new Set<keyof DocumentRecord>(['link', 'driveFileId', 'driveOwner', 'docType', 'isIdentity', 'location']);
const PARTNER_TASK_KEYS = new Set<keyof Task>(['status', 'completedAt', 'completedBy', 'alerts', 'updatedAt', 'categoryId']);

function changedKeys<T extends object>(before: T, after: T): (keyof T)[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)] as (keyof T)[]);
  return [...keys].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}

const ownerOk = (t: Pick<Task, 'list'>, me: Role) => t.list === 'ours' || t.list === me;
const RENEWAL_KEYS = new Set<keyof Task>(['title', 'notes', 'list', 'assignees', 'dueDate', 'dueTime', 'timeZone', 'categoryId', 'status',
  'completedAt', 'completedBy', 'alerts', 'updatedAt']);
const holderListOk = (t: Task, d: DocumentRecord) => d.holder === (t.list === 'ours' ? 'both' : t.list);
type Profiles = Partial<Record<Role, UserProfile>>;
/** The canonical renewal (same as the rules' renewalShapeOk): no notes, canonical title, live document holding it. */
function renewalShapeOk(t: Task, d: DocumentRecord | undefined, profiles: Profiles): boolean {
  return d != null && t.notes === '' && d.deletedAt == null && d.renewalTaskId === t.id && holderListOk(t, d)
    && canonicalRenewalTitles(d, profiles).includes(t.title);
}
/** Create on the partner's list: the document exists and is linked to this task in the same write. */
function renewalCreateOk(t: Task, documentsAfter: readonly DocumentRecord[], profiles: Profiles): boolean {
  if (t.sourceDocId == null || t.status !== 'open') return false;
  return renewalShapeOk(t, documentsAfter.find((x) => x.id === t.sourceDocId), profiles);
}
function renewalUpdateOk(before: Task, after: Task, documents: readonly DocumentRecord[], profiles: Profiles): boolean {
  if (before.sourceDocId == null || before.deletedAt != null) return false;
  const d = documents.find((x) => x.id === before.sourceDocId);
  const changed = changedKeys(before, after);
  if (after.deletedAt != null) {
    // Soft-delete only once the document no longer wants a renewal.
    return changed.every((k) => k === 'deletedAt' || k === 'updatedAt') && d != null && (d.expiryDate == null || d.deletedAt != null);
  }
  if (!changed.every((k) => RENEWAL_KEYS.has(k))) return false;
  if (changed.includes('categoryId') && before.categoryId != null) return false;
  return renewalShapeOk(after, d, profiles);
}
/** completedBy is always the person recording the completion. */
function completionOk(before: Task | null, after: Task, me: Role): boolean {
  if (after.status === 'open') return true;
  if (before && before.status === 'done' && before.completedBy === after.completedBy && before.completedAt === after.completedAt) return true;
  return after.completedBy === me;
}

/**
 * Mirrors the Firestore rules for a task write by `me`. Returns null when allowed, else the reason.
 * `categoriesAfter` = categories after the same batch (for the "category is being deleted" case).
 */
export function taskWriteRefusal(
  before: Task | null,
  after: Task,
  me: Role,
  ctx: { documents: readonly DocumentRecord[]; categoriesAfter: readonly Category[]; profiles?: Profiles },
): string | null {
  const profiles = ctx.profiles ?? {};
  if (!completionOk(before, after, me)) return 'A to-do can only be marked done by the person ticking it.';
  if (!before) {
    if (after.createdBy !== me) return 'A to-do must be created by the person adding it.';
    if (after.sourceDocId != null && ctx.documents.find((d) => d.id === after.sourceDocId)?.renewalTaskId !== after.id) {
      return "A renewal to-do must be linked from its document.";
    }
    return ownerOk(after, me) || renewalCreateOk(after, ctx.documents, profiles)
      ? null
      : "You can add to-dos to your own list or Ours, not to your partner's list.";
  }
  if (after.id !== before.id || after.createdBy !== before.createdBy || after.createdAt !== before.createdAt) {
    return "A to-do's id, creator and creation time can't change.";
  }
  if (after.sourceDocId !== before.sourceDocId) return "A to-do can't be linked to a different document.";
  if (ownerOk(before, me) && ownerOk(after, me)) return null;
  if (!ownerOk(before, me) && after.list === before.list) {
    const changed = changedKeys(before, after);
    const onlyAllowed = changed.every((k) => PARTNER_TASK_KEYS.has(k));
    const categoryOk = !changed.includes('categoryId')
      || (before.categoryId != null && ctx.categoriesAfter.some((c) => c.id === before.categoryId && c.deletedAt != null));
    if (onlyAllowed && categoryOk) return null;
  }
  // Renewal task kept in line with its document (the document may already have its new holder).
  if (renewalUpdateOk(before, after, ctx.documents, profiles)) return null;
  return "Your partner's personal list is read-only — you can only tick their to-dos done.";
}

/** Mirrors the rules for a document update: only the creator may soft-delete or restore; holder only by creator or holder. */
export function documentWriteRefusal(before: DocumentRecord, after: DocumentRecord, me: Role): string | null {
  if (after.createdBy !== before.createdBy || after.createdAt !== before.createdAt || after.id !== before.id) {
    return "A document's id, creator and creation time can't change.";
  }
  if (after.deletedAt !== before.deletedAt && before.createdBy !== me) {
    return 'Only the person who added this document can remove it.';
  }
  if (after.holder !== before.holder && before.createdBy !== me && before.holder !== me) {
    return 'Only the person who added this document, or whose it is, can change whose it is.';
  }
  const pointer = changedKeys(before, after).some((k) => DOC_POINTER_KEYS.has(k));
  if (pointer && before.createdBy !== me && before.holder !== me && before.driveOwner !== me) {
    return 'Only the person who added this document, or whose it is, can change its file, link or type.';
  }
  return null;
}
