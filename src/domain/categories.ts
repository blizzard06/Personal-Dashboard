/**
 * Category tree rules (max depth 2). OWNER: domain-builder. Pure, no I/O.
 * Rules (brief): a category may get a parent only if its childCount === 0 and the parent is
 * top-level (parentId null). Deleting: tasks move to the parent (or Uncategorised), children are
 * promoted to top level after a prompt; always a soft delete (deletedAt).
 */
import type { Category, ISOTimestamp, Role, Task } from './types';
import { DOCUMENTS_CATEGORY } from './defaults';

const notImplemented = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export interface CategoryNode {
  category: Category;
  /** Direct children (depth 2), sorted by sortOrder then name. Always empty for children. */
  children: Category[];
}

/**
 * Two-level tree of live categories (deletedAt == null). Archived ones are excluded unless
 * `includeArchived`. Top level and children sorted by sortOrder, then name (case-insensitive).
 * Orphans (parent missing/deleted) are shown at top level.
 */
export function buildTree(categories: Category[], opts?: { includeArchived?: boolean }): CategoryNode[] {
  return notImplemented('buildTree');
}

export type ParentCheck = { ok: true } | { ok: false; reason: string };

/**
 * Whether category `id` (null = a new category) may be placed under `parentId` (null = top level,
 * always ok). Rejects: parent missing/deleted/archived, parent is itself a child, id === parentId,
 * and moving a category that has children under any parent. `reason` is user-facing copy, e.g.
 * "Sub-categories can't have their own sub-categories."
 */
export function canSetParent(categories: Category[], id: string | null, parentId: string | null): ParentCheck {
  return notImplemented('canSetParent');
}

/** [parent, child] or [top] for a category id; [] for null/unknown. */
export function breadcrumbParts(categories: Category[], id: string | null): Category[] {
  return notImplemented('breadcrumbParts');
}

/**
 * Display breadcrumb: "Money › Insurance", "Home", or "Uncategorised" for null/unknown/deleted.
 * Emoji are NOT included (the UI adds them).
 */
export function breadcrumb(categories: Category[], id: string | null): string {
  return notImplemented('breadcrumb');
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
 */
export function planDelete(categories: Category[], tasks: Task[], id: string, opts?: { promoteChildren?: boolean }): CategoryDeletePlan {
  return notImplemented('planDelete');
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
