import { useCallback, useEffect, useState } from 'react';
import { useDataState } from './useData';
import { useBackend } from './useBackend';
import { useSession } from './useSession';
import { useProfiles } from './useProfiles';
import { useReconciler } from './useReconciler';
import { startCalendarGestureIfNeeded, type ConnectResult } from './googleGrant';
import { showToast, showUndoToast } from '../ui/components/UndoToast';
import type { NewTaskInput, SnapshotMeta } from '../services/backend';
import type { Task } from '../domain/types';
import { tickPatch } from '../domain/tasks';

export interface SaveResult<T> {
  value: T;
  /** Result of the calendar token gesture started by this save (null when a token already existed or not needed). */
  grant: ConnectResult | null;
}

export interface UseTasks {
  /** Non-deleted tasks (open and done). */
  tasks: Task[];
  meta: SnapshotMeta;
  /** True until the first NON-cache snapshot. */
  loading: boolean;
  error: Error | null;
  byId: (id: string) => Task | undefined;
  /**
   * Create. Call DIRECTLY in the Save click handler (no await before it): when the task has a
   * dueDate and there is no calendar token, this starts the Google grant synchronously. The task
   * is saved regardless; the alert stays 'pending' if the grant fails.
   */
  create: (input: NewTaskInput) => Promise<SaveResult<Task>>;
  /** Update. Same token-gesture rule as create when the patch (or task) has a dueDate. */
  update: (id: string, patch: Partial<Task>) => Promise<SaveResult<void>>;
  /** Tick done / reopen, with an Undo toast (default on). */
  setDone: (task: Task, done: boolean, opts?: { undo?: boolean }) => Promise<void>;
  /** Soft delete with an Undo toast (default on). */
  remove: (task: Task, opts?: { undo?: boolean }) => Promise<void>;
  restore: (id: string) => Promise<void>;
}

export function useTasks(): UseTasks {
  const backend = useBackend();
  const { session } = useSession();
  const { me } = useProfiles();
  const { runNow } = useReconciler();
  const { tasks } = useDataState();
  const store = backend.store;
  const role = session?.role ?? null;

  const byId = useCallback((id: string) => tasks.data.find((t) => t.id === id), [tasks.data]);

  const gesture = useCallback(
    (needsAlert: boolean) => (needsAlert ? startCalendarGestureIfNeeded(backend, { sessionEmail: session?.email ?? null, myProfile: me }) : null),
    [backend, session?.email, me],
  );

  const create = useCallback(
    (input: NewTaskInput) => {
      const grantP = gesture(input.dueDate != null);
      return (async () => {
        const value = await store.createTask(input);
        const grant = grantP ? await grantP : null;
        runNow();
        return { value, grant };
      })();
    },
    [gesture, store, runNow],
  );

  const update = useCallback(
    (id: string, patch: Partial<Task>) => {
      const existing = tasks.data.find((t) => t.id === id);
      const due = patch.dueDate !== undefined ? patch.dueDate : existing?.dueDate ?? null;
      const grantP = gesture(due != null);
      return (async () => {
        await store.updateTask(id, patch);
        const grant = grantP ? await grantP : null;
        runNow();
        return { value: undefined, grant };
      })();
    },
    [gesture, store, runNow, tasks.data],
  );

  const setDone = useCallback(
    async (task: Task, done: boolean, opts?: { undo?: boolean }) => {
      if (!role) return;
      const before = { status: task.status, completedAt: task.completedAt, completedBy: task.completedBy };
      await store.updateTask(task.id, tickPatch(done, role, new Date()));
      if (opts?.undo !== false) {
        showUndoToast({ message: done ? `Marked “${task.title}” done` : `Reopened “${task.title}”`, onUndo: () => store.updateTask(task.id, before) });
      }
    },
    [role, store],
  );

  const remove = useCallback(
    async (task: Task, opts?: { undo?: boolean }) => {
      await store.softDeleteTask(task.id);
      if (opts?.undo !== false) showUndoToast({ message: `Deleted “${task.title}”`, onUndo: () => store.restoreTask(task.id) });
    },
    [store],
  );

  const restore = useCallback((id: string) => store.restoreTask(id), [store]);

  return { tasks: tasks.data, meta: tasks.meta, loading: tasks.loading, error: tasks.error, byId, create, update, setDone, remove, restore };
}

/** Recently deleted tasks (subscribes only while mounted). */
export function useRecentlyDeleted(): { tasks: Task[]; loading: boolean } {
  const backend = useBackend();
  const { session } = useSession();
  const [state, setState] = useState<{ tasks: Task[]; loading: boolean }>({ tasks: [], loading: true });
  useEffect(() => {
    if (!session?.role) return;
    try {
      return backend.store.watchRecentlyDeleted((t) => setState({ tasks: t, loading: false }));
    } catch (e) {
      showToast({ message: `Couldn't load recently deleted to-dos: ${e instanceof Error ? e.message : ''}`, tone: 'danger' });
      return undefined;
    }
  }, [backend, session?.uid, session?.role]);
  return state;
}
