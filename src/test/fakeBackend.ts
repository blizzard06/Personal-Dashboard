/**
 * Minimal in-memory Backend for unit/component tests (shared test utility; NOT the demo backend).
 * Emits seeded data synchronously; mutations update memory and re-emit. Google clients are inert
 * fakes (no token until getToken interactive). Extend locally in your tests as needed.
 */
import type {
  Backend, CalendarClient, DataStore, DriveClient, GoogleScopeSet, NewTaskInput, Session, SnapshotMeta, TokenBroker,
} from '../services/backend';
import type { Category, DocumentRecord, Household, Role, Task, UserProfile } from '../domain/types';
import { DEFAULT_HOUSEHOLD, defaultProfile, initialAlerts } from '../domain/defaults';
import { SCOPES } from '../services/google/scopes';

export interface FakeSeed {
  session?: Session | null;
  profiles?: Partial<Record<Role, UserProfile>>;
  household?: Household | null;
  categories?: Category[];
  tasks?: Task[];
  documents?: DocumentRecord[];
}

const NOW = '2026-11-28T09:00:00.000Z';

export function fakeProfile(role: Role, patch: Partial<UserProfile> = {}): UserProfile {
  const name = role === 'A' ? 'Asha' : 'Ben';
  return { ...defaultProfile({ uid: `uid-${name.toLowerCase()}`, role, email: `${name.toLowerCase()}@example.com`, displayName: name, timeZone: 'Europe/London', now: NOW }), ...patch };
}

export function fakeTask(patch: Partial<Task> = {}): Task {
  return {
    id: crypto.randomUUID(), title: 'Example', notes: '', list: 'ours', assignees: ['A', 'B'], categoryId: null,
    dueDate: null, dueTime: null, timeZone: 'Europe/London', status: 'open', completedAt: null, completedBy: null,
    sourceDocId: null, createdBy: 'A', createdAt: NOW, updatedAt: NOW, sortOrder: 1, alerts: {}, repeat: null, deletedAt: null,
    ...patch,
  };
}

export function createFakeBackend(seed: FakeSeed = {}): Backend & { emit: () => void } {
  let session: Session | null = seed.session === undefined
    ? { uid: 'uid-asha', email: 'asha@example.com', role: 'A', authTime: 1_700_000_000 }
    : seed.session;
  let profiles: Partial<Record<Role, UserProfile>> = seed.profiles ?? { A: fakeProfile('A'), B: fakeProfile('B') };
  let household: Household | null = seed.household === undefined ? { ...DEFAULT_HOUSEHOLD } : seed.household;
  let categories = [...(seed.categories ?? [])];
  let tasks = [...(seed.tasks ?? [])];
  let documents = [...(seed.documents ?? [])];
  const meta: SnapshotMeta = { fromCache: false, hasPendingWrites: false };

  const authL = new Set<(s: Session | null) => void>();
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((f) => f());
  const watch = (fn: () => void) => { fn(); subs.add(fn); return () => { subs.delete(fn); }; };
  const role = (): Role => session?.role ?? 'A';
  const now = () => new Date().toISOString();

  const store: DataStore = {
    watchProfiles: (cb) => watch(() => cb(profiles)),
    updateMyProfile: async (p) => { const r = role(); const cur = profiles[r] ?? fakeProfile(r); profiles = { ...profiles, [r]: { ...cur, ...p } }; emit(); },
    watchHousehold: (cb) => watch(() => cb(household)),
    updateHousehold: async (p) => { household = { ...(household ?? DEFAULT_HOUSEHOLD), ...p }; emit(); },
    watchCategories: (cb) => watch(() => cb(categories)),
    createCategory: async (i) => {
      const id = crypto.randomUUID();
      categories = [...categories, { id, ...i, childCount: 0, sortOrder: categories.length + 1, archivedAt: null, createdBy: role(), updatedAt: now(), deletedAt: null }];
      emit();
      return id;
    },
    updateCategory: async (id, p) => { categories = categories.map((c) => (c.id === id ? { ...c, ...p, updatedAt: now() } : c)); emit(); },
    moveCategory: async (id, parentId) => { categories = categories.map((c) => (c.id === id ? { ...c, parentId } : c)); emit(); },
    deleteCategory: async (id) => { categories = categories.map((c) => (c.id === id ? { ...c, deletedAt: now() } : c)); emit(); },
    watchTasks: (cb) => watch(() => cb(tasks.filter((t) => t.deletedAt == null), meta)),
    watchRecentlyDeleted: (cb) => watch(() => cb(tasks.filter((t) => t.deletedAt != null))),
    createTask: async (input: NewTaskInput) => {
      const t: Task = { ...fakeTask(), ...input, alerts: initialAlerts(input.assignees, input.dueDate), id: crypto.randomUUID(), createdBy: role(), createdAt: now(), updatedAt: now(), sortOrder: input.sortOrder ?? tasks.length + 1 };
      tasks = [...tasks, t];
      emit();
      return t;
    },
    updateTask: async (id, p) => { tasks = tasks.map((t) => (t.id === id ? { ...t, ...p, updatedAt: now() } : t)); emit(); },
    softDeleteTask: async (id) => { tasks = tasks.map((t) => (t.id === id ? { ...t, deletedAt: now() } : t)); emit(); },
    restoreTask: async (id) => { tasks = tasks.map((t) => (t.id === id ? { ...t, deletedAt: null } : t)); emit(); },
    getTaskFromServer: async (id) => tasks.find((t) => t.id === id) ?? null,
    setTaskAlert: async (id, r, alert) => { tasks = tasks.map((t) => (t.id === id ? { ...t, alerts: { ...t.alerts, [r]: alert } } : t)); emit(); },
    watchDocuments: (cb) => watch(() => cb(documents.filter((d) => d.deletedAt == null))),
    createDocument: async (input) => {
      const d: DocumentRecord = { ...input, id: crypto.randomUUID(), createdBy: role(), createdAt: now(), updatedAt: now(), deletedAt: null };
      documents = [...documents, d];
      emit();
      return d;
    },
    updateDocument: async (id, p) => { documents = documents.map((d) => (d.id === id ? { ...d, ...p, updatedAt: now() } : d)); emit(); },
    softDeleteDocument: async (id) => { documents = documents.map((d) => (d.id === id ? { ...d, deletedAt: now() } : d)); emit(); },
    appendReconcilerLog: async () => {},
    signOutOtherDevices: async () => {},
  };

  const granted = new Set<string>();
  const tokL = new Set<() => void>();
  const tokens: TokenBroker = {
    hasToken: (set: GoogleScopeSet) => SCOPES[set].every((s) => granted.has(s)),
    getToken: async (set, { interactive, alsoFor = [] }) => {
      const sets = [set, ...alsoFor];
      if (!sets.every((x) => SCOPES[x].every((s) => granted.has(s)))) {
        if (!interactive) throw new Error('no token');
        sets.forEach((x) => SCOPES[x].forEach((s) => granted.add(s)));
        tokL.forEach((f) => f());
      }
      return `fake-token-${set}`;
    },
    grantedScopes: () => [...granted],
    confirm: () => {},
    reject: async () => { granted.clear(); tokL.forEach((f) => f()); },
    scopesOf: () => [...granted],
    onChange: (cb) => { tokL.add(cb); return () => { tokL.delete(cb); }; },
    disconnect: async () => { granted.clear(); tokL.forEach((f) => f()); },
  };

  const calendar: CalendarClient = {
    listCalendars: async () => [],
    listEvents: async () => [],
    getEvent: async () => null,
    insertEvent: async (_c, body) => ({ id: String(body.id ?? crypto.randomUUID()) }),
    patchEvent: async () => {},
    deleteEvent: async () => {},
    moveEvent: async () => {},
    listByPrivateProperty: async () => [],
    whoAmI: async () => ({ email: session?.email ?? '', sub: 'sub-1' }),
  };

  const drive: DriveClient = {
    ensureOwnFolder: async () => 'folder-1',
    ensureSubfolder: async (_parentId, name) => `folder-1-${name}`,
    findSubfolder: async (_parentId, name) => `folder-1-${name}`,
    shareWithReader: async () => {},
    upload: async (file, o) => ({ id: crypto.randomUUID(), name: o.name || file.name, webViewLink: 'https://drive.google.com/file/d/x/view', size: file.size }),
    listPermissions: async () => [],
    getFile: async () => null,
    deleteFile: async () => {},
  };

  return {
    mode: 'demo',
    auth: {
      current: () => session,
      onChange: (cb) => { authL.add(cb); cb(session); return () => { authL.delete(cb); }; },
      signIn: async () => { session = { uid: 'uid-asha', email: 'asha@example.com', role: 'A', authTime: 1_700_000_000 }; authL.forEach((f) => f(session)); },
      signOut: async () => { session = null; authL.forEach((f) => f(null)); },
    },
    store, tokens, calendar, drive,
    demo: {
      viewAs: (r) => { session = { uid: `uid-${r === 'A' ? 'asha' : 'ben'}`, email: r === 'A' ? 'asha@example.com' : 'ben@example.com', role: r, authTime: 1_700_000_000 }; authL.forEach((f) => f(session)); },
      reset: () => {},
    },
    emit,
  };
}
