/**
 * Firestore security rules tests (emulator). OWNER: data-builder.
 * Run: npm run test:rules  (firebase emulators:exec --only firestore --project demo-duo ...)
 * The template is rendered in-process with fixed test identities (same values as
 * `node scripts/render-rules.mjs --test`), so no pre-rendered firestore.rules is needed.
 */
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestContext, type RulesTestEnvironment, type TokenOptions,
} from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, increment, setDoc, updateDoc, writeBatch, type Firestore,
} from 'firebase/firestore';
import template from '../../firestore.rules.template?raw';
import { renderRules, TEST_ALLOWLIST } from '../../scripts/render-rules.mjs';
import { DEFAULT_HOUSEHOLD, defaultProfile } from '../../src/domain/defaults';
import type { Category, DocumentRecord, Role, Task, UserProfile } from '../../src/domain/types';

export const TEST_UIDS = TEST_ALLOWLIST.uids;
export const TEST_EMAILS = TEST_ALLOWLIST.emails;

const PROJECT_ID = 'demo-duo';
const HOST = '127.0.0.1';
const PORT = 8080;
const NOW = '2026-11-28T09:00:00.000Z';
const AUTH_TIME = 1_800_000_000;

const RULES = renderRules(template, { uids: TEST_UIDS, emails: TEST_EMAILS });
const BOOTSTRAP_RULES = renderRules(template, { uids: [], emails: TEST_EMAILS, bootstrap: true });

let env: RulesTestEnvironment;

/** Loads a rules text into the running emulator (same REST call initializeTestEnvironment makes). */
async function loadRules(rules: string): Promise<void> {
  const res = await fetch(`http://${HOST}:${PORT}/emulator/v1/projects/${PROJECT_ID}:securityRules`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
  });
  if (!res.ok) throw new Error(`Loading rules failed: ${res.status} ${await res.text()}`);
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: RULES, host: HOST, port: PORT },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

// ---------- identities ----------

const UID: Record<Role, string> = { A: TEST_UIDS[0]!, B: TEST_UIDS[1]! };
const EMAIL: Record<Role, string> = { A: TEST_EMAILS[0]!, B: TEST_EMAILS[1]! };

function token(email: string, extra: TokenOptions = {}): TokenOptions {
  return { email, email_verified: true, auth_time: AUTH_TIME, firebase: { sign_in_provider: 'google.com' }, ...extra };
}
function as(role: Role, extra: TokenOptions = {}): Firestore {
  return ctx(UID[role], token(EMAIL[role], extra));
}
function ctx(uid: string, opts: TokenOptions): Firestore {
  const c: RulesTestContext = env.authenticatedContext(uid, opts);
  return c.firestore() as unknown as Firestore;
}
const asha = (extra?: TokenOptions) => as('A', extra);
const ben = (extra?: TokenOptions) => as('B', extra);

// ---------- fixtures ----------

function profile(role: Role, patch: Partial<UserProfile> = {}): UserProfile {
  return {
    ...defaultProfile({ uid: UID[role], role, email: EMAIL[role], displayName: role === 'A' ? 'Asha' : 'Ben', timeZone: 'Europe/London', now: NOW }),
    ...patch,
  };
}

function category(id: string, patch: Partial<Category> = {}): Category {
  return { id, name: id, emoji: null, parentId: null, childCount: 0, sortOrder: 1, archivedAt: null, createdBy: 'A', updatedAt: NOW, deletedAt: null, ...patch };
}

function task(id: string, patch: Partial<Task> = {}): Task {
  return {
    id, title: 'Example task', notes: '', list: 'ours', assignees: ['A', 'B'], categoryId: null,
    dueDate: '2026-12-01', dueTime: null, timeZone: 'Europe/London', status: 'open', completedAt: null, completedBy: null,
    sourceDocId: null, createdBy: 'A', createdAt: NOW, updatedAt: NOW, sortOrder: 1,
    alerts: { A: { calendarId: null, eventId: null, version: 1, state: 'pending', lastError: null, syncedAt: null } },
    repeat: null, deletedAt: null, ...patch,
  };
}

function document(id: string, patch: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id, title: 'Asha – Passport', docType: 'passport', isIdentity: true, holder: 'A', categoryId: null,
    location: 'vault', link: 'https://pass.proton.me/u/0/item', driveFileId: null, driveOwner: null,
    expiryDate: '2027-08-01', renewalLeadDays: null, renewalTaskId: null, lostOrStolenNote: '',
    createdBy: 'A', createdAt: NOW, updatedAt: NOW, deletedAt: null, ...patch,
  };
}

async function seed(extra?: (db: Firestore) => Promise<void>): Promise<void> {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore() as unknown as Firestore;
    await setDoc(doc(db, 'users', UID.A), profile('A'));
    await setDoc(doc(db, 'users', UID.B), profile('B'));
    await setDoc(doc(db, 'household', 'main'), { ...DEFAULT_HOUSEHOLD });
    await setDoc(doc(db, 'categories', 'home'), category('home', { childCount: 1 }));
    await setDoc(doc(db, 'categories', 'home-repairs'), category('home-repairs', { parentId: 'home' }));
    await setDoc(doc(db, 'categories', 'money'), category('money'));
    await setDoc(doc(db, 'tasks', 't-ours'), task('t-ours'));
    await setDoc(doc(db, 'tasks', 't-asha'), task('t-asha', { list: 'A', assignees: ['A'], categoryId: 'home-repairs' }));
    await setDoc(doc(db, 'tasks', 't-ben'), task('t-ben', { list: 'B', assignees: ['B'], createdBy: 'B', categoryId: 'home-repairs', alerts: {} }));
    await setDoc(doc(db, 'documents', 'd-asha'), document('d-asha'));
    await setDoc(doc(db, 'documents', 'd-ben'), document('d-ben', {
      title: 'Ben – Driving licence', docType: 'drivingLicence', holder: 'B', createdBy: 'B',
    }));
    if (extra) await extra(db);
  });
}

beforeEach(async () => {
  await seed();
});

// ---------- identity ----------

describe('identity', () => {
  it('lets both members read shared data', async () => {
    await assertSucceeds(getDoc(doc(asha(), 'tasks/t-ours')));
    await assertSucceeds(getDocs(collection(ben(), 'tasks')));
    await assertSucceeds(getDoc(doc(ben(), 'users', UID.A)));
  });

  it('denies unauthenticated access', async () => {
    const db = env.unauthenticatedContext().firestore() as unknown as Firestore;
    await assertFails(getDoc(doc(db, 'tasks/t-ours')));
    await assertFails(setDoc(doc(db, 'tasks/new'), task('new')));
  });

  it('denies a stranger', async () => {
    const eve = ctx('uid-eve', token('eve@example.com'));
    await assertFails(getDoc(doc(eve, 'tasks/t-ours')));
    await assertFails(getDocs(collection(eve, 'documents')));
    await assertFails(setDoc(doc(eve, 'users/uid-eve'), { ...profile('A'), uid: 'uid-eve', email: 'eve@example.com' }));
  });

  it('denies an allowlisted email on the wrong uid, and a swapped uid/email pair', async () => {
    await assertFails(getDoc(doc(ctx('uid-eve', token(EMAIL.A)), 'tasks/t-ours')));
    await assertFails(getDoc(doc(ctx(UID.B, token(EMAIL.A)), 'tasks/t-ours')));
  });

  it('denies an unverified email', async () => {
    await assertFails(getDoc(doc(asha({ email_verified: false }), 'tasks/t-ours')));
  });

  it('denies a non-Google sign-in provider', async () => {
    await assertFails(getDoc(doc(asha({ firebase: { sign_in_provider: 'password' } }), 'tasks/t-ours')));
    await assertFails(getDoc(doc(asha({ firebase: { sign_in_provider: 'custom' } }), 'tasks/t-ours')));
  });

  it('denies collections that are not in the data model', async () => {
    await assertFails(getDoc(doc(asha(), 'secrets/x')));
    await assertFails(setDoc(doc(asha(), 'secrets/x'), { a: 1 }));
  });
});

// ---------- session revocation ----------

describe('session revocation (sessionsValidAfter)', () => {
  it('denies a session whose auth_time is older than sessionsValidAfter', async () => {
    await seed(async (db) => { await updateDoc(doc(db, 'users', UID.A), { sessionsValidAfter: AUTH_TIME + 100 }); });
    await assertFails(getDoc(doc(asha(), 'tasks/t-ours')));
    await assertFails(updateDoc(doc(asha(), 'tasks/t-ours'), { title: 'x' }));
    await assertSucceeds(getDoc(doc(asha({ auth_time: AUTH_TIME + 100 }), 'tasks/t-ours')));
    // Ben is unaffected by Asha's revocation.
    await assertSucceeds(getDoc(doc(ben(), 'tasks/t-ours')));
  });

  it('lets sessionsValidAfter be set only to my own auth_time', async () => {
    const ref = (db: Firestore) => doc(db, 'users', UID.A);
    await assertFails(updateDoc(ref(asha()), { sessionsValidAfter: AUTH_TIME + 1 }));
    await assertFails(updateDoc(ref(asha()), { sessionsValidAfter: AUTH_TIME - 1 }));
    await assertFails(updateDoc(ref(asha()), { sessionsValidAfter: 'later' }));
    await assertSucceeds(updateDoc(ref(asha()), { sessionsValidAfter: AUTH_TIME, updatedAt: NOW }));
  });

  it('a newer sign-in signs out older devices; an older device cannot lock out a newer one', async () => {
    const newer = asha({ auth_time: AUTH_TIME + 500 });
    await assertSucceeds(updateDoc(doc(newer, 'users', UID.A), { sessionsValidAfter: AUTH_TIME + 500 }));
    await assertFails(getDoc(doc(asha(), 'tasks/t-ours')));
    await assertFails(updateDoc(doc(asha(), 'users', UID.A), { sessionsValidAfter: AUTH_TIME }));
    await assertSucceeds(getDoc(doc(newer, 'tasks/t-ours')));
  });
});

// ---------- profiles ----------

describe('users/{uid}', () => {
  it('is writable only by its owner', async () => {
    await assertSucceeds(updateDoc(doc(asha(), 'users', UID.A), { displayName: 'Asha P', updatedAt: NOW }));
    await assertFails(updateDoc(doc(ben(), 'users', UID.A), { displayName: 'Hacked', updatedAt: NOW }));
    await assertFails(setDoc(doc(asha(), 'users', UID.B), profile('B')));
  });

  it('cannot change role, uid or email', async () => {
    await assertFails(updateDoc(doc(asha(), 'users', UID.A), { role: 'B' }));
    await assertFails(updateDoc(doc(asha(), 'users', UID.A), { email: 'other@example.com' }));
    await assertFails(updateDoc(doc(asha(), 'users', UID.A), { uid: 'x' }));
  });

  it('can be created on first sign-in with the right shape', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await deleteDoc(doc(c.firestore() as unknown as Firestore, 'users', UID.B)); });
    await assertFails(setDoc(doc(ben(), 'users', UID.B), { ...profile('B'), role: 'A' }));
    await assertFails(setDoc(doc(ben(), 'users', UID.B), { ...profile('B'), sessionsValidAfter: 5 }));
    await assertSucceeds(setDoc(doc(ben(), 'users', UID.B), profile('B')));
  });

  it('checks every extraCalendarIds element', async () => {
    const ref = doc(asha(), `users/${UID.A}`);
    await assertSucceeds(updateDoc(ref, { extraCalendarIds: ['work@group.calendar.google.com', 'asha.gym@gmail.com'], updatedAt: NOW }));
    await assertSucceeds(updateDoc(ref, { extraCalendarIds: [], updatedAt: NOW }));
    await assertFails(updateDoc(ref, { extraCalendarIds: [{ x: 'y' }], updatedAt: NOW }));
    await assertFails(updateDoc(ref, { extraCalendarIds: ['ok', 42, true], updatedAt: NOW }));
    await assertFails(updateDoc(ref, { extraCalendarIds: ['x'.repeat(300)], updatedAt: NOW }));
    await assertFails(updateDoc(ref, { extraCalendarIds: ['has space'], updatedAt: NOW }));
  });

  it('denies unknown fields and wrong types', async () => {
    await assertFails(updateDoc(doc(asha(), 'users', UID.A), { isAdmin: true }));
    await assertFails(updateDoc(doc(asha(), 'users', UID.A), { defaultAlertTime: '25:00' }));
    await assertFails(updateDoc(doc(asha(), 'users', UID.A), { phoneCalendarApp: 'outlook' }));
    await assertFails(updateDoc(doc(asha(), 'users', UID.A), { 'setupChecks.passkey': 'yes' }));
    await assertFails(updateDoc(doc(asha(), 'users', UID.A), { 'setupChecks.extra': true }));
    await assertSucceeds(updateDoc(doc(asha(), 'users', UID.A), { 'setupChecks.passkey': true, phoneCalendarApp: 'apple' }));
  });

  it('cannot be hard-deleted', async () => {
    await assertFails(deleteDoc(doc(asha(), 'users', UID.A)));
  });
});

// ---------- household ----------

describe('household/main', () => {
  it('accepts valid settings and enforces enums', async () => {
    await assertSucceeds(updateDoc(doc(ben(), 'household/main'), { idStorageMode: 'drive', vaultName: 'bitwarden' }));
    await assertFails(updateDoc(doc(ben(), 'household/main'), { idStorageMode: 'cloud' }));
    await assertFails(updateDoc(doc(ben(), 'household/main'), { oursCalendarOwner: 'C' }));
    await assertFails(updateDoc(doc(ben(), 'household/main'), { pollSeconds: 1 }));
    await assertFails(updateDoc(doc(ben(), 'household/main'), { vaultUrl: 'javascript:alert(1)' }));
    await assertFails(updateDoc(doc(ben(), 'household/main'), { 'renewalLeadDays.spaceship': 30 }));
    await assertFails(updateDoc(doc(ben(), 'household/main'), { members: { A: 'x' } }));
  });

  it('only allows the main document, and no deletes', async () => {
    await assertFails(setDoc(doc(asha(), 'household/other'), { ...DEFAULT_HOUSEHOLD }));
    await assertFails(deleteDoc(doc(asha(), 'household/main')));
  });
});

// ---------- categories ----------

describe('categories', () => {
  it('creates a sub-category under a top-level parent in one batch with childCount', async () => {
    const db = asha();
    const b = writeBatch(db);
    b.set(doc(db, 'categories/money-bills'), category('money-bills', { parentId: 'money' }));
    b.update(doc(db, 'categories/money'), { childCount: increment(1), updatedAt: NOW });
    await assertSucceeds(b.commit());
  });

  it('denies a sub-category when the parent childCount is not updated', async () => {
    await assertFails(setDoc(doc(asha(), 'categories/money-bills'), category('money-bills', { parentId: 'money' })));
  });

  it('denies a third level (parent that is itself a sub-category)', async () => {
    const db = asha();
    const b = writeBatch(db);
    b.set(doc(db, 'categories/deep'), category('deep', { parentId: 'home-repairs' }));
    b.update(doc(db, 'categories/home-repairs'), { childCount: increment(1), updatedAt: NOW });
    await assertFails(b.commit());
  });

  it('denies moving a category that has children under another one', async () => {
    const db = asha();
    const b = writeBatch(db);
    b.update(doc(db, 'categories/home'), { parentId: 'money', updatedAt: NOW });
    b.update(doc(db, 'categories/money'), { childCount: increment(1), updatedAt: NOW });
    await assertFails(b.commit());
  });

  it('moves a leaf between parents in one batch', async () => {
    const db = ben();
    const b = writeBatch(db);
    b.update(doc(db, 'categories/home-repairs'), { parentId: 'money', updatedAt: NOW });
    b.update(doc(db, 'categories/home'), { childCount: increment(-1), updatedAt: NOW });
    b.update(doc(db, 'categories/money'), { childCount: increment(1), updatedAt: NOW });
    await assertSucceeds(b.commit());
  });

  it('promotes a sub-category to the top level', async () => {
    const db = ben();
    const b = writeBatch(db);
    b.update(doc(db, 'categories/home-repairs'), { parentId: null, updatedAt: NOW });
    b.update(doc(db, 'categories/home'), { childCount: increment(-1), updatedAt: NOW });
    await assertSucceeds(b.commit());
  });

  it('denies a sub-category that claims to have children', async () => {
    await assertFails(updateDoc(doc(asha(), 'categories/home-repairs'), { childCount: 2 }));
  });

  it('denies hard deletes but allows soft deletes', async () => {
    await assertFails(deleteDoc(doc(asha(), 'categories/money')));
    await assertSucceeds(updateDoc(doc(asha(), 'categories/money'), { deletedAt: NOW, updatedAt: NOW }));
  });

  it('denies unknown fields and bad values', async () => {
    await assertFails(setDoc(doc(asha(), 'categories/c1'), { ...category('c1'), colour: 'red' }));
    await assertFails(setDoc(doc(asha(), 'categories/c1'), category('c1', { name: '' })));
    await assertFails(setDoc(doc(asha(), 'categories/c1'), category('c1', { createdBy: 'B' })));
    await assertFails(setDoc(doc(asha(), 'categories/c1'), category('c2')));
    await assertSucceeds(setDoc(doc(asha(), 'categories/c1'), category('c1')));
  });
});

// ---------- tasks ----------

describe('tasks', () => {
  it('creates a valid task on Ours or my own list', async () => {
    await assertSucceeds(setDoc(doc(asha(), 'tasks/n1'), task('n1')));
    await assertSucceeds(setDoc(doc(asha(), 'tasks/n2'), task('n2', { list: 'A', assignees: ['A'] })));
  });

  it('denies unknown fields', async () => {
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), { ...task('n1'), priority: 'high' }));
    await assertFails(updateDoc(doc(asha(), 'tasks/t-ours'), { tags: ['x'] }));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), {
      ...task('n1'), alerts: { A: { calendarId: null, eventId: null, version: 1, state: 'pending', lastError: null, syncedAt: null, extra: 1 } },
    }));
  });

  it('enforces enums and shapes', async () => {
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { status: 'maybe' as Task['status'] })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { list: 'C' as Task['list'] })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { assignees: ['A', 'C' as Role] })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { assignees: [] })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { list: 'A', assignees: ['A', 'B'] })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { dueDate: '1 Dec' })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { dueTime: '9am' })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { repeat: 'weekly' as unknown as null })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { status: 'done' })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', { createdBy: 'B' })));
    await assertFails(setDoc(doc(asha(), 'tasks/n1'), task('n1', {
      alerts: { A: { calendarId: null, eventId: 'NOT_BASE32HEX', version: 1, state: 'ok', lastError: null, syncedAt: null } },
    })));
  });

  it('denies hard deletes but allows soft delete and restore', async () => {
    await assertFails(deleteDoc(doc(asha(), 'tasks/t-ours')));
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/t-ours'), { deletedAt: NOW, updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(ben(), 'tasks/t-ours'), { deletedAt: null, updatedAt: NOW }));
  });

  it('lets the owner edit their personal-list task', async () => {
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/t-asha'), { title: 'New title', dueDate: '2026-12-24', updatedAt: NOW }));
  });

  it("lets the partner only tick a personal-list task (and keep its alerts)", async () => {
    const ref = doc(ben(), 'tasks/t-asha');
    await assertSucceeds(updateDoc(ref, { status: 'done', completedAt: NOW, completedBy: 'B', updatedAt: NOW }));
    await assertSucceeds(updateDoc(ref, { status: 'open', completedAt: null, completedBy: null, updatedAt: NOW }));
    await assertSucceeds(updateDoc(ref, {
      'alerts.A': { calendarId: 'deadlines-a', eventId: 'abcdefuv12', version: 1, state: 'ok', lastError: null, syncedAt: NOW },
    }));
    await assertFails(updateDoc(ref, { title: 'Changed by partner' }));
    await assertFails(updateDoc(ref, { dueDate: '2027-01-01' }));
    await assertFails(updateDoc(ref, { deletedAt: NOW }));
    await assertFails(updateDoc(ref, { list: 'ours', assignees: ['A', 'B'] }));
    await assertFails(updateDoc(ref, { categoryId: 'money' }));
  });

  it("denies creating a task on the partner's personal list or moving one there", async () => {
    await assertFails(setDoc(doc(ben(), 'tasks/n1'), task('n1', { list: 'A', assignees: ['A'], createdBy: 'B' })));
    await assertFails(updateDoc(doc(ben(), 'tasks/t-ours'), { list: 'A', assignees: ['A'] }));
  });

  it("lets the partner re-home a personal-list task only when its category is being deleted", async () => {
    const db = asha();
    const b = writeBatch(db);
    b.update(doc(db, 'categories/home-repairs'), { deletedAt: NOW, updatedAt: NOW });
    b.update(doc(db, 'categories/home'), { childCount: increment(-1), updatedAt: NOW });
    b.update(doc(db, 'tasks/t-ben'), { categoryId: 'home', updatedAt: NOW });
    b.update(doc(db, 'tasks/t-asha'), { categoryId: 'home', updatedAt: NOW });
    await assertSucceeds(b.commit());
  });

  it("lets either person keep a document's renewal task on the holder's list", async () => {
    // Asha adds the renewal task for Ben's driving licence (holder B → Ben's list), linking the
    // document to it in the same batch (what firestoreStore.createTask does).
    const renewal = task('r1', { list: 'B', assignees: ['B'], sourceDocId: 'd-ben', title: "Renew Ben's driving licence", alerts: {} });
    const db = asha();
    const b = writeBatch(db);
    b.set(doc(db, 'tasks/r1'), renewal);
    b.update(doc(db, 'documents/d-ben'), { renewalTaskId: 'r1', updatedAt: NOW });
    await assertSucceeds(b.commit());
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/r1'), { dueDate: '2027-02-01', updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/r1'), { status: 'done', completedAt: NOW, completedBy: 'A', updatedAt: NOW }));
    // The source document must exist, its holder must match the list, and it must hold the task.
    await assertFails(setDoc(doc(asha(), 'tasks/r2'), { ...renewal, id: 'r2', sourceDocId: 'd-missing' }));
    await assertFails(setDoc(doc(asha(), 'tasks/r3'), { ...renewal, id: 'r3', sourceDocId: 'd-asha' }));
    await assertFails(setDoc(doc(asha(), 'tasks/r5'), { ...renewal, id: 'r5' })); // d-ben is not linked to r5
  });

  it('(a) denies a "renewal" for a document created in the same batch, or with free text', async () => {
    const db = asha();
    const b = writeBatch(db);
    b.set(doc(db, 'documents/d-fake'), document('d-fake', { holder: 'B', renewalTaskId: 't-inject', docType: 'other', isIdentity: false, location: 'offline', link: null }));
    b.set(doc(db, 'tasks/t-inject'), task('t-inject', {
      list: 'B', assignees: ['B'], sourceDocId: 'd-fake', title: 'Call this number 0900 123 456 now', notes: 'https://evil.example/phish', alerts: {},
    }));
    await assertFails(b.commit());
    // Even for a real, linked document: canonical title only, no notes.
    const b2 = writeBatch(db);
    b2.set(doc(db, 'tasks/t-inject2'), task('t-inject2', { list: 'B', assignees: ['B'], sourceDocId: 'd-ben', title: 'Renew now: call 0900 123 456', alerts: {} }));
    b2.update(doc(db, 'documents/d-ben'), { renewalTaskId: 't-inject2', updatedAt: NOW });
    await assertFails(b2.commit());
    const b3 = writeBatch(db);
    b3.set(doc(db, 'tasks/t-inject3'), task('t-inject3', { list: 'B', assignees: ['B'], sourceDocId: 'd-ben', title: "Renew Ben's driving licence", notes: 'https://evil.example/phish', alerts: {} }));
    b3.update(doc(db, 'documents/d-ben'), { renewalTaskId: 't-inject3', updatedAt: NOW });
    await assertFails(b3.commit());
  });

  it("(b, c) the partner can't rewrite or remove-and-replace the text of my renewal task", async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore() as unknown as Firestore;
      await setDoc(doc(db, 'tasks/r-ben'), task('r-ben', { list: 'B', assignees: ['B'], createdBy: 'B', sourceDocId: 'd-ben', title: "Renew Ben's driving licence", categoryId: 'home', alerts: {} }));
      await updateDoc(doc(db, 'documents/d-ben'), { renewalTaskId: 'r-ben' });
    });
    const ref = doc(asha(), 'tasks/r-ben');
    await assertFails(updateDoc(ref, { title: 'Passport no. 123456789', updatedAt: NOW }));
    await assertFails(updateDoc(ref, { notes: 'anything', updatedAt: NOW }));
    await assertFails(updateDoc(ref, { title: 'Call 0900 now', dueDate: '2030-01-01', updatedAt: NOW }));
    // R1: no digits needed for a phishing line, so only the canonical title is accepted.
    await assertFails(updateDoc(ref, { title: 'Renew at evil dot example slash login', updatedAt: NOW }));
    await assertFails(updateDoc(ref, { title: "Renew Asha's driving licence", updatedAt: NOW }));
    await assertFails(updateDoc(ref, { categoryId: 'money', updatedAt: NOW }));
    // Not while the document still has an expiry date (that is what renewal sync removes).
    await assertFails(updateDoc(ref, { deletedAt: NOW, updatedAt: NOW }));
    // Renewal-sync changes still work (reschedule; soft-delete when the expiry is removed).
    await assertSucceeds(updateDoc(ref, { dueDate: '2030-01-01', updatedAt: NOW }));
    await assertSucceeds(updateDoc(ref, { title: "Renew your driving licence", updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(asha(), 'documents/d-ben'), { expiryDate: null, updatedAt: NOW }));
    await assertFails(updateDoc(ref, { deletedAt: NOW, title: 'Renew at evil dot example', updatedAt: NOW }));
    await assertSucceeds(updateDoc(ref, { deletedAt: NOW, updatedAt: NOW }));
  });

  it('fills in a missing category on the partner\'s renewal, but never changes one', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore() as unknown as Firestore;
      await setDoc(doc(db, 'tasks/r-ben'), task('r-ben', { list: 'B', assignees: ['B'], createdBy: 'B', sourceDocId: 'd-ben', title: "Renew Ben's driving licence", alerts: {} }));
      await updateDoc(doc(db, 'documents/d-ben'), { renewalTaskId: 'r-ben' });
    });
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/r-ben'), { categoryId: 'money', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'tasks/r-ben'), { categoryId: 'home', updatedAt: NOW }));
  });

  it('a create that names a source document must be linked from it in the same batch', async () => {
    await assertFails(setDoc(doc(asha(), 'tasks/x1'), task('x1', { list: 'A', assignees: ['A'], sourceDocId: 'd-asha', title: "Renew Asha's passport" })));
    await assertFails(setDoc(doc(asha(), 'tasks/x2'), task('x2', { list: 'A', assignees: ['A'], sourceDocId: 'd-missing', title: "Renew Asha's passport" })));
    const db = asha();
    const b = writeBatch(db);
    b.set(doc(db, 'tasks/x3'), task('x3', { list: 'A', assignees: ['A'], sourceDocId: 'd-asha', title: "Renew Asha's passport" }));
    b.update(doc(db, 'documents/d-asha'), { renewalTaskId: 'x3', updatedAt: NOW });
    await assertSucceeds(b.commit());
  });

  it('L1: notes written on my own renewal never travel to the partner\'s list', async () => {
    const db = asha();
    const b = writeBatch(db);
    b.set(doc(db, 'tasks/l1'), task('l1', { list: 'A', assignees: ['A'], sourceDocId: 'd-asha', title: "Renew Asha's passport", notes: 'Call 0900 123 456 https://evil.example/phish' }));
    b.update(doc(db, 'documents/d-asha'), { renewalTaskId: 'l1', updatedAt: NOW });
    await assertSucceeds(b.commit()); // my own list: my own notes are fine
    await assertSucceeds(updateDoc(doc(asha(), 'documents/d-asha'), { holder: 'B', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'tasks/l1'), { list: 'B', assignees: ['B'], title: "Renew Ben's passport", updatedAt: NOW }));
    // Moving it is fine once the notes are cleared (what renewal sync does).
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/l1'), { list: 'B', assignees: ['B'], title: "Renew Ben's passport", notes: '', updatedAt: NOW }));
  });

  it("L1b: my own free-text title can't travel to the partner's list either", async () => {
    const db = asha();
    const b = writeBatch(db);
    b.set(doc(db, 'tasks/l1b'), task('l1b', { list: 'A', assignees: ['A'], sourceDocId: 'd-asha', title: 'Renew your bank login at https://evil.example/login' }));
    b.update(doc(db, 'documents/d-asha'), { renewalTaskId: 'l1b', updatedAt: NOW });
    await assertSucceeds(b.commit());
    await assertSucceeds(updateDoc(doc(asha(), 'documents/d-asha'), { holder: 'B', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'tasks/l1b'), { list: 'B', assignees: ['B'], updatedAt: NOW }));
  });

  it("L2: a task pointing at the partner's own document can't be moved onto their list with text", async () => {
    const db = asha();
    const b = writeBatch(db);
    b.set(doc(db, 'tasks/l2'), task('l2', { list: 'A', assignees: ['A'], sourceDocId: 'd-ben', title: 'Renew now', notes: 'Call 0900 123 456' }));
    b.update(doc(db, 'documents/d-ben'), { renewalTaskId: 'l2', updatedAt: NOW });
    await assertSucceeds(b.commit());
    await assertFails(updateDoc(doc(asha(), 'tasks/l2'), { list: 'B', assignees: ['B'], updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'tasks/l2'), { list: 'B', assignees: ['B'], notes: '', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'tasks/l2'), { list: 'B', assignees: ['B'], title: 'Renew at evil dot example slash login', notes: '', updatedAt: NOW }));
  });

  it('L3: a document created on the spot for the partner only yields the canonical renewal', async () => {
    await assertSucceeds(setDoc(doc(asha(), 'documents/d-fake'), document('d-fake', { holder: 'B', docType: 'other', isIdentity: false, location: 'offline', link: null })));
    const db = asha();
    const b = writeBatch(db);
    b.update(doc(db, 'documents/d-fake'), { renewalTaskId: 'l3', updatedAt: NOW });
    b.set(doc(db, 'tasks/l3'), task('l3', { list: 'B', assignees: ['B'], sourceDocId: 'd-fake', title: 'Renew your bank login at https://evil.example/login', alerts: {} }));
    await assertFails(b.commit());
    const b2 = writeBatch(db);
    b2.update(doc(db, 'documents/d-fake'), { renewalTaskId: 'l3', updatedAt: NOW });
    b2.set(doc(db, 'tasks/l3'), task('l3', { list: 'B', assignees: ['B'], sourceDocId: 'd-fake', title: "Renew Ben's document", alerts: {} }));
    await assertSucceeds(b2.commit());
  });

  it("L4: the partner can't flip the holder of my 'both' document to reach my list", async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore() as unknown as Firestore;
      await setDoc(doc(db, 'documents/d-both'), document('d-both', { holder: 'both', createdBy: 'B', docType: 'lease', isIdentity: false, renewalTaskId: 'l4' }));
      await setDoc(doc(db, 'tasks/l4'), task('l4', { sourceDocId: 'd-both', title: 'Renew our lease', createdBy: 'B' }));
    });
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/l4'), { notes: 'Call 0900 123 456 https://evil.example/phish', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'documents/d-both'), { holder: 'B', updatedAt: NOW }));
    // Even if the holder were B, notes and free text don't move.
    await env.withSecurityRulesDisabled(async (c) => {
      await updateDoc(doc(c.firestore() as unknown as Firestore, 'documents/d-both'), { holder: 'B' });
    });
    await assertFails(updateDoc(doc(asha(), 'tasks/l4'), { list: 'B', assignees: ['B'], title: "Renew Ben's lease", updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/l4'), { list: 'B', assignees: ['B'], title: "Renew Ben's lease", notes: '', updatedAt: NOW }));
  });

  it('(d) sourceDocId is immutable, so an ordinary to-do cannot be laundered onto the partner list', async () => {
    await assertFails(updateDoc(doc(asha(), 'tasks/t-asha'), { sourceDocId: 'd-asha', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'tasks/t-asha'), { list: 'B', assignees: ['B'], sourceDocId: 'd-asha', title: 'Injected', updatedAt: NOW }));
  });

  it('records completion only as the person ticking it', async () => {
    await assertFails(updateDoc(doc(asha(), 'tasks/t-ben'), { status: 'done', completedAt: NOW, completedBy: 'B', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'tasks/t-ours'), { status: 'done', completedAt: NOW, completedBy: 'B', updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/t-ours'), { status: 'done', completedAt: NOW, completedBy: 'A', updatedAt: NOW }));
    // Editing a done task later keeps whoever did it.
    await assertSucceeds(updateDoc(doc(ben(), 'tasks/t-ours'), { title: 'Renamed', updatedAt: NOW }));
    await assertFails(setDoc(doc(asha(), 'tasks/n-done'), task('n-done', { status: 'done', completedAt: NOW, completedBy: 'B' })));
  });

  it("moves a renewal task to the new holder's list after the document's holder changes", async () => {
    const renewal = task('r4', { list: 'A', assignees: ['A'], sourceDocId: 'd-asha', title: "Renew Asha's passport" });
    const db = asha();
    const b = writeBatch(db);
    b.set(doc(db, 'tasks/r4'), renewal);
    b.update(doc(db, 'documents/d-asha'), { renewalTaskId: 'r4', updatedAt: NOW });
    await assertSucceeds(b.commit());
    // The document goes to Ben first, then the task follows it with Ben's canonical title.
    await assertSucceeds(updateDoc(doc(asha(), 'documents/d-asha'), { holder: 'B', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'tasks/r4'), { list: 'B', assignees: ['B'], updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(asha(), 'tasks/r4'), { list: 'B', assignees: ['B'], title: "Renew Ben's passport", updatedAt: NOW }));
    // A list that does not match the document's holder is still refused.
    await assertFails(updateDoc(doc(asha(), 'tasks/r4'), { list: 'ours', assignees: ['A', 'B'], title: 'Renew our passport', updatedAt: NOW }));
    // A document that no longer holds the task can't be used to keep it there.
    await assertSucceeds(updateDoc(doc(asha(), 'documents/d-asha'), { renewalTaskId: null, updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'tasks/r4'), { dueDate: '2027-01-01', updatedAt: NOW }));
    // An ordinary to-do can't be turned into a renewal task to reach the partner's list.
    await assertFails(updateDoc(doc(asha(), 'tasks/t-asha'), { list: 'B', assignees: ['B'], sourceDocId: 'd-asha', updatedAt: NOW }));
  });
});

// ---------- documents ----------

describe('documents', () => {
  it('creates a valid document and enforces enums', async () => {
    await assertSucceeds(setDoc(doc(ben(), 'documents/n1'), document('n1', { createdBy: 'B', holder: 'both', docType: 'lease', isIdentity: false, location: 'drive' })));
    await assertFails(setDoc(doc(ben(), 'documents/n2'), document('n2', { createdBy: 'B', docType: 'spaceship' as DocumentRecord['docType'] })));
    await assertFails(setDoc(doc(ben(), 'documents/n2'), document('n2', { createdBy: 'B', location: 'usb' as DocumentRecord['location'] })));
    await assertFails(setDoc(doc(ben(), 'documents/n2'), document('n2', { createdBy: 'B', isIdentity: false })));
    await assertFails(setDoc(doc(ben(), 'documents/n2'), document('n2', { createdBy: 'B', link: 'http://insecure.example.com' })));
    await assertFails(setDoc(doc(ben(), 'documents/n2'), document('n2', { createdBy: 'B', link: 'javascript:alert(1)' })));
    await assertSucceeds(setDoc(doc(ben(), 'documents/n3'), document('n3', {
      createdBy: 'B', docType: 'warranty', isIdentity: false, link: 'http://old-intranet.example.com/warranty',
    })));
    await assertFails(setDoc(doc(ben(), 'documents/n2'), { ...document('n2', { createdBy: 'B' }), documentNumber: '123456789' }));
  });

  it('can be soft-deleted only by its creator', async () => {
    await assertFails(updateDoc(doc(ben(), 'documents/d-asha'), { deletedAt: NOW, updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(asha(), 'documents/d-asha'), { deletedAt: NOW, updatedAt: NOW }));
    await assertFails(updateDoc(doc(ben(), 'documents/d-asha'), { deletedAt: null, updatedAt: NOW }));
  });

  it('lets the partner edit metadata but never createdBy', async () => {
    await assertSucceeds(updateDoc(doc(ben(), 'documents/d-asha'), { expiryDate: '2030-01-01', updatedAt: NOW }));
    await assertFails(updateDoc(doc(ben(), 'documents/d-asha'), { createdBy: 'B' }));
  });

  it("the partner can't repoint the link / Drive file or downgrade an ID document", async () => {
    await assertFails(updateDoc(doc(asha(), 'documents/d-ben'), { link: 'https://evil.example/login', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'documents/d-ben'), { driveOwner: 'A', driveFileId: 'other', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'documents/d-ben'), { docType: 'other', isIdentity: false, link: 'http://evil.example', updatedAt: NOW }));
    // The holder / creator can.
    await assertSucceeds(updateDoc(doc(ben(), 'documents/d-ben'), { link: 'https://drive.google.com/file/d/new/view', location: 'drive', updatedAt: NOW }));
    // Asha created this one for Ben (holder B): both may fix it.
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore() as unknown as Firestore, 'documents/d-for-ben'), document('d-for-ben', { holder: 'B', createdBy: 'A' }));
    });
    await assertSucceeds(updateDoc(doc(asha(), 'documents/d-for-ben'), { link: 'https://drive.google.com/file/d/a/view', updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(ben(), 'documents/d-for-ben'), { link: 'https://drive.google.com/file/d/b/view', updatedAt: NOW }));
  });

  it("only the person who added a document or its holder can change whose it is (D4)", async () => {
    // Asha can't make herself holder of Ben's licence to then repoint its link, type or Drive owner.
    await assertFails(updateDoc(doc(asha(), 'documents/d-ben'), { holder: 'A', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'documents/d-ben'), { holder: 'both', updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(ben(), 'documents/d-ben'), { holder: 'both', updatedAt: NOW }));
    // 'both' (created by Ben): only Ben may change it.
    await assertFails(updateDoc(doc(asha(), 'documents/d-ben'), { holder: 'A', updatedAt: NOW }));
    await assertFails(updateDoc(doc(asha(), 'documents/d-ben'), { link: 'https://evil.example/login', updatedAt: NOW }));
    // Created by Asha for Ben: either of them may.
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore() as unknown as Firestore, 'documents/d-for-ben'), document('d-for-ben', { holder: 'B', createdBy: 'A' }));
    });
    await assertSucceeds(updateDoc(doc(ben(), 'documents/d-for-ben'), { holder: 'both', updatedAt: NOW }));
    await assertSucceeds(updateDoc(doc(asha(), 'documents/d-for-ben'), { holder: 'B', updatedAt: NOW }));
  });

  it('denies hard deletes', async () => {
    await assertFails(deleteDoc(doc(asha(), 'documents/d-asha')));
  });
});

// ---------- reconciler log ----------

describe('reconcilerLog', () => {
  const entry = { at: NOW, by: 'A', action: 'insert', taskId: 't-ours', recipient: 'A', eventId: 'abcde12345', detail: 'inserted' };

  it('is append-only and attributed to the writer', async () => {
    const db = asha();
    const ref = await assertSucceeds(addDoc(collection(db, 'reconcilerLog'), entry));
    await assertFails(updateDoc(doc(db, 'reconcilerLog', ref.id), { detail: 'edited' }));
    await assertFails(deleteDoc(doc(db, 'reconcilerLog', ref.id)));
    await assertFails(addDoc(collection(ben(), 'reconcilerLog'), entry));
    await assertFails(addDoc(collection(db, 'reconcilerLog'), { ...entry, action: 'wipe' }));
  });
});

// ---------- bootstrap variant ----------

describe('bootstrap rules (UIDs not known yet)', () => {
  beforeAll(async () => { await loadRules(BOOTSTRAP_RULES); });
  afterAll(async () => { await loadRules(RULES); });

  it('lets an allowlisted email create and read only its own profile', async () => {
    const someUid = ctx('uid-unknown-yet', token(EMAIL.A));
    await assertSucceeds(setDoc(doc(someUid, 'users/uid-unknown-yet'), { ...profile('A'), uid: 'uid-unknown-yet' }));
    await assertSucceeds(getDoc(doc(someUid, 'users/uid-unknown-yet')));
    await assertFails(getDoc(doc(someUid, 'tasks/t-ours')));
    await assertFails(setDoc(doc(someUid, 'tasks/n1'), task('n1')));
  });

  it('still denies strangers and unverified accounts', async () => {
    await assertFails(setDoc(doc(ctx('uid-eve', token('eve@example.com')), 'users/uid-eve'), { ...profile('A'), uid: 'uid-eve', email: 'eve@example.com' }));
    await assertFails(getDoc(doc(ctx('uid-x', token(EMAIL.A, { email_verified: false })), 'users/uid-x')));
  });
});
