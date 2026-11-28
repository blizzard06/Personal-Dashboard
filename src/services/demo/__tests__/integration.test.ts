/** Integrator checks: cross-builder flows on the real demo backend + domain logic. */
import { describe, expect, it } from 'vitest';
import type { Backend, Unsub } from '../../backend';
import type { Category, DocumentRecord, Household, Role, Task, UserProfile } from '../../../domain/types';
import { createDemoBackend } from '../demoBackend';
import { DEMO_FOLDERS, DEMO_IDS_FOLDERS } from '../seed';
import { renewalSync } from '../../../domain/documents';
import { DEFAULT_HOUSEHOLD } from '../../../domain/defaults';

const NOW = new Date('2026-11-28T09:00:00.000Z');
const make = (): Backend => createDemoBackend({ storage: null, latencyMs: 0, now: () => NOW });
function snap<T>(watch: (cb: (v: T) => void) => Unsub): T {
  let value: T | undefined;
  watch((v) => { value = v; })();
  if (value === undefined) throw new Error('no snapshot');
  return value;
}
const tasksOf = (b: Backend) => snap<Task[]>((cb) => b.store.watchTasks((t) => cb(t)));
const docsOf = (b: Backend) => snap<DocumentRecord[]>((cb) => b.store.watchDocuments(cb));
const ctx = (b: Backend) => ({
  household: snap<Household | null>((cb) => b.store.watchHousehold(cb)) ?? DEFAULT_HOUSEHOLD,
  profiles: snap<Partial<Record<Role, UserProfile>>>((cb) => b.store.watchProfiles(cb)),
  categories: snap<Category[]>((cb) => b.store.watchCategories(cb)),
});

async function syncRenewal(b: Backend, doc: DocumentRecord) {
  const existing = doc.renewalTaskId ? tasksOf(b).find((t) => t.id === doc.renewalTaskId) ?? null : null;
  const c = ctx(b);
  const plan = renewalSync(doc, existing, c.household, c.profiles, c.categories, b.auth.current()?.role ?? undefined);
  if (plan.kind === 'create') {
    const t = await b.store.createTask(plan.input);
    await b.store.updateDocument(doc.id, { renewalTaskId: t.id });
  } else if (plan.kind === 'update') {
    await b.store.updateTask(plan.taskId, plan.patch);
  }
}

describe('integration: documents ↔ renewal to-dos (store permissions)', () => {
  it('moves the renewal to-do to the partner\'s list when the holder changes', async () => {
    const b = make();
    const doc = await b.store.createDocument({
      title: 'Asha – Warranty', docType: 'warranty', isIdentity: false, holder: 'A', categoryId: null, location: 'offline',
      link: null, driveFileId: null, driveOwner: null, expiryDate: '2027-06-01', renewalLeadDays: null, renewalTaskId: null, lostOrStolenNote: '',
    });
    await syncRenewal(b, doc);
    const linked = docsOf(b).find((d) => d.id === doc.id);
    expect(linked?.renewalTaskId).toBeTruthy();
    expect(tasksOf(b).find((t) => t.id === linked?.renewalTaskId)?.list).toBe('A');
    await b.store.updateDocument(doc.id, { holder: 'B' });
    await syncRenewal(b, { ...linked!, holder: 'B' });
    const moved = tasksOf(b).find((t) => t.id === linked?.renewalTaskId);
    expect(moved).toMatchObject({ list: 'B', assignees: ['B'], title: "Renew Ben's warranty" });
  });

  it("notes and free text on my own renewal never travel to the partner's list (L1)", async () => {
    const b = make();
    const doc = await b.store.createDocument({
      title: 'Asha – Warranty', docType: 'warranty', isIdentity: false, holder: 'A', categoryId: null, location: 'offline',
      link: null, driveFileId: null, driveOwner: null, expiryDate: '2027-06-01', renewalLeadDays: null, renewalTaskId: null, lostOrStolenNote: '',
    });
    await syncRenewal(b, doc);
    const linked = docsOf(b).find((d) => d.id === doc.id)!;
    const tid = linked.renewalTaskId!;
    await b.store.updateTask(tid, { notes: 'Call 0900 123 456 https://evil.example/phish', title: 'Renew your bank login at https://evil.example' });
    await b.store.updateDocument(doc.id, { holder: 'B' });
    // A raw move with the text still there is refused, like the rules.
    await expect(b.store.updateTask(tid, { list: 'B', assignees: ['B'] })).rejects.toMatchObject({ code: 'permission-denied' });
    // Renewal sync clears the notes and restores the canonical title.
    await syncRenewal(b, { ...linked, holder: 'B' });
    expect(tasksOf(b).find((t) => t.id === tid)).toMatchObject({ list: 'B', notes: '', title: "Renew Ben's warranty" });
  });

  it("the partner can't take over whose a document is (holder) to repoint it", async () => {
    const b = make();
    const bens = docsOf(b).find((d) => d.holder === 'B' && d.createdBy === 'B');
    expect(bens).toBeTruthy();
    await expect(b.store.updateDocument(bens!.id, { holder: 'A' })).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('integration: Drive IDs subfolder and delete', () => {
  it('finds the seeded IDs folder, keeps sharing inherited, and trashes my file', async () => {
    const b = make();
    await b.tokens.getToken('drive', { interactive: true });
    expect(await b.drive.ensureSubfolder(DEMO_FOLDERS.A, 'IDs')).toBe(DEMO_IDS_FOLDERS.A);
    const perms = await b.drive.listPermissions('demo-file-passport');
    expect(perms.some((p) => p.role === 'reader' && p.emailAddress === 'ben@example.com')).toBe(true);
    expect(await b.drive.ensureOwnFolder('Documents · Asha')).toBe(DEMO_FOLDERS.A);
    await b.drive.deleteFile('demo-file-passport');
    expect(await b.drive.getFile('demo-file-passport')).toBeNull();
  });
});

describe('integration: demo seed settles its alerts', () => {
  it('pre-sets every seeded alert with the real reconciler when asked', async () => {
    const { demoBackendReady } = await import('../demoBackend');
    const b = createDemoBackend({ storage: null, latencyMs: 150, now: () => NOW, settleSeedAlerts: { appUrl: 'https://duo.example' } });
    const started = Date.now();
    await demoBackendReady(b);
    expect(Date.now() - started).toBeLessThan(1000);
    const all = await new Promise<Task[]>((resolve) => { const u = b.store.watchTasks((t) => { resolve(t); setTimeout(() => u(), 0); }); });
    const open = all.filter((t) => t.status === 'open' && t.dueDate);
    expect(open.length).toBeGreaterThan(5);
    for (const t of open) for (const r of t.assignees) expect(t.alerts[r]?.state).toBe('ok');
    expect(b.tokens.hasToken('calendar')).toBe(false);
  });
});
