import { describe, expect, it } from 'vitest';
import {
  DOC_TYPE_LABELS, driveAppProperties, driveFileName, expiryBadge, IDENTITY_DOC_TYPES, isIdentityType, leadDaysFor,
  canonicalRenewalTitles, ownFolderName, renewalSync, renewalTaskFor, renewalTaskTitle, validateVaultLink,
} from '../documents';
import { starterCategoryId, starterCategorySeed } from '../categories';
import type { DocType, Task } from '../types';
import { doc, HOUSEHOLD, NOW_ISO, PROFILES, profile, task } from './domainFixtures';

const CATS = starterCategorySeed(NOW_ISO, 'A');
const DOCS_CAT = starterCategoryId('Admin', 'Documents');

describe('types and lead days', () => {
  it('identity types', () => {
    expect(IDENTITY_DOC_TYPES).toEqual(['passport', 'nationalId', 'drivingLicence']);
    expect(isIdentityType('passport')).toBe(true);
    expect(isIdentityType('lease')).toBe(false);
  });

  it('doc override, then household, then defaults', () => {
    expect(leadDaysFor({ docType: 'passport', renewalLeadDays: 100 }, HOUSEHOLD)).toBe(100);
    expect(leadDaysFor({ docType: 'passport', renewalLeadDays: null }, { ...HOUSEHOLD, renewalLeadDays: { ...HOUSEHOLD.renewalLeadDays, passport: 200 } })).toBe(200);
    expect(leadDaysFor({ docType: 'passport', renewalLeadDays: null }, null)).toBe(270);
    expect(leadDaysFor({ docType: 'nationalId', renewalLeadDays: null }, null)).toBe(180);
    expect(leadDaysFor({ docType: 'drivingLicence', renewalLeadDays: null }, null)).toBe(60);
    expect(leadDaysFor({ docType: 'insurance', renewalLeadDays: null }, null)).toBe(30);
    expect(leadDaysFor({ docType: 'insurance', renewalLeadDays: 0 }, null)).toBe(0);
  });

  it('ignores invalid lead values', () => {
    expect(leadDaysFor({ docType: 'passport', renewalLeadDays: -5 }, null)).toBe(270);
    expect(leadDaysFor({ docType: 'passport', renewalLeadDays: Number.NaN }, null)).toBe(270);
  });
});

describe('expiryBadge thresholds', () => {
  const lease = (expiryDate: string | null) => ({ docType: 'lease' as DocType, expiryDate, renewalLeadDays: null }); // lead 30
  const today = '2026-11-28';

  it('no expiry', () => {
    expect(expiryBadge(lease(null), today, HOUSEHOLD)).toEqual({ state: 'none', label: 'No expiry', daysLeft: null });
  });

  it('ok outside the lead time', () => {
    expect(expiryBadge(lease('2027-03-03'), today, HOUSEHOLD)).toEqual({ state: 'ok', label: 'Expires 3 Mar 2027', daysLeft: 95 });
    expect(expiryBadge(lease('2026-12-29'), today, HOUSEHOLD).state).toBe('ok'); // 31 days
  });

  it('soon inside the lead time (boundary = lead days)', () => {
    expect(expiryBadge(lease('2026-12-28'), today, HOUSEHOLD)).toEqual({ state: 'soon', label: 'Expires in 30 days', daysLeft: 30 });
    expect(expiryBadge(lease('2026-11-29'), today, HOUSEHOLD)).toEqual({ state: 'soon', label: 'Expires tomorrow', daysLeft: 1 });
  });

  it('expired on and after the expiry date', () => {
    expect(expiryBadge(lease(today), today, HOUSEHOLD)).toEqual({ state: 'expired', label: 'Expired today', daysLeft: 0 });
    expect(expiryBadge(lease('2026-11-27'), today, HOUSEHOLD)).toEqual({ state: 'expired', label: 'Expired yesterday', daysLeft: -1 });
    expect(expiryBadge(lease('2026-11-26'), today, HOUSEHOLD)).toEqual({ state: 'expired', label: 'Expired 2 days ago', daysLeft: -2 });
  });

  it('uses the document type’s lead time (passport 270 days)', () => {
    const passport = { docType: 'passport' as DocType, expiryDate: '2027-06-01', renewalLeadDays: null };
    expect(expiryBadge(passport, today, HOUSEHOLD).state).toBe('soon'); // 185 days < 270
    expect(expiryBadge({ ...passport, renewalLeadDays: 90 }, today, HOUSEHOLD).state).toBe('ok');
  });

  it('treats an invalid date as no expiry', () => {
    expect(expiryBadge(lease('2026-02-30'), today, HOUSEHOLD).state).toBe('none');
  });
});

describe('validateVaultLink', () => {
  const expectError = (url: string, re?: RegExp, isIdentity = true) => {
    const r = validateVaultLink(url, { isIdentity });
    expect(r.ok).toBe(false);
    expect(r.severity).toBe('error');
    if (re) expect(r.reason).toMatch(re);
  };

  it('accepts vault item links', () => {
    expect(validateVaultLink('https://drive.proton.me/u/0/abc123/file/def456', { isIdentity: true })).toEqual({ ok: true, severity: 'ok', reason: null });
    expect(validateVaultLink('https://vault.bitwarden.com/#/vault?itemId=1234', { isIdentity: true }).severity).toBe('ok');
    expect(validateVaultLink('  https://pass.proton.me/u/0/item  ').severity).toBe('ok');
  });

  it('rejects empty and malformed input', () => {
    expectError('', /Paste the link/);
    expectError('   ', /Paste the link/);
    expectError('not a link', /doesn't look like a link/);
    expectError('javascript:alert(1)', /https/);
    expectError('ftp://example.com/file');
  });

  it('rejects Proton public share links', () => {
    expectError('https://drive.proton.me/urls/ABCDEF1234#secretkey', /public Proton share link/);
    expectError('https://drive.proton.me/urls/ABCDEF1234', undefined, false);
  });

  it('rejects Bitwarden Send links', () => {
    expectError('https://send.bitwarden.com/#abc/def', /Bitwarden Send/);
    expectError('https://vault.bitwarden.com/#/send/abc/def', /Bitwarden Send/);
    expectError('https://vault.bitwarden.eu/#/send/abc/def', /Bitwarden Send/, false);
  });

  it('rejects other public share links and embedded credentials', () => {
    expectError('https://www.dropbox.com/scl/fi/abc/passport.pdf?dl=0', /Dropbox/);
    expectError('https://www.dropbox.com/s/abc/scan.pdf', /Dropbox/);
    expectError('https://we.tl/t-abc', /WeTransfer/);
    expectError('https://user:pass@vault.example.com/item', /user name or password/);
  });

  it('warns (but allows) Drive usp=sharing links', () => {
    const r = validateVaultLink('https://drive.google.com/file/d/abc/view?usp=sharing', { isIdentity: false });
    expect(r).toMatchObject({ ok: true, severity: 'warn' });
    expect(r.reason).toMatch(/Anyone with the link/);
    // ADDENDUM 2: never push the user toward a vault.
    expect(validateVaultLink('https://docs.google.com/document/d/abc/edit?usp=sharing', { isIdentity: true }).reason).not.toMatch(/vault/i);
    expect(validateVaultLink('', { isIdentity: true }).reason).not.toMatch(/vault/i);
    expect(validateVaultLink('https://drive.google.com/file/d/abc/view', { isIdentity: false }).severity).toBe('ok');
  });

  it('http: error for identity documents, warning otherwise', () => {
    expectError('http://vault.example.com/item', /not secure/);
    expect(validateVaultLink('http://example.com/lease', { isIdentity: false })).toMatchObject({ ok: true, severity: 'warn' });
  });
});

describe('renewal task', () => {
  it('title uses first names and type nouns, never the title or numbers', () => {
    expect(renewalTaskTitle({ docType: 'passport', holder: 'A', title: 'Passport 123456789' }, PROFILES)).toBe("Renew Asha's passport");
    expect(renewalTaskTitle({ docType: 'drivingLicence', holder: 'B', title: 'DL X1234' }, PROFILES)).toBe("Renew Ben's driving licence");
    expect(renewalTaskTitle({ docType: 'lease', holder: 'both', title: 'Flat 12' }, PROFILES)).toBe('Renew our lease');
    // No profile yet (the holder hasn't signed in), or a name the rules can't recompute: "your".
    expect(renewalTaskTitle({ docType: 'nationalId', holder: 'A', title: '' }, {})).toBe('Renew your national ID');
    expect(renewalTaskTitle({ docType: 'passport', holder: 'B', title: '' }, { B: profile('B', { displayName: 'B3n http://x' }) })).toBe('Renew your passport');
    expect(canonicalRenewalTitles({ docType: 'passport', holder: 'B' }, PROFILES)).toEqual(['Renew your passport', "Renew Ben's passport"]);
    expect(canonicalRenewalTitles({ docType: 'lease', holder: 'both' }, PROFILES)).toEqual(['Renew our lease']);
    const numbered = { A: profile('A', { displayName: 'Asha 0123' }) };
    expect(renewalTaskTitle({ docType: 'passport', holder: 'A', title: '' }, numbered)).toBe("Renew Asha's passport");
    for (const t of Object.keys(DOC_TYPE_LABELS) as DocType[]) {
      expect(renewalTaskTitle({ docType: t, holder: 'B', title: '987654321' }, PROFILES)).not.toMatch(/\d/);
    }
  });

  it('passport for A: A’s list, A only, expiry − 270 days at 09:00, Admin › Documents', () => {
    const input = renewalTaskFor(doc(), HOUSEHOLD, PROFILES, CATS);
    expect(input).toEqual({
      title: "Renew Asha's passport", notes: '', list: 'A', assignees: ['A'], categoryId: DOCS_CAT,
      dueDate: '2030-07-06', dueTime: '09:00', timeZone: 'Europe/London', sourceDocId: 'doc1',
    });
  });

  it('holder both → Ours, assigned to both, A’s zone', () => {
    const profiles = { A: profile('A', { timeZone: 'Europe/Paris' }), B: profile('B', { timeZone: 'America/New_York' }) };
    const input = renewalTaskFor(doc({ holder: 'both', docType: 'lease', isIdentity: false, expiryDate: '2027-03-01' }), HOUSEHOLD, profiles, CATS);
    expect(input).toMatchObject({ list: 'ours', assignees: ['A', 'B'], dueDate: '2027-01-30', dueTime: '09:00', timeZone: 'Europe/Paris', title: 'Renew our lease' });
    // Only B has a profile → B's zone.
    expect(renewalTaskFor(doc({ holder: 'both', expiryDate: '2027-03-01' }), HOUSEHOLD, { B: profiles.B }, CATS)?.timeZone).toBe('America/New_York');
  });

  it('holder B → B’s list in B’s zone; custom lead days; no profiles → UTC', () => {
    const profiles = { ...PROFILES, B: profile('B', { timeZone: 'Asia/Tokyo' }) };
    const input = renewalTaskFor(doc({ holder: 'B', docType: 'drivingLicence', expiryDate: '2026-12-31' }), HOUSEHOLD, profiles, CATS);
    expect(input).toMatchObject({ list: 'B', assignees: ['B'], dueDate: '2026-11-01', timeZone: 'Asia/Tokyo' });
    expect(renewalTaskFor(doc({ holder: 'B', docType: 'nationalId', expiryDate: '2028-02-29' }), HOUSEHOLD, {}, [])).toMatchObject({
      dueDate: '2027-09-02', timeZone: 'UTC', categoryId: null, title: 'Renew your national ID',
    });
    expect(renewalTaskFor(doc({ renewalLeadDays: 0 }), HOUSEHOLD, PROFILES, CATS)?.dueDate).toBe('2031-04-02');
  });

  it('none without expiry, with an invalid expiry or for a deleted doc', () => {
    expect(renewalTaskFor(doc({ expiryDate: null }), HOUSEHOLD, PROFILES, CATS)).toBeNull();
    expect(renewalTaskFor(doc({ expiryDate: 'soon' }), HOUSEHOLD, PROFILES, CATS)).toBeNull();
    expect(renewalTaskFor(doc({ deletedAt: NOW_ISO }), HOUSEHOLD, PROFILES, CATS)).toBeNull();
  });
});

describe('renewalSync (exactly one renewal task)', () => {
  const sync = (d: ReturnType<typeof doc>, existing: Task | null) => renewalSync(d, existing, HOUSEHOLD, PROFILES, CATS);
  const fromInput = (patch: Partial<Task> = {}): Task => {
    const input = renewalTaskFor(doc(), HOUSEHOLD, PROFILES, CATS);
    if (!input) throw new Error('expected input');
    return task({ ...input, id: 'rt1', ...patch });
  };

  it('creates when there is no task', () => {
    const r = sync(doc(), null);
    expect(r.kind).toBe('create');
    if (r.kind === 'create') expect(r.input.dueDate).toBe('2030-07-06');
  });

  it('creates when the linked task was soft-deleted', () => {
    expect(sync(doc(), fromInput({ deletedAt: NOW_ISO })).kind).toBe('create');
  });

  it('does nothing when the open task already matches', () => {
    expect(sync(doc(), fromInput())).toEqual({ kind: 'none' });
  });

  it('patches the due date (and time back to 09:00) when the expiry moves', () => {
    const r = sync(doc({ expiryDate: '2032-04-02' }), fromInput({ dueTime: '18:00' }));
    expect(r).toEqual({ kind: 'update', taskId: 'rt1', patch: { dueDate: '2031-07-07', dueTime: '09:00' } });
  });

  it('keeps a user’s own time change on unrelated edits', () => {
    expect(sync(doc(), fromInput({ dueTime: '18:00' }))).toEqual({ kind: 'none' });
  });

  it('holder change moves the task to the new list and assignees', () => {
    const r = sync(doc({ holder: 'both' }), fromInput());
    expect(r).toEqual({ kind: 'update', taskId: 'rt1', patch: { title: 'Renew our passport', list: 'ours', assignees: ['A', 'B'] } });
  });

  it("moving to the other person's list clears notes (the rules only accept an empty-notes renewal there)", () => {
    const withNotes = fromInput({ notes: 'Booked for March' });
    const toBen = renewalSync(doc({ holder: 'B' }), withNotes, HOUSEHOLD, PROFILES, CATS, 'A');
    expect(toBen).toMatchObject({ kind: 'update', patch: { list: 'B', assignees: ['B'], notes: '', title: "Renew Ben's passport" } });
    // To Ours (shared) or by the new holder themself, the notes stay.
    const toOurs = renewalSync(doc({ holder: 'both' }), withNotes, HOUSEHOLD, PROFILES, CATS, 'A');
    expect(toOurs.kind === 'update' && 'notes' in toOurs.patch).toBe(false);
    const byBen = renewalSync(doc({ holder: 'B' }), withNotes, HOUSEHOLD, PROFILES, CATS, 'B');
    expect(byBen.kind === 'update' && 'notes' in byBen.patch).toBe(false);
  });

  it('fills a missing category but never overrides a chosen one', () => {
    expect(sync(doc(), fromInput({ categoryId: null }))).toEqual({ kind: 'update', taskId: 'rt1', patch: { categoryId: DOCS_CAT } });
    expect(sync(doc(), fromInput({ categoryId: 'mine' }))).toEqual({ kind: 'none' });
  });

  it('removes the open task when the expiry is cleared or the doc is deleted', () => {
    expect(sync(doc({ expiryDate: null }), fromInput())).toEqual({ kind: 'remove', taskId: 'rt1' });
    expect(sync(doc({ deletedAt: NOW_ISO }), fromInput())).toEqual({ kind: 'remove', taskId: 'rt1' });
    expect(sync(doc({ expiryDate: null }), null)).toEqual({ kind: 'none' });
  });

  it('leaves a done task alone unless the expiry changed (Mark renewed → next task)', () => {
    const done = fromInput({ status: 'done', completedAt: NOW_ISO, completedBy: 'A' });
    expect(sync(doc(), done)).toEqual({ kind: 'none' });
    expect(sync(doc({ expiryDate: null }), done)).toEqual({ kind: 'none' });
    const r = sync(doc({ expiryDate: '2041-04-02' }), done);
    expect(r.kind).toBe('create');
    if (r.kind === 'create') expect(r.input.dueDate).toBe('2040-07-06');
  });
});

describe('Drive naming', () => {
  it('"<holder> – <type> – <year>"', () => {
    expect(driveFileName({ docType: 'passport', holder: 'A' }, 'Asha', 2031)).toBe('Asha – Passport – 2031');
    expect(driveFileName({ docType: 'lease', holder: 'both' }, 'Asha & Ben', 2027)).toBe('Asha & Ben – Lease – 2027');
  });

  it('strips numbers and unsafe characters from the name; only the year is numeric', () => {
    const name = driveFileName({ docType: 'nationalId', holder: 'B' }, 'Ben 12345678 / ID: X99*?"<>|', 2030);
    expect(name).toBe('Ben ID X – National ID – 2030');
    expect(name.replace('2030', '')).not.toMatch(/\d/);
    expect(name).not.toMatch(/[/\\:*?"<>|]/);
  });

  it('falls back when the name is empty and drops implausible years', () => {
    expect(driveFileName({ docType: 'tax', holder: 'A' }, '1234', 1)).toBe('Document – Tax');
    expect(driveFileName({ docType: 'tax', holder: 'both' }, '', Number.NaN)).toBe('Shared – Tax');
  });

  it('keeps accented names', () => {
    expect(driveFileName({ docType: 'medical', holder: 'A' }, 'Zoë O’Brien-Núñez', 2026)).toBe('Zoë O’Brien-Núñez – Medical – 2026');
  });

  it('appProperties carry no sensitive data; own folder name', () => {
    expect(driveAppProperties({ id: 'd1', docType: 'passport', holder: 'both' })).toEqual({ hdDocId: 'd1', hdType: 'passport', hdHolder: 'both' });
    expect(ownFolderName('Asha')).toBe('Documents · Asha');
  });
});

describe('household defaults (ADDENDUM 2)', () => {
  it('live households start in Drive mode with no vault', async () => {
    const { DEFAULT_HOUSEHOLD } = await import('../defaults');
    expect(DEFAULT_HOUSEHOLD.idStorageMode).toBe('drive');
    expect(DEFAULT_HOUSEHOLD.vaultName).toBeNull();
    expect(DEFAULT_HOUSEHOLD.vaultUrl).toBeNull();
  });
});
