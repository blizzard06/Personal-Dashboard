/**
 * Firestore → DataStore. OWNER: data-builder.
 * Collections: users/{uid}, household/main, categories/{id}, tasks/{id}, documents/{id},
 * reconcilerLog/{autoId}. No hard deletes (deletedAt). Every write sets updatedAt (ISO), except
 * setTaskAlert (alert bookkeeping is not a user edit).
 * - watchProfiles maps users docs by role, and creates users/{my uid} with defaultProfile() the first
 *   time the SERVER says it is missing (transaction, so two devices never overwrite each other).
 * - watchHousehold creates household/main with DEFAULT_HOUSEHOLD the same way.
 * - watchCategories seeds starterCategorySeed() (deterministic ids) when the first SERVER snapshot
 *   is empty (transaction; safe on two devices). Soft-deleted categories are not reported.
 * - watchTasks reports SnapshotMeta {fromCache, hasPendingWrites} (includeMetadataChanges).
 * - Category create/move/delete are ONE batch with the parents' childCount (increment()), which is
 *   what the rules check for depth 2; deleting re-homes the tasks in the same batch.
 * - getTaskFromServer uses getDocFromServer (never the cache).
 * - Offline: writes are applied to the local cache at once (listeners see hasPendingWrites) and the
 *   promise resolves without waiting for the server; online, it waits for the server's answer so
 *   refusals reach the UI.
 */
import {
  addDoc, collection, doc, getDocFromServer, getDocs, increment, limit, onSnapshot, orderBy, query, runTransaction,
  setDoc, updateDoc, where, writeBatch, type DocumentData, type DocumentReference, type Firestore, type Query,
  type QueryDocumentSnapshot, type QuerySnapshot, type WriteBatch,
} from 'firebase/firestore';
import type { AuthService, DataStore, Session, SnapshotMeta, Unsub } from '../backend';
import type { Category, DocumentRecord, Household, Role, Task, TaskAlert, UserProfile } from '../../domain/types';
import { DEFAULT_HOUSEHOLD, defaultProfile } from '../../domain/defaults';
import { starterCategoryId, starterCategorySeed, STARTER_CATEGORIES } from '../../domain/categories';
import { browserTimeZone } from '../../domain/time';
import type { FirebaseHandles } from './firebaseApp';
import {
  StoreError, buildDocument, buildTask, planCategoryCreate, planCategoryDelete, planCategoryMove, sanitizeCategoryPatch,
  sanitizeDocumentPatch, sanitizeProfilePatch, sanitizeTaskPatch, type CategoryWrite,
} from './storeLogic';

const C = { users: 'users', household: 'household', categories: 'categories', tasks: 'tasks', documents: 'documents', log: 'reconcilerLog' } as const;

function codeOf(e: unknown): string {
  return e && typeof e === 'object' && 'code' in e && typeof (e as { code: unknown }).code === 'string' ? (e as { code: string }).code : '';
}

/** Firestore error → Error with plain copy (keeps `.code`). */
export function friendlyStoreError(e: unknown): Error {
  if (e instanceof StoreError) return e;
  const code = codeOf(e);
  let message: string;
  switch (code) {
    case 'permission-denied':
      message = "The database refused this. If you used \"Sign out other devices\" elsewhere, sign in again on this device.";
      break;
    case 'unauthenticated':
      message = 'You are signed out. Sign in again.';
      break;
    case 'unavailable':
      message = "Can't reach the database right now. Changes stay on this device and sync when you're back online.";
      break;
    case 'not-found':
      message = 'That item no longer exists.';
      break;
    case 'resource-exhausted':
      message = 'The database is over its free daily limit. Try again tomorrow.';
      break;
    default:
      message = e instanceof Error && e.message ? e.message : 'Something went wrong saving to the database.';
  }
  const err = new Error(message);
  (err as Error & { code?: string }).code = code || undefined;
  return err;
}

function isOffline(): boolean {
  try {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  } catch {
    return false;
  }
}

/** Waits for the server when online; offline, the local write is enough (it syncs later). */
async function commit(p: Promise<unknown>): Promise<void> {
  if (isOffline()) {
    p.catch((e: unknown) => console.warn('Offline write failed when it reached the server:', e));
    return;
  }
  try {
    await p;
  } catch (e) {
    throw friendlyStoreError(e);
  }
}

const withId = <T extends { id: string }>(s: QueryDocumentSnapshot<DocumentData>): T => ({ ...(s.data() as Omit<T, 'id'>), id: s.id } as T);

export function createFirestoreStore(h: FirebaseHandles, auth: AuthService): DataStore {
  const db: Firestore = h.db;
  const ref = (col: string, id: string): DocumentReference<DocumentData> => doc(db, col, id);
  let taskCache: Task[] = [];

  function session(): Session & { role: Role } {
    const s = auth.current();
    if (!s) throw new StoreError('unauthenticated', 'You are signed out. Sign in again.');
    if (!s.role) throw new StoreError('permission-denied', 'This account is not one of the two allowed accounts.');
    return s as Session & { role: Role };
  }
  const now = () => new Date().toISOString();

  // ---------- one-time creation (transactions) ----------

  const ensured = new Map<string, Promise<void>>();
  function once(key: string, fn: () => Promise<void>): Promise<void> {
    let p = ensured.get(key);
    if (!p) {
      p = fn().catch((e: unknown) => {
        ensured.delete(key); // retry on the next snapshot
        throw friendlyStoreError(e);
      });
      ensured.set(key, p);
    }
    return p;
  }

  function ensureProfile(): Promise<void> {
    const s = session();
    return once(`profile:${s.uid}`, () => runTransaction(db, async (tx) => {
      const r = ref(C.users, s.uid);
      const snap = await tx.get(r);
      if (snap.exists()) return;
      const user = h.auth.currentUser;
      const displayName = user?.displayName?.trim() || s.email.split('@')[0] || (s.role === 'A' ? 'Person A' : 'Person B');
      tx.set(r, defaultProfile({ uid: s.uid, role: s.role, email: s.email, displayName, timeZone: browserTimeZone(), now: now() }));
    }));
  }

  function ensureHousehold(): Promise<void> {
    return once('household', () => runTransaction(db, async (tx) => {
      const r = ref(C.household, 'main');
      const snap = await tx.get(r);
      if (!snap.exists()) tx.set(r, { ...DEFAULT_HOUSEHOLD, renewalLeadDays: { ...DEFAULT_HOUSEHOLD.renewalLeadDays } });
    }));
  }

  function ensureStarterCategories(): Promise<void> {
    const s = session();
    return once('starter-categories', () => runTransaction(db, async (tx) => {
      const first = STARTER_CATEGORIES[0];
      if (!first) return;
      const probe = await tx.get(ref(C.categories, starterCategoryId(first.name)));
      if (probe.exists()) return;
      for (const c of starterCategorySeed(now(), s.role)) tx.set(ref(C.categories, c.id), c);
    }));
  }

  const report = (what: string) => (e: unknown) => console.warn(`Could not create ${what}:`, e);

  // ---------- batches ----------

  function addCategoryWrites(b: WriteBatch, writes: readonly CategoryWrite[]) {
    for (const w of writes) {
      const r = ref(C.categories, w.id);
      if (w.set) {
        b.set(r, w.set);
      } else {
        b.update(r, { ...w.patch, ...(w.childCountDelta ? { childCount: increment(w.childCountDelta) } : {}) });
      }
    }
  }

  async function allCategories(): Promise<Category[]> {
    const snap = await getDocs(collection(db, C.categories));
    return snap.docs.map((d) => withId<Category>(d));
  }

  const watch = (
    q: Query<DocumentData>,
    next: (snap: QuerySnapshot<DocumentData>) => void,
    onError?: (e: Error) => void,
    includeMetadataChanges = false,
  ): Unsub => onSnapshot(
    q,
    { includeMetadataChanges },
    next,
    (e) => onError?.(friendlyStoreError(e)),
  );

  return {
    watchProfiles(cb, onError) {
      const me = session();
      return watch(collection(db, C.users), (snap) => {
        const out: Partial<Record<Role, UserProfile>> = {};
        let mine = false;
        for (const d of snap.docs) {
          const p = d.data() as UserProfile;
          if (p.role === 'A' || p.role === 'B') out[p.role] = p;
          if (d.id === me.uid) mine = true;
        }
        cb(out);
        if (!mine && !snap.metadata.fromCache) ensureProfile().catch(report('your profile'));
      }, onError);
    },

    async updateMyProfile(patch) {
      const s = session();
      await ensureProfile();
      await commit(updateDoc(ref(C.users, s.uid), sanitizeProfilePatch(patch, now())));
    },

    watchHousehold(cb, onError) {
      session();
      return onSnapshot(ref(C.household, 'main'), (snap) => {
        cb(snap.exists() ? (snap.data() as Household) : null);
        if (!snap.exists() && !snap.metadata.fromCache) ensureHousehold().catch(report('the household settings'));
      }, (e) => onError?.(friendlyStoreError(e)));
    },

    async updateHousehold(patch) {
      session();
      await ensureHousehold();
      const clean: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch)) if (v !== undefined && k !== 'schemaVersion') clean[k] = v;
      await commit(updateDoc(ref(C.household, 'main'), clean));
    },

    watchCategories(cb, onError) {
      session();
      return watch(collection(db, C.categories), (snap) => {
        cb(snap.docs.map((d) => withId<Category>(d)).filter((c) => c.deletedAt == null));
        if (snap.empty && !snap.metadata.fromCache) ensureStarterCategories().catch(report('the starter categories'));
      }, onError);
    },

    async createCategory(input) {
      const s = session();
      const { id, writes } = planCategoryCreate(await allCategories(), input, s.role, now());
      const b = writeBatch(db);
      addCategoryWrites(b, writes);
      await commit(b.commit());
      return id;
    },

    async updateCategory(id, patch) {
      session();
      await commit(updateDoc(ref(C.categories, id), sanitizeCategoryPatch(patch, now())));
    },

    async moveCategory(id, newParentId) {
      session();
      const writes = planCategoryMove(await allCategories(), id, newParentId, now());
      if (!writes.length) return;
      const b = writeBatch(db);
      addCategoryWrites(b, writes);
      await commit(b.commit());
    },

    async deleteCategory(id, opts) {
      session();
      const [cats, taskSnap] = await Promise.all([
        allCategories(),
        getDocs(query(collection(db, C.tasks), where('deletedAt', '==', null))),
      ]);
      const plan = planCategoryDelete(cats, taskSnap.docs.map((d) => withId<Task>(d)), id, opts, now());
      const b = writeBatch(db);
      addCategoryWrites(b, plan.categories);
      for (const t of plan.tasks) b.update(ref(C.tasks, t.id), t.patch);
      await commit(b.commit());
    },

    watchTasks(cb, onError) {
      session();
      return watch(query(collection(db, C.tasks), where('deletedAt', '==', null)), (snap) => {
        const tasks = snap.docs.map((d) => withId<Task>(d));
        taskCache = tasks;
        const meta: SnapshotMeta = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
          pendingIds: snap.docs.filter((d) => d.metadata.hasPendingWrites).map((d) => d.id),
        };
        cb(tasks, meta);
      }, onError, true);
    },

    watchRecentlyDeleted(cb) {
      session();
      return watch(
        query(collection(db, C.tasks), where('deletedAt', '!=', null), orderBy('deletedAt', 'desc'), limit(50)),
        (snap) => cb(snap.docs.map((d) => withId<Task>(d))),
        (e) => console.warn('Recently deleted to-dos unavailable:', e.message),
      );
    },

    async createTask(input) {
      const s = session();
      const task = buildTask(input, s.role, now(), taskCache);
      if (task.sourceDocId != null) {
        // A renewal to-do is created together with its document's link to it (one batch): the
        // rules only accept a renewal on the partner's list when the document holds this task id.
        const b = writeBatch(db);
        b.set(ref(C.tasks, task.id), task);
        b.update(ref(C.documents, task.sourceDocId), { renewalTaskId: task.id, updatedAt: task.createdAt });
        await commit(b.commit());
        return task;
      }
      await commit(setDoc(ref(C.tasks, task.id), task));
      return task;
    },

    async updateTask(id, patch) {
      const s = session();
      await commit(updateDoc(ref(C.tasks, id), sanitizeTaskPatch(patch, s.role, now())));
    },

    async softDeleteTask(id) {
      session();
      const t = now();
      await commit(updateDoc(ref(C.tasks, id), { deletedAt: t, updatedAt: t }));
    },

    async restoreTask(id) {
      session();
      await commit(updateDoc(ref(C.tasks, id), { deletedAt: null, updatedAt: now() }));
    },

    async getTaskFromServer(id) {
      session();
      const snap = await getDocFromServer(ref(C.tasks, id));
      return snap.exists() ? ({ ...(snap.data() as Omit<Task, 'id'>), id: snap.id } as Task) : null;
    },

    async setTaskAlert(taskId: string, role: Role, alert: TaskAlert) {
      session();
      await commit(updateDoc(ref(C.tasks, taskId), { [`alerts.${role}`]: alert }));
    },

    watchDocuments(cb, onError) {
      session();
      return watch(query(collection(db, C.documents), where('deletedAt', '==', null)),
        (snap) => cb(snap.docs.map((d) => withId<DocumentRecord>(d))), onError);
    },

    async createDocument(input) {
      const s = session();
      const record = buildDocument(input, s.role, now());
      await commit(setDoc(ref(C.documents, record.id), record));
      return record;
    },

    async updateDocument(id, patch) {
      session();
      await commit(updateDoc(ref(C.documents, id), sanitizeDocumentPatch(patch, now())));
    },

    async softDeleteDocument(id) {
      session();
      const t = now();
      await commit(updateDoc(ref(C.documents, id), { deletedAt: t, updatedAt: t }));
    },

    async appendReconcilerLog(entry) {
      const s = session();
      await commit(addDoc(collection(db, C.log), { ...entry, by: s.role, detail: entry.detail.slice(0, 2000) }));
    },

    async signOutOtherDevices() {
      const s = session();
      await ensureProfile();
      // The rules accept exactly this session's auth_time, so every older sign-in stops working.
      await commit(updateDoc(ref(C.users, s.uid), { sessionsValidAfter: s.authTime, updatedAt: now() }));
    },
  };
}
