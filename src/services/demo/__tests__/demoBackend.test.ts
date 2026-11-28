import { describe, expect, it, vi } from 'vitest';
import type { Backend, SnapshotMeta, Unsub } from '../../backend';
import type { CalEvent, Category, DocumentRecord, Household, Role, Task, UserProfile } from '../../../domain/types';
import { createDemoBackend, DEMO_STORAGE_KEY } from '../demoBackend';
import { DEMO_CALENDARS, DEMO_FOLDERS } from '../seed';
import { GoogleApiError, classifyGoogleError } from '../../google/errors';
import { createReconciler } from '../../reconciler';
import { createBackend } from '../../createBackend';
import { parseConfig } from '../../../config';
import { calendarWindow, todayISO } from '../../../domain/time';
import { mergeEvents } from '../../../domain/calendarMerge';
import { starterCategoryId, starterCategorySeed } from '../../../domain/categories';
import { tickPatch } from '../../../domain/tasks';

const NOW = new Date('2026-11-28T09:00:00.000Z');
const TODAY = todayISO('Europe/London', NOW);
const WINDOW = calendarWindow(NOW);

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, v); }
}

function make(storage: Storage | null = null): Backend {
  return createDemoBackend({ storage, latencyMs: 0, now: () => NOW });
}

/** Latest value from a watch* call (latency 0 → the first snapshot is synchronous). */
function snap<T>(watch: (cb: (v: T) => void) => Unsub): T {
  let value: T | undefined;
  const unsub = watch((v) => { value = v; });
  unsub();
  if (value === undefined) throw new Error('no snapshot');
  return value;
}
const tasksOf = (b: Backend) => snap<Task[]>((cb) => b.store.watchTasks((t) => cb(t)));
const docsOf = (b: Backend) => snap<DocumentRecord[]>((cb) => b.store.watchDocuments(cb));
const catsOf = (b: Backend) => snap<Category[]>((cb) => b.store.watchCategories(cb));
const profilesOf = (b: Backend) => snap<Partial<Record<Role, UserProfile>>>((cb) => b.store.watchProfiles(cb));
const householdOf = (b: Backend) => snap<Household | null>((cb) => b.store.watchHousehold(cb));

async function connectCalendar(b: Backend) {
  await b.tokens.getToken('calendar', { interactive: true });
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected a rejection');
}

describe('demo seed', () => {
  it('signs in as Asha with both profiles, the household and the starter categories', () => {
    const b = make();
    expect(b.mode).toBe('demo');
    expect(b.auth.current()).toMatchObject({ role: 'A', email: 'asha@example.com' });
    const p = profilesOf(b);
    expect(p.A?.displayName).toBe('Asha');
    expect(p.B?.displayName).toBe('Ben');
    expect(p.A?.deadlinesCalendarId).toBe(DEMO_CALENDARS.deadlinesA);
    expect(p.B?.deadlinesCalendarId).toBe(DEMO_CALENDARS.deadlinesB);
    expect(householdOf(b)?.oursCalendarId).toBe(DEMO_CALENDARS.ours);
    expect(catsOf(b).map((c) => c.id).sort()).toEqual(starterCategorySeed(NOW.toISOString(), 'A').map((c) => c.id).sort());
  });

  it('has to-dos that are overdue, due today, next week, undated, done and shared', () => {
    const tasks = tasksOf(make());
    expect(tasks.length).toBeGreaterThanOrEqual(12);
    const open = tasks.filter((t) => t.status === 'open');
    expect(open.some((t) => t.dueDate != null && t.dueDate < TODAY)).toBe(true);
    expect(open.some((t) => t.dueDate === TODAY)).toBe(true);
    expect(open.some((t) => t.dueDate != null && t.dueDate > TODAY)).toBe(true);
    expect(open.some((t) => t.dueDate == null)).toBe(true);
    expect(tasks.filter((t) => t.status === 'done').length).toBeGreaterThanOrEqual(2);
    expect(tasks.some((t) => t.list === 'ours' && t.assignees.length === 2)).toBe(true);
    expect(new Set(tasks.map((t) => t.list))).toEqual(new Set(['A', 'B', 'ours']));
    // Personal lists only ever have their owner as assignee.
    for (const t of tasks) if (t.list !== 'ours') expect(t.assignees).toEqual([t.list]);
    // Dated open tasks start with pending alerts for the app's reconciler.
    for (const t of open.filter((x) => x.dueDate)) for (const r of t.assignees) expect(t.alerts[r]?.state).toBe('pending');
  });

  it('has four documents, each with exactly one linked renewal to-do', () => {
    const b = make();
    const docs = docsOf(b);
    const tasks = tasksOf(b);
    expect(docs.map((d) => d.docType).sort()).toEqual(['drivingLicence', 'insurance', 'lease', 'passport']);
    for (const d of docs) {
      const renewals = tasks.filter((t) => t.sourceDocId === d.id);
      expect(renewals).toHaveLength(1);
      expect(d.renewalTaskId).toBe(renewals[0]?.id);
      expect(renewals[0]?.categoryId).toBe(starterCategoryId('Admin', 'Documents'));
    }
    const passport = docs.find((d) => d.docType === 'passport');
    expect(passport).toMatchObject({ holder: 'A', location: 'drive', isIdentity: true, driveOwner: 'A' });
    expect(docs.find((d) => d.docType === 'drivingLicence')).toMatchObject({ holder: 'B', location: 'drive', driveOwner: 'B' });
    expect(docs.find((d) => d.docType === 'lease')).toMatchObject({ location: 'drive', driveOwner: 'A' });
    expect(docs.find((d) => d.docType === 'insurance')).toMatchObject({ location: 'drive', driveOwner: 'B' });
    expect(tasks.find((t) => t.sourceDocId === passport?.id)?.title).toBe("Renew Asha's passport");
  });
});

describe('demo tokens', () => {
  it('has no token until an interactive grant, then notifies', async () => {
    const b = make();
    expect(b.tokens.hasToken('calendar')).toBe(false);
    const e = await rejection(b.tokens.getToken('calendar', { interactive: false }));
    expect(classifyGoogleError(e)).toBe('auth');
    expect(classifyGoogleError(await rejection(b.calendar.listEvents(DEMO_CALENDARS.A, 'A', WINDOW.timeMin, WINDOW.timeMax)))).toBe('auth');
    const changed = vi.fn();
    b.tokens.onChange(changed);
    await connectCalendar(b);
    expect(b.tokens.hasToken('calendar')).toBe(true);
    expect(b.tokens.hasToken('drive')).toBe(false);
    expect(changed).toHaveBeenCalled();
    expect(b.tokens.grantedScopes()).toEqual(expect.arrayContaining(['https://www.googleapis.com/auth/calendar.events']));
    await b.tokens.disconnect();
    expect(b.tokens.hasToken('calendar')).toBe(false);
  });
});

describe('demo calendar', () => {
  it('lists calendars with access per viewer', async () => {
    const b = make();
    await connectCalendar(b);
    const list = await b.calendar.listCalendars();
    const byId = new Map(list.map((c) => [c.id, c]));
    expect(byId.get(DEMO_CALENDARS.A)).toMatchObject({ accessRole: 'owner', primary: true });
    expect(byId.get(DEMO_CALENDARS.B)).toMatchObject({ accessRole: 'reader', primary: false });
    expect(byId.get(DEMO_CALENDARS.ours)?.accessRole).toBe('owner');
    expect(byId.get(DEMO_CALENDARS.deadlinesB)).toMatchObject({ accessRole: 'writer', defaultReminders: [] });
    expect(byId.get(DEMO_CALENDARS.deadlinesA)?.defaultReminders.length).toBeGreaterThan(0);
  });

  it('expands the weekly series like singleEvents=true, with one flagged instance', async () => {
    const b = make();
    await connectCalendar(b);
    const events = await b.calendar.listEvents(DEMO_CALENDARS.A, 'A', WINDOW.timeMin, WINDOW.timeMax);
    const yoga = events.filter((e) => e.summary === 'Yoga class');
    expect(yoga.length).toBeGreaterThan(4);
    expect(new Set(yoga.map((e) => e.recurringEventId)).size).toBe(1);
    expect(yoga.every((e) => e.originalStartTime != null && e.id.startsWith(`${e.recurringEventId}_`))).toBe(true);
    expect(yoga.filter((e) => e.showOnShared === '1')).toHaveLength(1);
    const parent = await b.calendar.getEvent(DEMO_CALENDARS.A, yoga[0]!.recurringEventId!, 'A');
    expect(parent?.showOnShared).toBeNull();
    // Sorted by start, all inside the window.
    const starts = events.map((e) => Date.parse(e.start.dateTime ?? `${e.start.date}T00:00:00Z`));
    expect([...starts].sort((x, y) => x - y)).toEqual(starts);
  });

  it('has ~15 events over the next two weeks across Asha, Ben and Ours', async () => {
    const b = make();
    await connectCalendar(b);
    const twoWeeks = new Date(NOW.getTime() + 14 * 86_400_000).toISOString();
    const all: CalEvent[] = [];
    for (const [id, source] of [[DEMO_CALENDARS.A, 'A'], [DEMO_CALENDARS.aWork, 'A'], [DEMO_CALENDARS.B, 'B'], [DEMO_CALENDARS.ours, 'ours']] as const) {
      all.push(...await b.calendar.listEvents(id, source, NOW.toISOString(), twoWeeks));
    }
    expect(all.length).toBeGreaterThanOrEqual(15);
    expect(new Set(all.map((e) => e.source))).toEqual(new Set(['A', 'B', 'ours']));
    expect(await b.calendar.listEvents(DEMO_CALENDARS.deadlinesA, 'deadlinesA', WINDOW.timeMin, WINDOW.timeMax)).toEqual([]);
  });

  it('has the joint invitation on both primaries, merged into one row for both people', async () => {
    const b = make();
    await connectCalendar(b);
    const a = await b.calendar.listEvents(DEMO_CALENDARS.A, 'A', WINDOW.timeMin, WINDOW.timeMax);
    const bb = await b.calendar.listEvents(DEMO_CALENDARS.B, 'B', WINDOW.timeMin, WINDOW.timeMax);
    const onA = a.find((e) => e.summary === "Dinner at Mum's");
    const onB = bb.find((e) => e.summary === "Dinner at Mum's");
    expect(onA && onB).toBeTruthy();
    expect(onA?.iCalUID).toBe(onB?.iCalUID);
    expect(onA?.organizerSelf).toBe(true);
    expect(onB?.organizerSelf).toBe(false);
    expect(onB?.selfResponse).toBe('accepted');
    expect(bb.find((e) => e.summary === 'Alumni drinks')?.selfResponse).toBe('declined');
    const merged = mergeEvents({ A: a, B: bb }, { parentFlags: new Map(), timeZone: 'Europe/London' });
    const rows = merged.filter((m) => m.event.summary === "Dinner at Mum's");
    expect(rows).toHaveLength(1);
    expect([...rows[0]!.people].sort()).toEqual(['A', 'B']);
  });

  it("hides the details of Ben's private event from Asha, but not from Ben", async () => {
    const b = make();
    await connectCalendar(b);
    const forAsha = await b.calendar.listEvents(DEMO_CALENDARS.B, 'B', WINDOW.timeMin, WINDOW.timeMax);
    const hidden = forAsha.filter((e) => e.isPrivateHidden);
    expect(hidden).toHaveLength(1);
    expect(hidden[0]?.summary).toBe('');
    expect(forAsha.some((e) => e.summary === 'Therapy session')).toBe(false);
    b.demo!.viewAs('B');
    await connectCalendar(b);
    const forBen = await b.calendar.listEvents(DEMO_CALENDARS.B, 'B', WINDOW.timeMin, WINDOW.timeMax);
    expect(forBen.find((e) => e.id === hidden[0]?.id)).toMatchObject({ summary: 'Therapy session', isPrivateHidden: false });
  });

  it('refuses duplicate ids with 409 and keeps cancelled tombstones, like Google', async () => {
    const b = make();
    await connectCalendar(b);
    const body = {
      id: 'abcdefuv0123', summary: 'Due: test', start: { dateTime: '2026-12-01T09:00:00Z', timeZone: 'Europe/London' },
      end: { dateTime: '2026-12-01T09:15:00Z', timeZone: 'Europe/London' }, extendedProperties: { private: { hdKind: 'deadline', hdTaskId: 't1', hdFor: 'A' } },
    };
    await expect(b.calendar.insertEvent(DEMO_CALENDARS.deadlinesA, body)).resolves.toEqual({ id: 'abcdefuv0123' });
    const dup = await rejection(b.calendar.insertEvent(DEMO_CALENDARS.deadlinesA, body));
    expect(dup).toBeInstanceOf(GoogleApiError);
    expect((dup as GoogleApiError).status).toBe(409);
    expect(await b.calendar.listByPrivateProperty(DEMO_CALENDARS.deadlinesA, 'deadlinesA', 'hdKind', 'deadline')).toHaveLength(1);

    await b.calendar.deleteEvent(DEMO_CALENDARS.deadlinesA, 'abcdefuv0123');
    expect((await b.calendar.getEvent(DEMO_CALENDARS.deadlinesA, 'abcdefuv0123', 'deadlinesA'))?.status).toBe('cancelled');
    await expect(b.calendar.deleteEvent(DEMO_CALENDARS.deadlinesA, 'abcdefuv0123')).resolves.toBeUndefined();
    expect(await b.calendar.listByPrivateProperty(DEMO_CALENDARS.deadlinesA, 'deadlinesA', 'hdKind', 'deadline')).toHaveLength(0);
    expect(await b.calendar.listEvents(DEMO_CALENDARS.deadlinesA, 'deadlinesA', WINDOW.timeMin, WINDOW.timeMax)).toHaveLength(0);
    // A deleted id is never reused.
    expect(((await rejection(b.calendar.insertEvent(DEMO_CALENDARS.deadlinesA, body))) as GoogleApiError).status).toBe(409);
    // Unknown events: getEvent null, writes 404.
    expect(await b.calendar.getEvent(DEMO_CALENDARS.deadlinesA, 'nope12345', 'deadlinesA')).toBeNull();
    expect(((await rejection(b.calendar.patchEvent(DEMO_CALENDARS.deadlinesA, 'nope12345', {}))) as GoogleApiError).status).toBe(404);
  });

  it("refuses writes to the partner's primary calendar", async () => {
    const b = make();
    await connectCalendar(b);
    const [ev] = await b.calendar.listEvents(DEMO_CALENDARS.B, 'B', WINDOW.timeMin, WINDOW.timeMax);
    const e = await rejection(b.calendar.patchEvent(DEMO_CALENDARS.B, ev!.id, { summary: 'x' }));
    expect((e as GoogleApiError).status).toBe(403);
  });

  it('sets the share flag on one instance, the whole series, and moves a single event to Ours', async () => {
    const b = make();
    await connectCalendar(b);
    const list = () => b.calendar.listEvents(DEMO_CALENDARS.A, 'A', WINDOW.timeMin, WINDOW.timeMax);
    const yoga = (await list()).filter((e) => e.summary === 'Yoga class' && e.showOnShared == null);
    const inst = yoga[1]!;
    await b.calendar.patchEvent(DEMO_CALENDARS.A, inst.id, { extendedProperties: { private: { showOnShared: '0' } } });
    expect((await list()).find((e) => e.id === inst.id)?.showOnShared).toBe('0');
    await b.calendar.patchEvent(DEMO_CALENDARS.A, inst.recurringEventId!, { extendedProperties: { private: { showOnShared: '1' } } });
    expect((await b.calendar.getEvent(DEMO_CALENDARS.A, inst.recurringEventId!, 'A'))?.showOnShared).toBe('1');
    // The instance's own '0' still wins over the series.
    expect((await list()).find((e) => e.id === inst.id)?.showOnShared).toBe('0');

    const dentist = (await list()).find((e) => e.summary === 'Dentist check-up')!;
    expect(((await rejection(b.calendar.moveEvent(DEMO_CALENDARS.A, inst.id, DEMO_CALENDARS.ours))) as GoogleApiError).status).toBe(400);
    await b.calendar.moveEvent(DEMO_CALENDARS.A, dentist.id, DEMO_CALENDARS.ours);
    expect((await list()).some((e) => e.id === dentist.id)).toBe(false);
    const ours = await b.calendar.listEvents(DEMO_CALENDARS.ours, 'ours', WINDOW.timeMin, WINDOW.timeMax);
    expect(ours.find((e) => e.id === dentist.id)).toMatchObject({ summary: 'Dentist check-up', organizerSelf: true });
  });

  it('answers whoAmI with the viewed person', async () => {
    const b = make();
    await expect(b.calendar.whoAmI()).rejects.toBeInstanceOf(GoogleApiError);
    await connectCalendar(b);
    await expect(b.calendar.whoAmI()).resolves.toMatchObject({ email: 'asha@example.com' });
    b.demo!.viewAs('B');
    await connectCalendar(b);
    await expect(b.calendar.whoAmI()).resolves.toMatchObject({ email: 'ben@example.com' });
  });
});

describe('demo calendar + the real reconciler', () => {
  it('creates one alert event per assignee on their Deadlines calendar, is idempotent, and cleans up done tasks', async () => {
    const b = make();
    await connectCalendar(b);
    const reconciler = createReconciler({
      store: b.store, calendar: b.calendar, tokens: b.tokens, me: () => 'A',
      getProfiles: () => profilesOf(b), getHousehold: () => householdOf(b), appUrl: 'https://duo.example', now: () => NOW,
    });
    const first = await reconciler.run(tasksOf(b));
    expect(first.errors).toEqual([]);
    const wanted = (r: Role) => tasksOf(b).filter((t) => t.status === 'open' && t.dueDate && t.assignees.includes(r));
    const alertsFor = (r: Role) => b.calendar.listByPrivateProperty(r === 'A' ? DEMO_CALENDARS.deadlinesA : DEMO_CALENDARS.deadlinesB, r === 'A' ? 'deadlinesA' : 'deadlinesB', 'hdKind', 'deadline');
    expect(first.inserted).toBe(wanted('A').length + wanted('B').length);
    expect((await alertsFor('A')).length).toBe(wanted('A').length);
    expect((await alertsFor('B')).length).toBe(wanted('B').length);
    expect((await alertsFor('B')).every((e) => e.hdFor === 'B')).toBe(true);
    for (const t of wanted('A')) expect(t.alerts.A?.state).toBe('ok');

    const second = await reconciler.run(tasksOf(b));
    expect(second).toMatchObject({ inserted: 0, patched: 0, deleted: 0, errors: [] });

    const boiler = tasksOf(b).find((t) => t.id === 'demo-task-boiler')!;
    await b.store.updateTask(boiler.id, tickPatch(true, 'A', NOW));
    const third = await reconciler.run(tasksOf(b));
    expect(third.deleted).toBe(2);
    expect((await alertsFor('A')).some((e) => e.hdTaskId === boiler.id)).toBe(false);
  });
});

describe('demo store', () => {
  it("keeps the partner's personal list read-only except ticking", async () => {
    const b = make();
    const gp = tasksOf(b).find((t) => t.id === 'demo-task-gp')!;
    expect(gp.list).toBe('B');
    expect(await rejection(b.store.updateTask(gp.id, { title: 'Changed by Asha' }))).toMatchObject({ code: 'permission-denied' });
    expect(await rejection(b.store.softDeleteTask(gp.id))).toMatchObject({ code: 'permission-denied' });
    await b.store.updateTask(gp.id, tickPatch(true, 'A', NOW));
    expect(tasksOf(b).find((t) => t.id === gp.id)).toMatchObject({ status: 'done', completedBy: 'A' });
    expect(await rejection(b.store.createTask({
      title: 'For Ben', notes: '', list: 'B', assignees: ['B'], categoryId: null, dueDate: null, dueTime: null, timeZone: 'Europe/London', sourceDocId: null,
    }))).toMatchObject({ code: 'permission-denied' });
  });

  it('creates tasks with initial alerts, append sortOrder and the session role', async () => {
    const b = make();
    const before = tasksOf(b);
    const t = await b.store.createTask({
      title: '  Water the plants ', notes: '', list: 'ours', assignees: ['B', 'A'], categoryId: null, dueDate: TODAY, dueTime: '18:00', timeZone: 'Europe/London', sourceDocId: null,
    });
    expect(t).toMatchObject({ title: 'Water the plants', status: 'open', createdBy: 'A', assignees: ['A', 'B'], repeat: null, deletedAt: null });
    expect(t.alerts.A?.state).toBe('pending');
    expect(t.alerts.B?.state).toBe('pending');
    expect(t.sortOrder).toBeGreaterThan(Math.max(...before.map((x) => x.sortOrder)));
    await b.store.softDeleteTask(t.id);
    expect(tasksOf(b).some((x) => x.id === t.id)).toBe(false);
    expect(snap<Task[]>((cb) => b.store.watchRecentlyDeleted(cb)).some((x) => x.id === t.id)).toBe(true);
    expect((await b.store.getTaskFromServer(t.id))?.deletedAt).not.toBeNull();
    await b.store.restoreTask(t.id);
    expect(tasksOf(b).some((x) => x.id === t.id)).toBe(true);
  });

  it('reports snapshot meta as server data', () => {
    const b = make();
    const meta = snap<SnapshotMeta>((cb) => b.store.watchTasks((_t, m) => cb(m)));
    expect(meta).toEqual({ fromCache: false, hasPendingWrites: false });
  });

  it('lets only the creator remove a document', async () => {
    const b = make();
    expect(await rejection(b.store.softDeleteDocument('demo-doc-licence'))).toMatchObject({ code: 'permission-denied' });
    await b.store.updateDocument('demo-doc-licence', { expiryDate: '2030-01-01' });
    await b.store.softDeleteDocument('demo-doc-passport');
    expect(docsOf(b).map((d) => d.id)).not.toContain('demo-doc-passport');
  });

  it('keeps childCount through create, move and delete, and refuses a third level', async () => {
    const b = make();
    const count = (id: string) => catsOf(b).find((c) => c.id === id)?.childCount;
    const money = starterCategoryId('Money');
    const home = starterCategoryId('Home');
    const repairs = starterCategoryId('Home', 'Repairs');
    const id = await b.store.createCategory({ name: 'Pensions', emoji: null, parentId: money });
    expect(count(money)).toBe(4);
    expect(await rejection(b.store.createCategory({ name: 'Deep', emoji: null, parentId: repairs }))).toMatchObject({ code: 'failed-precondition' });
    await b.store.moveCategory(id, home);
    expect([count(money), count(home)]).toEqual([3, 4]);
    // Ben deletes Repairs: its to-dos (one on Asha's personal list) move to Home in the same batch.
    b.demo!.viewAs('B');
    await b.store.deleteCategory(repairs, { moveTasksTo: home, promoteChildren: true });
    expect(count(home)).toBe(3);
    expect(catsOf(b).some((c) => c.id === repairs)).toBe(false);
    expect(tasksOf(b).filter((t) => t.categoryId === repairs)).toEqual([]);
    expect(tasksOf(b).find((t) => t.id === 'demo-task-shelf')?.categoryId).toBe(home);
    // Deleting a parent promotes its children to the top level.
    await b.store.deleteCategory(home, { moveTasksTo: null, promoteChildren: true });
    expect(catsOf(b).filter((c) => c.id.startsWith('starter-home-')).every((c) => c.parentId == null)).toBe(true);
  });

  it('signOutOtherDevices sets sessionsValidAfter to my own auth time', async () => {
    const b = make();
    await b.store.signOutOtherDevices();
    expect(profilesOf(b).A?.sessionsValidAfter).toBe(b.auth.current()?.authTime);
    expect(profilesOf(b).B?.sessionsValidAfter).toBe(0);
  });

  it('refuses writes when signed out', async () => {
    const b = make();
    await b.auth.signOut();
    expect(b.auth.current()).toBeNull();
    expect(await rejection(b.store.updateHousehold({ pollSeconds: 300 }))).toMatchObject({ code: 'unauthenticated' });
    await b.auth.signIn();
    expect(b.auth.current()?.role).toBe('A');
  });
});

describe('demo drive', () => {
  it('stores name and size only, inherits folder sharing and hides the partner’s files', async () => {
    const b = make();
    await b.tokens.getToken('drive', { interactive: true });
    expect(await b.drive.ensureOwnFolder('Documents · Asha')).toBe(DEMO_FOLDERS.A);
    const folderPerms = await b.drive.listPermissions(DEMO_FOLDERS.A);
    expect(folderPerms).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'reader', emailAddress: 'ben@example.com' })]));
    const progress: number[] = [];
    const info = await b.drive.upload(new File(['hello'], 'scan.pdf', { type: 'application/pdf' }), {
      folderId: DEMO_FOLDERS.A, name: 'Asha – Warranty – 2026', appProperties: { hdDocId: 'd1' }, onProgress: (f) => progress.push(f),
    });
    expect(info).toMatchObject({ name: 'Asha – Warranty – 2026', size: 5 });
    expect(progress.at(-1)).toBe(1);
    expect((await b.drive.listPermissions(info.id)).map((p) => p.emailAddress)).toEqual(expect.arrayContaining(['asha@example.com', 'ben@example.com']));
    expect(await b.drive.getFile(info.id)).toMatchObject({ id: info.id });
    expect(await b.drive.getFile('demo-file-insurance')).toBeNull();
    const ctl = new AbortController();
    ctl.abort();
    const aborted = await rejection(b.drive.upload(new File(['x'], 'x.pdf'), { folderId: DEMO_FOLDERS.A, name: 'x', appProperties: {}, signal: ctl.signal }));
    expect((aborted as Error).name).toBe('AbortError');
    const newFolder = await b.drive.ensureOwnFolder('Something else');
    await b.drive.shareWithReader(newFolder, 'Ben@Example.com');
    expect((await b.drive.listPermissions(newFolder)).some((p) => p.emailAddress === 'ben@example.com')).toBe(true);
  });
});

describe('demo session switching and persistence', () => {
  it('viewAs switches the session and the tokens to that person', async () => {
    const b = make();
    const seen: (Role | null | undefined)[] = [];
    b.auth.onChange((s) => seen.push(s?.role));
    await connectCalendar(b);
    b.demo!.viewAs('B');
    expect(b.auth.current()).toMatchObject({ role: 'B', email: 'ben@example.com', uid: 'demo-uid-ben' });
    expect(b.tokens.hasToken('calendar')).toBe(false);
    b.demo!.viewAs('A');
    expect(b.tokens.hasToken('calendar')).toBe(true);
    expect(seen).toEqual(['A', 'B', 'A']);
  });

  it('persists to storage, survives a reload, and reset restores the seed', async () => {
    const storage = new MemoryStorage();
    const first = make(storage);
    const t = await first.store.createTask({
      title: 'Remember me', notes: '', list: 'A', assignees: ['A'], categoryId: null, dueDate: null, dueTime: null, timeZone: 'Europe/London', sourceDocId: null,
    });
    first.demo!.viewAs('B');
    const second = make(storage);
    expect(tasksOf(second).some((x) => x.id === t.id)).toBe(true);
    expect(second.auth.current()?.role).toBe('B');
    second.demo!.reset();
    expect(tasksOf(second).some((x) => x.id === t.id)).toBe(false);
    expect(second.auth.current()?.role).toBe('B');
    expect(JSON.parse(storage.getItem(DEMO_STORAGE_KEY) ?? '{}').tasks.some((x: Task) => x.id === t.id)).toBe(false);
  });

  it('works when storage throws or holds junk', async () => {
    const broken = new MemoryStorage();
    broken.getItem = () => { throw new Error('blocked'); };
    broken.setItem = () => { throw new Error('quota'); };
    const b = make(broken);
    await expect(b.store.updateHousehold({ pollSeconds: 300 })).resolves.toBeUndefined();
    expect(householdOf(b)?.pollSeconds).toBe(300);
    const junk = new MemoryStorage();
    junk.setItem(DEMO_STORAGE_KEY, '{not json');
    expect(tasksOf(make(junk)).length).toBeGreaterThanOrEqual(12);
  });

  it('createBackend picks the demo backend in demo mode', async () => {
    const b = await createBackend(parseConfig({ VITE_DEMO: '1' }));
    expect(b.mode).toBe('demo');
    expect(b.demo).toBeDefined();
  });
});
