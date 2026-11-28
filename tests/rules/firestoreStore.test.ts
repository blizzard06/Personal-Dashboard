/**
 * The live Firestore DataStore against the emulator WITH the real rules: proves that every write
 * the store makes (first-sign-in profile, household, starter categories, category batches, tasks,
 * documents, alerts, log, session revocation) is accepted, and that refusals come back as plain
 * errors. OWNER: data-builder. Runs with `npm run test:rules`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment, type TokenOptions } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, type Firestore } from 'firebase/firestore';
import template from '../../firestore.rules.template?raw';
import { renderRules, TEST_ALLOWLIST } from '../../scripts/render-rules.mjs';
import { createFirestoreStore } from '../../src/services/firebase/firestoreStore';
import type { FirebaseHandles } from '../../src/services/firebase/firebaseApp';
import type { AuthService, DataStore, Session, Unsub } from '../../src/services/backend';
import type { Category, DocumentRecord, Household, Role, Task, UserProfile } from '../../src/domain/types';
import { starterCategoryId, starterCategorySeed } from '../../src/domain/categories';
import { renewalTaskFor } from '../../src/domain/documents';
import { tickPatch } from '../../src/domain/tasks';

const PROJECT_ID = 'demo-duo';
const AUTH_TIME = 1_800_000_000;
const UID: Record<Role, string> = { A: TEST_ALLOWLIST.uids[0]!, B: TEST_ALLOWLIST.uids[1]! };
const EMAIL: Record<Role, string> = { A: TEST_ALLOWLIST.emails[0]!, B: TEST_ALLOWLIST.emails[1]! };
const NAME: Record<Role, string> = { A: 'Asha', B: 'Ben' };

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: renderRules(template, { uids: TEST_ALLOWLIST.uids, emails: TEST_ALLOWLIST.emails }), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

function fakeAuth(session: Session): AuthService {
  return {
    current: () => session,
    onChange: (cb) => { cb(session); return () => {}; },
    signIn: async () => {},
    signOut: async () => {},
  };
}

function storeFor(role: Role, authTime = AUTH_TIME): { store: DataStore; db: Firestore } {
  const token: TokenOptions = { email: EMAIL[role], email_verified: true, auth_time: authTime, firebase: { sign_in_provider: 'google.com' } };
  const db = env.authenticatedContext(UID[role], token).firestore() as unknown as Firestore;
  const handles = { app: null, auth: { currentUser: { displayName: NAME[role] } }, db } as unknown as FirebaseHandles;
  return { store: createFirestoreStore(handles, fakeAuth({ uid: UID[role], email: EMAIL[role], role, authTime })), db };
}

/** First value from a watch* call that satisfies `ok` (or the error it reports). */
function next<T>(watch: (cb: (v: T) => void, onError: (e: Error) => void) => Unsub, ok: (v: T) => boolean, ms = 10_000): Promise<T> {
  return new Promise((resolve, reject) => {
    let unsub: Unsub = () => {};
    const timer = setTimeout(() => { unsub(); reject(new Error('timed out waiting for a snapshot')); }, ms);
    unsub = watch((v) => {
      if (!ok(v)) return;
      clearTimeout(timer);
      queueMicrotask(() => unsub());
      resolve(v);
    }, (e) => { clearTimeout(timer); reject(e); });
  });
}

const profiles = (s: DataStore, ok: (p: Partial<Record<Role, UserProfile>>) => boolean) => next((cb, er) => s.watchProfiles(cb, er), ok);
const household = (s: DataStore, ok: (h: Household | null) => boolean) => next((cb, er) => s.watchHousehold(cb, er), ok);
const categories = (s: DataStore, ok: (c: Category[]) => boolean) => next((cb, er) => s.watchCategories(cb, er), ok);
const tasks = (s: DataStore, ok: (t: Task[]) => boolean) => next<Task[]>((cb, er) => s.watchTasks((t) => cb(t), er), ok);
const documents = (s: DataStore, ok: (d: DocumentRecord[]) => boolean) => next((cb, er) => s.watchDocuments(cb, er), ok);

async function signedUpBoth(): Promise<{ asha: DataStore; ben: DataStore }> {
  const asha = storeFor('A').store;
  const ben = storeFor('B').store;
  await profiles(asha, (p) => !!p.A);
  await profiles(ben, (p) => !!p.A && !!p.B);
  return { asha, ben };
}

const newTask = (patch: Partial<Parameters<DataStore['createTask']>[0]> = {}): Parameters<DataStore['createTask']>[0] => ({
  title: 'Example', notes: '', list: 'ours', assignees: ['A', 'B'], categoryId: null, dueDate: '2026-12-05', dueTime: '09:30',
  timeZone: 'Europe/London', sourceDocId: null, ...patch,
});

describe('first sign-in', () => {
  it('creates my profile, the household and the starter categories, all accepted by the rules', async () => {
    const { store } = storeFor('A');
    const p = await profiles(store, (x) => !!x.A);
    expect(p.A).toMatchObject({ uid: UID.A, role: 'A', email: EMAIL.A, displayName: 'Asha', sessionsValidAfter: 0 });
    expect(await household(store, (h) => h != null)).toMatchObject({ schemaVersion: 1, pollSeconds: 180, idStorageMode: 'drive' });
    const cats = await categories(store, (c) => c.length > 0);
    expect(cats.map((c) => c.id).sort()).toEqual(starterCategorySeed('x', 'A').map((c) => c.id).sort());
    // A second device for the same person does not overwrite anything.
    await store.updateMyProfile({ displayName: 'Asha P' });
    const again = storeFor('A').store;
    expect((await profiles(again, (x) => x.A?.displayName === 'Asha P')).A?.displayName).toBe('Asha P');
  });
});

describe('tasks', () => {
  it('creates, edits, ticks, deletes, restores and keeps alerts', async () => {
    const { asha, ben } = await signedUpBoth();
    const mine = await asha.createTask(newTask({ title: 'Asha only', list: 'A', assignees: ['A'] }));
    const ours = await asha.createTask(newTask({ title: 'Both of us' }));
    expect(mine.alerts.A?.state).toBe('pending');
    await asha.updateTask(mine.id, { title: 'Asha only (edited)', dueTime: null });
    await asha.updateTask(ours.id, { dueDate: null });
    await ben.updateTask(ours.id, tickPatch(true, 'B', new Date()));
    await ben.updateTask(mine.id, tickPatch(true, 'B', new Date()));
    await ben.setTaskAlert(mine.id, 'A', { calendarId: 'deadlines-a', eventId: 'abcdefuv0123', version: 1, state: 'ok', lastError: null, syncedAt: new Date().toISOString() });
    await asha.softDeleteTask(ours.id);
    const live = await tasks(asha, (t) => t.some((x) => x.id === mine.id && x.status === 'done') && !t.some((x) => x.id === ours.id));
    expect(live.find((x) => x.id === mine.id)).toMatchObject({ title: 'Asha only (edited)', completedBy: 'B', alerts: { A: { state: 'ok' } } });
    expect((await asha.getTaskFromServer(ours.id))?.deletedAt).not.toBeNull();
    await ben.restoreTask(ours.id);
    expect((await asha.getTaskFromServer(ours.id))?.deletedAt).toBeNull();
    expect(await asha.getTaskFromServer('missing')).toBeNull();
  });

  it("refuses the partner's edits on a personal-list task with a plain error", async () => {
    const { asha, ben } = await signedUpBoth();
    const mine = await asha.createTask(newTask({ list: 'A', assignees: ['A'] }));
    await expect(ben.updateTask(mine.id, { title: 'Ben was here' })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(ben.softDeleteTask(mine.id)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(ben.createTask(newTask({ list: 'A', assignees: ['A'] }))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it("lets either person add a document's renewal task on the holder's list", async () => {
    const { asha, ben } = await signedUpBoth();
    const cats = await categories(asha, (c) => c.length > 0);
    const p = await profiles(asha, (x) => !!x.A && !!x.B);
    const h = await household(asha, (x) => x != null);
    const licence = await asha.createDocument({
      title: 'Ben – Driving licence', docType: 'drivingLicence', isIdentity: true, holder: 'B', categoryId: null, location: 'vault',
      link: 'https://pass.proton.me/u/0/item', driveFileId: null, driveOwner: null, expiryDate: '2028-03-01', renewalLeadDays: null,
      renewalTaskId: null, lostOrStolenNote: '',
    });
    const input = renewalTaskFor(licence, h, p, cats);
    expect(input).not.toBeNull();
    const renewal = await asha.createTask(input!);
    await asha.updateDocument(licence.id, { renewalTaskId: renewal.id });
    await asha.updateTask(renewal.id, { dueDate: '2028-01-01' });
    await ben.updateTask(renewal.id, tickPatch(true, 'B', new Date()));
    expect((await ben.getTaskFromServer(renewal.id))).toMatchObject({ list: 'B', status: 'done', categoryId: starterCategoryId('Admin', 'Documents') });
  });
});

describe('categories', () => {
  it('creates, renames, moves and deletes in batches the rules accept', async () => {
    const { asha, ben } = await signedUpBoth();
    await categories(asha, (c) => c.length > 0);
    const money = starterCategoryId('Money');
    const home = starterCategoryId('Home');
    const repairs = starterCategoryId('Home', 'Repairs');
    const pensions = await asha.createCategory({ name: 'Pensions', emoji: '💷', parentId: money });
    await asha.updateCategory(pensions, { name: 'Pension' });
    await ben.moveCategory(pensions, home);
    let cats = await categories(asha, (c) => c.find((x) => x.id === pensions)?.parentId === home);
    expect(cats.find((x) => x.id === home)?.childCount).toBe(4);
    expect(cats.find((x) => x.id === money)?.childCount).toBe(3);
    await expect(asha.createCategory({ name: 'Too deep', emoji: null, parentId: repairs })).rejects.toMatchObject({ code: 'failed-precondition' });

    // Ben deletes Repairs; Asha's personal to-do in it is re-homed in the same batch.
    const shelf = await asha.createTask(newTask({ list: 'A', assignees: ['A'], categoryId: repairs }));
    await ben.deleteCategory(repairs, { moveTasksTo: home, promoteChildren: true });
    expect((await asha.getTaskFromServer(shelf.id))?.categoryId).toBe(home);
    cats = await categories(asha, (c) => !c.some((x) => x.id === repairs));
    expect(cats.find((x) => x.id === home)?.childCount).toBe(3);

    // Deleting a parent promotes its children.
    await asha.deleteCategory(home, { moveTasksTo: null, promoteChildren: true });
    cats = await categories(asha, (c) => !c.some((x) => x.id === home));
    expect(cats.filter((x) => x.id.startsWith('starter-home-') || x.id === pensions).every((x) => x.parentId == null)).toBe(true);
    expect((await asha.getTaskFromServer(shelf.id))?.categoryId).toBeNull();
  });
});

describe('documents, household, log, sessions', () => {
  it('creates and updates documents; only the creator removes them', async () => {
    const { asha, ben } = await signedUpBoth();
    const lease = await asha.createDocument({
      title: 'Flat lease', docType: 'lease', isIdentity: true, holder: 'both', categoryId: null, location: 'drive',
      link: 'https://drive.google.com/file/d/x/view', driveFileId: 'x', driveOwner: 'A', expiryDate: '2027-05-01', renewalLeadDays: 45,
      renewalTaskId: null, lostOrStolenNote: 'Agent has the original.',
    });
    expect(lease.isIdentity).toBe(false);
    await ben.updateDocument(lease.id, { expiryDate: '2027-06-01' });
    await expect(ben.softDeleteDocument(lease.id)).rejects.toMatchObject({ code: 'permission-denied' });
    await asha.softDeleteDocument(lease.id);
    expect(await documents(ben, (d) => !d.some((x) => x.id === lease.id))).toEqual([]);
  });

  it('updates the household and appends to the reconciler log', async () => {
    const { asha, ben } = await signedUpBoth();
    await household(asha, (h) => h != null);
    await ben.updateHousehold({ oursCalendarId: 'ours@group.calendar.google.com', vaultName: 'proton', vaultUrl: 'https://pass.proton.me' });
    expect(await household(asha, (h) => h?.oursCalendarId != null)).toMatchObject({ vaultName: 'proton' });
    await expect(asha.updateHousehold({ pollSeconds: 5 })).rejects.toMatchObject({ code: 'permission-denied' });
    await asha.appendReconcilerLog({ at: new Date().toISOString(), by: 'A', action: 'insert', taskId: 't1', recipient: 'B', eventId: 'abcdefuv0123', detail: 'inserted' });
  });

  it('signOutOtherDevices locks out older sessions of the same person only', async () => {
    const { ben } = await signedUpBoth();
    const newer = storeFor('A', AUTH_TIME + 60);
    await newer.store.signOutOtherDevices();
    const old = storeFor('A', AUTH_TIME);
    await expect(old.store.updateMyProfile({ displayName: 'Old phone' })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(old.db, 'household/main'))).rejects.toBeTruthy();
    await newer.store.updateMyProfile({ displayName: 'New phone' });
    await ben.updateMyProfile({ displayName: 'Ben' });
    await env.withSecurityRulesDisabled(async (c) => {
      const snap = await getDoc(doc(c.firestore() as unknown as Firestore, 'users', UID.A));
      expect(snap.data()?.sessionsValidAfter).toBe(AUTH_TIME + 60);
    });
  });

  it('a stranger cannot create a profile through the store', async () => {
    const db = env.authenticatedContext('uid-eve', { email: 'eve@example.com', email_verified: true, auth_time: AUTH_TIME, firebase: { sign_in_provider: 'google.com' } })
      .firestore() as unknown as Firestore;
    await expect(setDoc(doc(db, 'users/uid-eve'), { uid: 'uid-eve' })).rejects.toBeTruthy();
  });
});
