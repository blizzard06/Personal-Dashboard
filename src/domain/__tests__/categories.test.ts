import { describe, expect, it } from 'vitest';
import {
  breadcrumb, breadcrumbParts, buildTree, canSetParent, findDocumentsCategoryId, nextSortOrder, planDelete,
  starterCategoryId, starterCategorySeed, STARTER_CATEGORIES, UNCATEGORISED,
} from '../categories';
import { cat, NOW_ISO, task } from './domainFixtures';

const money = cat({ id: 'money', name: 'Money', childCount: 2, sortOrder: 2 });
const insurance = cat({ id: 'ins', name: 'Insurance', parentId: 'money', sortOrder: 2 });
const bills = cat({ id: 'bills', name: 'Bills', parentId: 'money', sortOrder: 1 });
const home = cat({ id: 'home', name: 'Home', childCount: 1, sortOrder: 1 });
const repairs = cat({ id: 'repairs', name: 'Repairs', parentId: 'home' });
const solo = cat({ id: 'solo', name: 'Solo', sortOrder: 3 });
const all = [money, insurance, bills, home, repairs, solo];

describe('buildTree', () => {
  it('builds two levels sorted by sortOrder then name', () => {
    const tree = buildTree(all);
    expect(tree.map((n) => n.category.id)).toEqual(['home', 'money', 'solo']);
    expect(tree[1]?.children.map((c) => c.id)).toEqual(['bills', 'ins']);
    expect(tree[0]?.children.map((c) => c.id)).toEqual(['repairs']);
  });

  it('breaks sortOrder ties by name, case-insensitively', () => {
    const tree = buildTree([cat({ id: '1', name: 'banana' }), cat({ id: '2', name: 'Apple' }), cat({ id: '3', name: 'cherry' })]);
    expect(tree.map((n) => n.category.name)).toEqual(['Apple', 'banana', 'cherry']);
  });

  it('excludes deleted categories and shows orphans at top level', () => {
    const deletedParent = { ...money, deletedAt: NOW_ISO };
    const tree = buildTree([deletedParent, insurance, bills, home]);
    expect(tree.map((n) => n.category.id)).toEqual(['bills', 'home', 'ins']); // all sortOrder 1 → by name
    expect(buildTree([insurance]).map((n) => n.category.id)).toEqual(['ins']);
  });

  it('hides archived categories (and their children) unless includeArchived', () => {
    const archivedHome = { ...home, archivedAt: NOW_ISO };
    const archivedBills = { ...bills, archivedAt: NOW_ISO };
    const cats = [money, insurance, archivedBills, archivedHome, repairs];
    expect(buildTree(cats).map((n) => n.category.id)).toEqual(['money']);
    expect(buildTree(cats)[0]?.children.map((c) => c.id)).toEqual(['ins']);
    const withArchived = buildTree(cats, { includeArchived: true });
    expect(withArchived.map((n) => n.category.id)).toEqual(['home', 'money']);
    expect(withArchived[0]?.children.map((c) => c.id)).toEqual(['repairs']);
    expect(withArchived[1]?.children.map((c) => c.id)).toEqual(['bills', 'ins']);
  });

  it('never nests a third level (grandchild shown at top level)', () => {
    const grandchild = cat({ id: 'g', name: 'Grandchild', parentId: 'ins' });
    const tree = buildTree([money, insurance, grandchild]);
    expect(tree.map((n) => n.category.id).sort()).toEqual(['g', 'money']);
    for (const n of tree) for (const c of n.children) expect(c.parentId).toBe(n.category.id);
  });

  it('returns an empty tree for no categories', () => {
    expect(buildTree([])).toEqual([]);
  });
});

describe('canSetParent (depth 2 rule)', () => {
  it('always allows top level', () => {
    expect(canSetParent(all, 'ins', null)).toEqual({ ok: true });
    expect(canSetParent(all, null, null)).toEqual({ ok: true });
    expect(canSetParent(all, 'money', null)).toEqual({ ok: true });
  });

  it('allows a new category under a top-level parent', () => {
    expect(canSetParent(all, null, 'money')).toEqual({ ok: true });
  });

  it('allows a childless top-level category to become a child', () => {
    expect(canSetParent(all, 'solo', 'money')).toEqual({ ok: true });
  });

  it('allows moving a child to another top-level parent', () => {
    expect(canSetParent(all, 'ins', 'home')).toEqual({ ok: true });
  });

  it('rejects a parent that is itself a child', () => {
    const r = canSetParent(all, null, 'ins');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("Sub-categories can't have their own sub-categories.");
    expect(canSetParent(all, 'solo', 'bills').ok).toBe(false);
  });

  it('rejects re-parenting a parent that has children', () => {
    const r = canSetParent(all, 'money', 'home');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/Money.*has sub-categories/);
    // Also rejected under a childless top-level parent.
    expect(canSetParent(all, 'home', 'solo').ok).toBe(false);
  });

  it('uses live children even when childCount is stale at 0', () => {
    const staleMoney = { ...money, childCount: 0 };
    expect(canSetParent([staleMoney, insurance, bills, solo], 'money', 'solo').ok).toBe(false);
  });

  it('uses childCount even when children are not loaded', () => {
    expect(canSetParent([money, solo], 'money', 'solo').ok).toBe(false);
  });

  it('allows it once the only children are deleted (and childCount is back to 0)', () => {
    const cats = [{ ...home, childCount: 0 }, { ...repairs, deletedAt: NOW_ISO }, solo];
    expect(canSetParent(cats, 'home', 'solo')).toEqual({ ok: true });
  });

  it('rejects self-parenting, missing, deleted and archived parents', () => {
    expect(canSetParent(all, 'solo', 'solo').ok).toBe(false);
    expect(canSetParent(all, 'solo', 'nope').ok).toBe(false);
    expect(canSetParent([...all, cat({ id: 'gone', deletedAt: NOW_ISO })], 'solo', 'gone').ok).toBe(false);
    const r = canSetParent([...all, cat({ id: 'arch', name: 'Old', archivedAt: NOW_ISO })], 'solo', 'arch');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/archived/);
  });

  it('rejects an unknown category id', () => {
    expect(canSetParent(all, 'ghost', 'money').ok).toBe(false);
  });
});

describe('breadcrumbs', () => {
  it('shows parent › child for sub-categories', () => {
    expect(breadcrumb(all, 'ins')).toBe('Money › Insurance');
    expect(breadcrumbParts(all, 'ins').map((c) => c.id)).toEqual(['money', 'ins']);
  });

  it('shows the name alone for a top-level category', () => {
    expect(breadcrumb(all, 'home')).toBe('Home');
    expect(breadcrumbParts(all, 'home').map((c) => c.id)).toEqual(['home']);
  });

  it('says Uncategorised for null, unknown or deleted ids', () => {
    expect(breadcrumb(all, null)).toBe(UNCATEGORISED);
    expect(breadcrumb(all, 'nope')).toBe('Uncategorised');
    expect(breadcrumb([...all, cat({ id: 'x', deletedAt: NOW_ISO })], 'x')).toBe('Uncategorised');
    expect(breadcrumbParts(all, null)).toEqual([]);
  });

  it('drops a deleted parent but keeps the child', () => {
    expect(breadcrumb([{ ...money, deletedAt: NOW_ISO }, insurance], 'ins')).toBe('Insurance');
  });

  it('keeps archived categories readable (tasks may still use them)', () => {
    expect(breadcrumb([{ ...money, archivedAt: NOW_ISO }, insurance], 'ins')).toBe('Money › Insurance');
  });

  it('disambiguates duplicate leaf names', () => {
    const admin = cat({ id: 'admin', name: 'Admin', childCount: 1 });
    const health = cat({ id: 'health', name: 'Health', childCount: 1 });
    const a1 = cat({ id: 'a1', name: 'Appointments', parentId: 'admin' });
    const a2 = cat({ id: 'a2', name: 'Appointments', parentId: 'health' });
    const cats = [admin, health, a1, a2];
    expect(breadcrumb(cats, 'a1')).toBe('Admin › Appointments');
    expect(breadcrumb(cats, 'a2')).toBe('Health › Appointments');
  });

  it('does not include emoji', () => {
    expect(breadcrumb([cat({ id: 'h', name: 'Home', emoji: '🏠' })], 'h')).toBe('Home');
  });
});

describe('planDelete', () => {
  const tasks = [
    task({ id: 'tm', categoryId: 'money' }),
    task({ id: 'ti', categoryId: 'ins' }),
    task({ id: 'tb', categoryId: 'bills' }),
    task({ id: 'th', categoryId: 'home' }),
    task({ id: 'tn', categoryId: null }),
    task({ id: 'tdel', categoryId: 'money', deletedAt: NOW_ISO }),
  ];

  it('moves a sub-category’s tasks to its parent', () => {
    const plan = planDelete(all, tasks, 'ins');
    expect(plan.moveTasksTo).toBe('money');
    expect(plan.children).toEqual([]);
    expect(plan.needsPromotePrompt).toBe(false);
    expect(plan.taskMoves).toEqual([{ taskId: 'ti', toCategoryId: 'money' }]);
    expect(plan.storeOpts).toEqual({ moveTasksTo: 'money', promoteChildren: true });
  });

  it('moves a top-level category’s tasks to Uncategorised and promotes children by default', () => {
    const plan = planDelete(all, tasks, 'money');
    expect(plan.moveTasksTo).toBeNull();
    expect(plan.children).toEqual(['bills', 'ins']);
    expect(plan.needsPromotePrompt).toBe(true);
    // Promoted children keep their own tasks; soft-deleted tasks are ignored.
    expect(plan.taskMoves).toEqual([{ taskId: 'tm', toCategoryId: null }]);
    expect(plan.storeOpts).toEqual({ moveTasksTo: null, promoteChildren: true });
  });

  it('without promotion, children go too and their tasks move with the parent’s', () => {
    const plan = planDelete(all, tasks, 'money', { promoteChildren: false });
    expect(plan.taskMoves).toEqual([
      { taskId: 'tm', toCategoryId: null },
      { taskId: 'ti', toCategoryId: null },
      { taskId: 'tb', toCategoryId: null },
    ]);
    expect(plan.storeOpts).toEqual({ moveTasksTo: null, promoteChildren: false });
  });

  it('ignores deleted children', () => {
    const plan = planDelete([home, { ...repairs, deletedAt: NOW_ISO }], tasks, 'home');
    expect(plan.children).toEqual([]);
    expect(plan.needsPromotePrompt).toBe(false);
  });

  it('includes archived children in the prompt', () => {
    const plan = planDelete([home, { ...repairs, archivedAt: NOW_ISO }], [], 'home');
    expect(plan.children).toEqual(['repairs']);
  });

  it('a child whose parent is gone sends tasks to Uncategorised', () => {
    const plan = planDelete([insurance], tasks, 'ins');
    expect(plan.moveTasksTo).toBeNull();
    expect(plan.taskMoves).toEqual([{ taskId: 'ti', toCategoryId: null }]);
  });

  it('returns an empty plan for an unknown id', () => {
    const plan = planDelete(all, tasks, 'ghost');
    expect(plan.taskMoves).toEqual([]);
    expect(plan.children).toEqual([]);
  });
});

describe('starter set and helpers', () => {
  it('seeds the brief’s starter categories with deterministic ids and childCount', () => {
    const seed = starterCategorySeed(NOW_ISO, 'B');
    const tops = seed.filter((c) => c.parentId == null);
    expect(tops.map((c) => c.name)).toEqual(['Home', 'Money', 'Admin', 'Health']);
    expect(tops.map((c) => c.childCount)).toEqual([3, 3, 2, 2]);
    expect(seed).toHaveLength(4 + 10);
    expect(new Set(seed.map((c) => c.id)).size).toBe(seed.length);
    expect(seed.every((c) => c.createdBy === 'B' && c.updatedAt === NOW_ISO && c.deletedAt == null)).toBe(true);
    expect(starterCategorySeed(NOW_ISO, 'A').map((c) => c.id)).toEqual(seed.map((c) => c.id));
    expect(breadcrumb(seed, starterCategoryId('Money', 'Insurance'))).toBe('Money › Insurance');
    expect(STARTER_CATEGORIES).toHaveLength(4);
    // Every seeded child is valid under the depth rule.
    for (const c of seed.filter((x) => x.parentId)) expect(canSetParent(seed, c.id, c.parentId)).toEqual({ ok: true });
  });

  it('finds Admin › Documents, falling back to Admin', () => {
    const seed = starterCategorySeed(NOW_ISO, 'A');
    expect(findDocumentsCategoryId(seed)).toBe(starterCategoryId('Admin', 'Documents'));
    const noDocs = seed.filter((c) => c.id !== starterCategoryId('Admin', 'Documents'));
    expect(findDocumentsCategoryId(noDocs)).toBe(starterCategoryId('Admin'));
    expect(findDocumentsCategoryId([])).toBeNull();
  });

  it('nextSortOrder appends', () => {
    expect(nextSortOrder([])).toBe(1);
    expect(nextSortOrder([{ sortOrder: 3 }, { sortOrder: 7 }])).toBe(8);
  });
});
