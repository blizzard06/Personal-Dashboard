/**
 * In-memory DataStore over the demo state. OWNER: data-builder.
 * Behaves like the Firestore store: local writes are visible to listeners at once, the promise
 * resolves after the simulated latency, soft deletes only, category batches keep childCount, and
 * writes the live rules would refuse (partner's personal list, someone else's document delete)
 * are refused with StoreError('permission-denied') using the same rule mirror (storeLogic).
 */
import type { DataStore, SnapshotMeta, Unsub } from '../backend';
import type { Category, Role, Task } from '../../domain/types';
import {
  StoreError, applyCategoryWrites, applyTaskPatch, buildDocument, buildTask, documentWriteRefusal, planCategoryCreate,
  planCategoryDelete, planCategoryMove, sanitizeCategoryPatch, sanitizeDocumentPatch, sanitizeProfilePatch, sanitizeTaskPatch,
  taskWriteRefusal,
} from '../firebase/storeLogic';
import type { DemoState } from './seed';

export type DemoTopic = 'profiles' | 'household' | 'categories' | 'tasks' | 'documents';

export interface DemoStoreRuntime {
  state(): DemoState;
  /** Applies `fn` to the state, persists it, then notifies listeners of `topics`. */
  mutate(topics: DemoTopic[], fn: (s: DemoState) => void): void;
  subscribe(topic: DemoTopic, fn: () => void): Unsub;
  /** Signed-in person; throws when signed out. */
  me(): Role;
  delay(): Promise<void>;
  /** Delay before a listener's first callback (0 = synchronous). */
  firstEmitMs: number;
  now(): Date;
}

const META: SnapshotMeta = { fromCache: false, hasPendingWrites: false };
const MAX_LOG = 200;

export function createDemoStore(rt: DemoStoreRuntime): DataStore {
  const now = () => rt.now().toISOString();

  function watch(topic: DemoTopic, emit: () => void): Unsub {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const safeEmit = () => {
      if (!active) return;
      try {
        emit();
      } catch (e) {
        console.error('Demo listener failed', e);
      }
    };
    const unsub = rt.subscribe(topic, safeEmit);
    if (rt.firstEmitMs > 0) timer = setTimeout(safeEmit, rt.firstEmitMs);
    else safeEmit();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      unsub();
    };
  }

  /** Validates + applies synchronously (so listeners update in the same tick), then waits like a server round trip. */
  async function write<T>(topics: DemoTopic[], fn: (s: DemoState, me: Role) => T): Promise<T> {
    const me = rt.me();
    let result!: T;
    rt.mutate(topics, (s) => { result = fn(s, me); });
    await rt.delay();
    return result;
  }

  function taskOrThrow(s: DemoState, id: string): Task {
    const t = s.tasks.find((x) => x.id === id);
    if (!t) throw new StoreError('not-found', 'That to-do no longer exists.');
    return t;
  }

  function putTask(s: DemoState, me: Role, before: Task | null, after: Task, categoriesAfter: readonly Category[] = s.categories) {
    const refusal = taskWriteRefusal(before, after, me, { documents: s.documents, categoriesAfter, profiles: s.profiles });
    if (refusal) throw new StoreError('permission-denied', refusal);
    s.tasks = before ? s.tasks.map((t) => (t.id === after.id ? after : t)) : [...s.tasks, after];
  }

  function patchTask(id: string, patch: Partial<Task>, sanitize = true): Promise<void> {
    return write(['tasks'], (s, me) => {
      const before = taskOrThrow(s, id);
      putTask(s, me, before, applyTaskPatch(before, sanitize ? sanitizeTaskPatch(patch, me, now()) : patch));
    });
  }

  return {
    watchProfiles: (cb) => watch('profiles', () => cb({ ...rt.state().profiles })),

    updateMyProfile: (patch) => write(['profiles'], (s, me) => {
      s.profiles = { ...s.profiles, [me]: { ...s.profiles[me], ...sanitizeProfilePatch(patch, now()) } };
    }),

    watchHousehold: (cb) => watch('household', () => cb({ ...rt.state().household })),

    updateHousehold: (patch) => write(['household'], (s) => {
      const clean = Object.fromEntries(Object.entries(patch).filter(([k, v]) => v !== undefined && k !== 'schemaVersion'));
      s.household = { ...s.household, ...clean };
    }),

    watchCategories: (cb) => watch('categories', () => cb(rt.state().categories.filter((c) => c.deletedAt == null))),

    createCategory: (input) => write(['categories'], (s, me) => {
      const { id, writes } = planCategoryCreate(s.categories, input, me, now());
      s.categories = applyCategoryWrites(s.categories, writes);
      return id;
    }),

    updateCategory: (id, patch) => write(['categories'], (s) => {
      if (!s.categories.some((c) => c.id === id)) throw new StoreError('not-found', 'That category no longer exists.');
      s.categories = applyCategoryWrites(s.categories, [{ id, patch: sanitizeCategoryPatch(patch, now()) }]);
    }),

    moveCategory: (id, newParentId) => write(['categories'], (s) => {
      s.categories = applyCategoryWrites(s.categories, planCategoryMove(s.categories, id, newParentId, now()));
    }),

    deleteCategory: (id, opts) => write(['categories', 'tasks'], (s, me) => {
      const plan = planCategoryDelete(s.categories, s.tasks, id, opts, now());
      const categoriesAfter = applyCategoryWrites(s.categories, plan.categories);
      // Check every task write first: the batch is all-or-nothing, like Firestore.
      const updates = plan.tasks.map(({ id: tid, patch }) => {
        const before = taskOrThrow(s, tid);
        const after = applyTaskPatch(before, patch);
        const refusal = taskWriteRefusal(before, after, me, { documents: s.documents, categoriesAfter, profiles: s.profiles });
        if (refusal) throw new StoreError('permission-denied', refusal);
        return after;
      });
      const byId = new Map(updates.map((t) => [t.id, t] as const));
      s.categories = categoriesAfter;
      s.tasks = s.tasks.map((t) => byId.get(t.id) ?? t);
    }),

    watchTasks: (cb) => watch('tasks', () => cb(rt.state().tasks.filter((t) => t.deletedAt == null), META)),

    watchRecentlyDeleted: (cb) => watch('tasks', () => cb(
      rt.state().tasks
        .filter((t) => t.deletedAt != null)
        .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''))
        .slice(0, 50),
    )),

    createTask: (input) => write(['tasks', 'documents'], (s, me) => {
      const task = buildTask(input, me, now(), s.tasks);
      // Same batch as live: a renewal to-do is created together with its document's link to it.
      const documentsBefore = s.documents;
      if (task.sourceDocId != null) {
        s.documents = s.documents.map((d) => (d.id === task.sourceDocId ? { ...d, renewalTaskId: task.id, updatedAt: task.createdAt } : d));
      }
      try {
        putTask(s, me, null, task);
      } catch (e) {
        s.documents = documentsBefore;
        throw e;
      }
      return task;
    }),

    updateTask: (id, patch) => patchTask(id, patch),

    softDeleteTask: (id) => {
      const t = now();
      return patchTask(id, { deletedAt: t, updatedAt: t }, false);
    },

    restoreTask: (id) => patchTask(id, { deletedAt: null, updatedAt: now() }, false),

    async getTaskFromServer(id) {
      rt.me();
      await rt.delay();
      const t = rt.state().tasks.find((x) => x.id === id);
      return t ? { ...t } : null;
    },

    setTaskAlert: (taskId, role, alert) => write(['tasks'], (s, me) => {
      const before = taskOrThrow(s, taskId);
      putTask(s, me, before, { ...before, alerts: { ...before.alerts, [role]: { ...alert } } });
    }),

    watchDocuments: (cb) => watch('documents', () => cb(rt.state().documents.filter((d) => d.deletedAt == null))),

    createDocument: (input) => write(['documents'], (s, me) => {
      const record = buildDocument(input, me, now());
      s.documents = [...s.documents, record];
      return record;
    }),

    updateDocument: (id, patch) => write(['documents'], (s, me) => {
      const before = s.documents.find((d) => d.id === id);
      if (!before) throw new StoreError('not-found', 'That document no longer exists.');
      const after = { ...before, ...sanitizeDocumentPatch(patch, now()) };
      const refusal = documentWriteRefusal(before, after, me);
      if (refusal) throw new StoreError('permission-denied', refusal);
      s.documents = s.documents.map((d) => (d.id === id ? after : d));
    }),

    softDeleteDocument: (id) => write(['documents'], (s, me) => {
      const before = s.documents.find((d) => d.id === id);
      if (!before) throw new StoreError('not-found', 'That document no longer exists.');
      const t = now();
      const after = { ...before, deletedAt: t, updatedAt: t };
      const refusal = documentWriteRefusal(before, after, me);
      if (refusal) throw new StoreError('permission-denied', refusal);
      s.documents = s.documents.map((d) => (d.id === id ? after : d));
    }),

    appendReconcilerLog: (entry) => write([], (s, me) => {
      s.log = [...s.log, { ...entry, by: me, detail: entry.detail.slice(0, 2000) }].slice(-MAX_LOG);
    }),

    signOutOtherDevices: () => write(['profiles'], (s, me) => {
      s.profiles = { ...s.profiles, [me]: { ...s.profiles[me], sessionsValidAfter: s.authTime[me], updatedAt: now() } };
    }),
  };
}
