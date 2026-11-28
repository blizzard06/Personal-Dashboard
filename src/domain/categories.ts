/**
 * Category tree rules (max depth 2). OWNER: domain-builder. Pure, no I/O.
 * Rules (brief): a category may get a parent only if its childCount === 0 and the parent is
 * top-level (parentId null). Deleting: tasks move to the parent (or Uncategorised), children are
 * promoted to top level after a prompt; always a soft delete (deletedAt).
 */
import type { Category, ISOTimestamp, Role, Task } from './types';
import { DOCUMENTS_CATEGORY } from './defaults';

const isLive = (c: Category) => c.deletedAt == null;

/** Sort by sortOrder, then name (case-insensitive), then id (deterministic). */
function compareCategories(a: Category, b: Category): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  if (byName !== 0) return byName;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface CategoryNode {
  category: Category;
  /** Direct children (depth 2), sorted by sortOrder then name. Always empty for children. */
  children: Category[];
}

/**
 * Two-level tree of live categories (deletedAt == null). Archived ones are excluded unless
 * `includeArchived`. Top level and children sorted by sortOrder, then name (case-insensitive).
 * Orphans (parent missing/deleted) are shown at top level. Children of an archived parent are
 * hidden with it when archived categories are excluded. A child whose parent is itself a child
 * (should never happen: rules cap depth at 2) is also shown at top level so nothing disappears.
 */
export function buildTree(categories: Category[], opts?: { includeArchived?: boolean }): CategoryNode[] {
  const includeArchived = opts?.includeArchived ?? false;
  const live = categories.filter(isLive);
  const liveById = new Map(live.map((c) => [c.id, c] as const));
  const visible = live.filter((c) => includeArchived || c.archivedAt == null);

  const tops: Category[] = [];
  const childrenOf = new Map<string, Category[]>();
  for (const c of visible) {
    const parent = c.parentId != null ? liveById.get(c.parentId) : undefined;
    if (c.parentId == null || !parent || parent.parentId != null || parent.id === c.id) {
      tops.push(c);
      continue;
    }
    // Parent exists; if it is archived and hidden, the child is hidden with it.
    if (!includeArchived && parent.archivedAt != null) continue;
    const list = childrenOf.get(parent.id) ?? [];
    list.push(c);
    childrenOf.set(parent.id, list);
  }
  tops.sort(compareCategories);
  return tops.map((category) => ({
    category,
    children: (childrenOf.get(category.id) ?? []).sort(compareCategories),
  }));
}

export type ParentCheck = { ok: true } | { ok: false; reason: string };

/** Live children of `id` (archived included). */
function liveChildren(categories: Category[], id: string): Category[] {
  return categories.filter((c) => isLive(c) && c.parentId === id);
}

/**
 * Whether category `id` (null = a new category) may be placed under `parentId` (null = top level,
 * always ok). Rejects: parent missing/deleted/archived, parent is itself a child, id === parentId,
 * and moving a category that has children under any parent. `reason` is user-facing copy, e.g.
 * "Sub-categories can't have their own sub-categories."
 */
export function canSetParent(categories: Category[], id: string | null, parentId: string | null): ParentCheck {
  if (parentId == null) return { ok: true };
  if (id != null && id === parentId) return { ok: false, reason: "A category can't be inside itself." };
  const parent = categories.find((c) => c.id === parentId && isLive(c));
  if (!parent) return { ok: false, reason: 'That category no longer exists. Pick another one.' };
  if (parent.archivedAt != null) return { ok: false, reason: `“${parent.name}” is archived. Unarchive it first, or pick another category.` };
  if (parent.parentId != null) return { ok: false, reason: "Sub-categories can't have their own sub-categories." };
  if (id != null) {
    const self = categories.find((c) => c.id === id && isLive(c));
    if (!self) return { ok: false, reason: 'That category no longer exists.' };
    if (self.childCount > 0 || liveChildren(categories, id).length > 0) {
      return {
        ok: false,
        reason: `“${self.name}” has sub-categories, so it can't become a sub-category. Move or delete its sub-categories first.`,
      };
    }
  }
  return { ok: true };
}

/** [parent, child] or [top] for a category id; [] for null/unknown/deleted. */
export function breadcrumbParts(categories: Category[], id: string | null): Category[] {
  if (id == null) return [];
  const cat = categories.find((c) => c.id === id && isLive(c));
  if (!cat) return [];
  if (cat.parentId == null) return [cat];
  const parent = categories.find((c) => c.id === cat.parentId && isLive(c));
  return parent && parent.id !== cat.id ? [parent, cat] : [cat];
}

/** Text shown for tasks without a (live) category. */
export const UNCATEGORISED = 'Uncategorised';

/**
 * Display breadcrumb: "Money › Insurance", "Home", or "Uncategorised" for null/unknown/deleted.
 * Emoji are NOT included (the UI adds them).
 */
export function breadcrumb(categories: Category[], id: string | null): string {
  const parts = breadcrumbParts(categories, id);
  return parts.length ? parts.map((c) => c.name).join(' › ') : UNCATEGORISED;
}

export interface CategoryDeletePlan {
  categoryId: string;
  /** Where its own tasks go: the parent id, or null (= Uncategorised) for a top-level category. */
  moveTasksTo: string | null;
  /** Live children ids; non-empty means the UI must ask before promoting them. */
  children: string[];
  /** True when the UI must prompt "Move N sub-categories to the top level?". */
  needsPromotePrompt: boolean;
  /** Every task re-homed by the delete (incl. tasks of children when not promoting). */
  taskMoves: { taskId: string; toCategoryId: string | null }[];
  /** Pass straight to DataStore.deleteCategory(id, opts). */
  storeOpts: { moveTasksTo: string | null; promoteChildren: boolean };
}

/**
 * Plan for deleting `id`. With promoteChildren=true (default) children become top-level and keep
 * their tasks; with false, children are deleted too and their tasks move with the parent's.
 * Tasks already soft-deleted are ignored. An unknown/deleted id yields an empty plan.
 */
export function planDelete(categories: Category[], tasks: Task[], id: string, opts?: { promoteChildren?: boolean }): CategoryDeletePlan {
  const promoteChildren = opts?.promoteChildren ?? true;
  const cat = categories.find((c) => c.id === id && isLive(c));
  if (!cat) {
    return {
      categoryId: id, moveTasksTo: null, children: [], needsPromotePrompt: false, taskMoves: [],
      storeOpts: { moveTasksTo: null, promoteChildren },
    };
  }
  const parent = cat.parentId != null ? categories.find((c) => c.id === cat.parentId && isLive(c)) : undefined;
  const moveTasksTo = parent && parent.id !== cat.id ? parent.id : null;
  const children = liveChildren(categories, id).sort(compareCategories).map((c) => c.id);
  const childSet = new Set(children);
  const taskMoves: CategoryDeletePlan['taskMoves'] = [];
  for (const t of tasks) {
    if (t.deletedAt != null || t.categoryId == null) continue;
    if (t.categoryId === id || (!promoteChildren && childSet.has(t.categoryId))) {
      taskMoves.push({ taskId: t.id, toCategoryId: moveTasksTo });
    }
  }
  return {
    categoryId: id,
    moveTasksTo,
    children,
    needsPromotePrompt: children.length > 0,
    taskMoves,
    storeOpts: { moveTasksTo, promoteChildren },
  };
}

/** Next sortOrder to append after `siblings` (max + 1, or 1 when empty). */
export function nextSortOrder(siblings: Pick<Category, 'sortOrder'>[]): number {
  return siblings.reduce((m, c) => Math.max(m, c.sortOrder), 0) + 1;
}

/** Starter set (seeded when no categories exist). */
export const STARTER_CATEGORIES: { name: string; emoji: string | null; children: { name: string; emoji: string | null }[] }[] = [
  { name: 'Home', emoji: '🏠', children: [{ name: 'Repairs', emoji: null }, { name: 'Cleaning', emoji: null }, { name: 'Garden', emoji: null }] },
  { name: 'Money', emoji: '💰', children: [{ name: 'Bills', emoji: null }, { name: 'Insurance', emoji: null }, { name: 'Savings', emoji: null }] },
  { name: 'Admin', emoji: '📁', children: [{ name: 'Documents', emoji: null }, { name: 'Appointments', emoji: null }] },
  { name: 'Health', emoji: '🩺', children: [{ name: 'Appointments', emoji: null }, { name: 'Medication', emoji: null }] },
];

/** Deterministic id for a starter category, so two devices seeding at once write the same docs. */
export function starterCategoryId(parentName: string, childName?: string): string {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return childName ? `starter-${slug(parentName)}-${slug(childName)}` : `starter-${slug(parentName)}`;
}

/** Full Category docs for the starter set (deterministic ids; childCount filled in). */
export function starterCategorySeed(now: ISOTimestamp, by: Role): Category[] {
  const out: Category[] = [];
  STARTER_CATEGORIES.forEach((top, i) => {
    const parentId = starterCategoryId(top.name);
    out.push({
      id: parentId, name: top.name, emoji: top.emoji, parentId: null, childCount: top.children.length,
      sortOrder: i + 1, archivedAt: null, createdBy: by, updatedAt: now, deletedAt: null,
    });
    top.children.forEach((child, j) => {
      out.push({
        id: starterCategoryId(top.name, child.name), name: child.name, emoji: child.emoji, parentId, childCount: 0,
        sortOrder: j + 1, archivedAt: null, createdBy: by, updatedAt: now, deletedAt: null,
      });
    });
  });
  return out;
}

/** Id of the live "Admin › Documents" category (renewal tasks go there), or null. */
export function findDocumentsCategoryId(categories: Category[]): string | null {
  const live = categories.filter((c) => c.deletedAt == null);
  const parent = live.find((c) => c.parentId == null && c.name.toLowerCase() === DOCUMENTS_CATEGORY.parent.toLowerCase());
  if (!parent) return null;
  const child = live.find((c) => c.parentId === parent.id && c.name.toLowerCase() === DOCUMENTS_CATEGORY.child.toLowerCase());
  return child?.id ?? parent.id;
}
