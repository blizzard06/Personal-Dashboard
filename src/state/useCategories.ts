import { useCallback, useMemo } from 'react';
import { useDataState } from './useData';
import { useBackend } from './useBackend';
import type { Category } from '../domain/types';
import { breadcrumb, breadcrumbParts, buildTree, type CategoryNode } from '../domain/categories';

export interface UseCategories {
  /** Live (non-deleted) categories, archived included. */
  categories: Category[];
  /** Two-level tree of live, non-archived categories (domain/categories.buildTree). */
  tree: CategoryNode[];
  byId: ReadonlyMap<string, Category>;
  loading: boolean;
  error: Error | null;
  /** "Money › Insurance" / "Uncategorised". */
  breadcrumbFor: (id: string | null) => string;
  partsFor: (id: string | null) => Category[];
  create: (input: { name: string; emoji: string | null; parentId: string | null }) => Promise<string>;
  update: (id: string, patch: Partial<Pick<Category, 'name' | 'emoji' | 'sortOrder' | 'archivedAt'>>) => Promise<void>;
  move: (id: string, newParentId: string | null) => Promise<void>;
  /** Soft delete; use domain planDelete() first to build opts and the prompt. */
  remove: (id: string, opts: { moveTasksTo: string | null; promoteChildren: boolean }) => Promise<void>;
}

export function useCategories(): UseCategories {
  const backend = useBackend();
  const { categories } = useDataState();
  const live = useMemo(() => categories.data.filter((c) => c.deletedAt == null), [categories.data]);
  const tree = useMemo(() => (live.length ? buildTree(live) : []), [live]);
  const byId = useMemo(() => new Map(live.map((c) => [c.id, c] as const)), [live]);
  const breadcrumbFor = useCallback((id: string | null) => breadcrumb(live, id), [live]);
  const partsFor = useCallback((id: string | null) => breadcrumbParts(live, id), [live]);
  const s = backend.store;
  return {
    categories: live, tree, byId, loading: categories.loading, error: categories.error, breadcrumbFor, partsFor,
    create: useCallback<UseCategories['create']>((i) => s.createCategory(i), [s]),
    update: useCallback<UseCategories['update']>((id, p) => s.updateCategory(id, p), [s]),
    move: useCallback<UseCategories['move']>((id, parent) => s.moveCategory(id, parent), [s]),
    remove: useCallback<UseCategories['remove']>((id, o) => s.deleteCategory(id, o), [s]),
  };
}
