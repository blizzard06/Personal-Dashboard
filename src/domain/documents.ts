/**
 * Document rules: renewal task computation, expiry badge, vault/public-link validation, safe file
 * naming. OWNER: domain-builder. Pure, no I/O.
 * - Identity docs (passport, nationalId, drivingLicence) live in Drive by default (household
 *   idStorageMode 'drive'; vault mode is still supported but never pushed); never store numbers.
 * - Expiry → exactly ONE renewal task for the holder ('both' → Ours, assignees both), due =
 *   expiry − lead days, dueTime '09:00', category Admin › Documents, list = holder's own list.
 */
import type { Category, DocType, DocumentRecord, Household, ISODate, Role, Task, UserProfile } from './types';
import type { NewTaskInput } from '../services/backend';
import { DEFAULT_RENEWAL_LEAD_DAYS } from './defaults';
import { findDocumentsCategoryId } from './categories';
import { addDays, daysBetween, dayjs, isValidISODate, safeTimeZone } from './time';
import { assigneesForList } from './tasks';

export const IDENTITY_DOC_TYPES: readonly DocType[] = ['passport', 'nationalId', 'drivingLicence'];

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  passport: 'Passport', nationalId: 'National ID', drivingLicence: 'Driving licence', insurance: 'Insurance',
  lease: 'Lease', warranty: 'Warranty', medical: 'Medical', vehicle: 'Vehicle', tax: 'Tax', other: 'Other',
};

/** Lower-case noun for sentences: "Renew Asha's passport", "Renew our lease". */
export const DOC_TYPE_NOUNS: Record<DocType, string> = {
  passport: 'passport', nationalId: 'national ID', drivingLicence: 'driving licence', insurance: 'insurance',
  lease: 'lease', warranty: 'warranty', medical: 'medical document', vehicle: 'vehicle documents', tax: 'tax document',
  other: 'document',
};

/** Time of day renewal tasks are due. */
export const RENEWAL_DUE_TIME = '09:00';

export function isIdentityType(t: DocType): boolean {
  return IDENTITY_DOC_TYPES.includes(t);
}

const validLead = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/** Lead days: doc.renewalLeadDays ?? household.renewalLeadDays[docType] ?? defaults. Always a whole number ≥ 0. */
export function leadDaysFor(doc: Pick<DocumentRecord, 'docType' | 'renewalLeadDays'>, household: Household | null): number {
  const candidates: unknown[] = [doc.renewalLeadDays, household?.renewalLeadDays?.[doc.docType], DEFAULT_RENEWAL_LEAD_DAYS[doc.docType]];
  const found = candidates.find(validLead);
  return found === undefined ? 30 : Math.round(found);
}

export type ExpiryBadgeState = 'none' | 'ok' | 'soon' | 'expired';
export interface ExpiryBadge {
  state: ExpiryBadgeState;
  /** "Expires 3 Mar 2027", "Expires in 40 days", "Expired 2 days ago", "No expiry". */
  label: string;
  /** Days until expiry (negative when expired); null with no expiry date. */
  daysLeft: number | null;
}
/**
 * green 'ok'; amber 'soon' inside the lead time (daysLeft ≤ lead days, i.e. from the renewal
 * task's due date); red 'expired' on/after the expiry date (daysLeft ≤ 0).
 */
export function expiryBadge(doc: Pick<DocumentRecord, 'docType' | 'expiryDate' | 'renewalLeadDays'>, today: ISODate, household: Household | null): ExpiryBadge {
  if (!doc.expiryDate || !isValidISODate(doc.expiryDate)) return { state: 'none', label: 'No expiry', daysLeft: null };
  const daysLeft = daysBetween(today, doc.expiryDate);
  if (daysLeft <= 0) {
    const ago = -daysLeft;
    const label = ago === 0 ? 'Expired today' : ago === 1 ? 'Expired yesterday' : `Expired ${ago} days ago`;
    return { state: 'expired', label, daysLeft };
  }
  if (daysLeft <= leadDaysFor(doc, household)) {
    return { state: 'soon', label: daysLeft === 1 ? 'Expires tomorrow' : `Expires in ${daysLeft} days`, daysLeft };
  }
  return { state: 'ok', label: `Expires ${dayjs.utc(doc.expiryDate).format('D MMM YYYY')}`, daysLeft };
}

export interface LinkCheck {
  /** False only for errors (the link must not be saved). Warnings may be saved after showing `reason`. */
  ok: boolean;
  severity: 'ok' | 'warn' | 'error';
  /** User-facing explanation when not 'ok'. */
  reason: string | null;
}

const linkOk: LinkCheck = { ok: true, severity: 'ok', reason: null };
const linkError = (reason: string): LinkCheck => ({ ok: false, severity: 'error', reason });
const linkWarn = (reason: string): LinkCheck => ({ ok: true, severity: 'warn', reason });

const hostIs = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

const PUBLIC_LINK_WHY = 'Anyone who gets hold of a public link can open the file, so it must not be stored in the dashboard.';

/**
 * Validates a vault/Drive link. Errors: empty; not a URL; not http(s); user/password in the URL;
 * Proton public share links (`/urls/`); Bitwarden Send (send.bitwarden.com or `#/send/`);
 * Dropbox / WeTransfer public links; plain http for identity documents. Warns: Drive/Docs
 * `usp=sharing` links (anyone-access unknown); plain http for other documents.
 * `ok` is false only for errors.
 */
export function validateVaultLink(url: string, opts?: { isIdentity?: boolean }): LinkCheck {
  const isIdentity = opts?.isIdentity ?? false;
  const raw = url.trim();
  if (!raw) return linkError('Paste the link to the document.');
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return linkError("That doesn't look like a link. Copy the full address, starting with https://.");
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return linkError('Only web links (starting with https://) can be saved.');
  if (u.username || u.password) return linkError('This link contains a user name or password. Copy the plain address of the item instead.');
  const host = u.hostname.toLowerCase();
  const path = u.pathname.toLowerCase();
  const hash = u.hash.toLowerCase();

  if (hostIs(host, 'proton.me') && (path.includes('/urls/') || hash.includes('/urls/'))) {
    return linkError(`This is a public Proton share link. ${PUBLIC_LINK_WHY} Open the item inside Proton and copy its own link instead.`);
  }
  const bitwardenHost = hostIs(host, 'bitwarden.com') || hostIs(host, 'bitwarden.eu');
  if (hostIs(host, 'send.bitwarden.com') || (bitwardenHost && (hash.includes('/send/') || path.includes('/send/')))) {
    return linkError(`This is a Bitwarden Send link. ${PUBLIC_LINK_WHY} Copy the link to the item in your Bitwarden vault instead.`);
  }
  if ((hostIs(host, 'dropbox.com') && (path.startsWith('/s/') || path.startsWith('/scl/'))) || hostIs(host, 'dropboxusercontent.com')) {
    return linkError(`This is a public Dropbox link. ${PUBLIC_LINK_WHY}`);
  }
  if (hostIs(host, 'wetransfer.com') || host === 'we.tl') {
    return linkError(`This is a WeTransfer link. ${PUBLIC_LINK_WHY}`);
  }
  if (u.protocol === 'http:') {
    return isIdentity
      ? linkError('This link is not secure (http). Use the https:// address of the document.')
      : linkWarn('This link is not secure (http). Use the https:// address if there is one.');
  }
  if ((hostIs(host, 'drive.google.com') || hostIs(host, 'docs.google.com')) && u.searchParams.get('usp') === 'sharing') {
    return linkWarn("This looks like a Drive sharing link. Check in Drive that the file isn't shared with “Anyone with the link”.");
  }
  return linkOk;
}

/**
 * Keeps letters, combining marks, spaces, apostrophes (' and ’), hyphens, dots and '&'; drops digits (defence
 * against pasted document numbers) and characters unsafe in file names (slashes, : * ? " < > | ...).
 */
function cleanName(s: string): string {
  return s.replace(/[^\p{L}\p{M}'’ .&-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s.'’&-]+|[\s.'’&-]+$/g, '').trim();
}

/** A first name the rules can recompute: the first space-separated word of the holder's own displayName, letters only. */
const SAFE_FIRST_NAME = /^[\p{L}\p{M}'’-]{1,40}$/u;

function holderFirstName(role: Role, profiles: Partial<Record<Role, UserProfile>>): string | null {
  const first = (profiles[role]?.displayName ?? '').trim().split(' ')[0] ?? '';
  return SAFE_FIRST_NAME.test(first) ? first : null;
}

/**
 * "Renew Asha's passport" / "Renew our lease" ('both') / "Renew your passport" (holder has no
 * profile yet, or a first name with digits or symbols). Built only from the holder's own profile
 * name and the document type, never from the user-typed title, so it never contains numbers from
 * the document. The Firestore rules recompute exactly this (renewalTitleOk), so the partner can
 * only ever write the canonical title on the other person's list.
 */
export function renewalTaskTitle(doc: Pick<DocumentRecord, 'docType' | 'holder' | 'title'>, profiles: Partial<Record<Role, UserProfile>>): string {
  const noun = DOC_TYPE_NOUNS[doc.docType] ?? 'document';
  if (doc.holder === 'both') return `Renew our ${noun}`;
  const first = holderFirstName(doc.holder, profiles);
  return first ? `Renew ${first}'s ${noun}` : `Renew your ${noun}`;
}

/** Every title the rules accept for a renewal of `doc` written by someone who doesn't own the list. */
export function canonicalRenewalTitles(doc: Pick<DocumentRecord, 'docType' | 'holder'>, profiles: Partial<Record<Role, UserProfile>>): string[] {
  const noun = DOC_TYPE_NOUNS[doc.docType] ?? 'document';
  if (doc.holder === 'both') return [`Renew our ${noun}`];
  const raw = (profiles[doc.holder]?.displayName ?? '').trim().split(' ')[0] ?? '';
  return [`Renew your ${noun}`, `Renew ${raw}'s ${noun}`];
}

/**
 * The renewal task a document should have, or null (no/invalid expiry date or deleted doc).
 * `categories` is used to find Admin › Documents (findDocumentsCategoryId). timeZone = holder's
 * profile zone (A's, then B's, for 'both'), falling back to 'UTC'. Due = expiry − lead days at 09:00.
 * holder 'both' → list 'ours', assignees both; otherwise the holder's own list.
 */
export function renewalTaskFor(
  doc: DocumentRecord,
  household: Household | null,
  profiles: Partial<Record<Role, UserProfile>>,
  categories: Category[],
): NewTaskInput | null {
  if (doc.deletedAt != null || !doc.expiryDate || !isValidISODate(doc.expiryDate)) return null;
  const list = doc.holder === 'both' ? 'ours' : doc.holder;
  const zoneSource = doc.holder === 'both' ? profiles.A?.timeZone ?? profiles.B?.timeZone : profiles[doc.holder]?.timeZone;
  return {
    title: renewalTaskTitle(doc, profiles),
    notes: '',
    list,
    assignees: assigneesForList(list, ['A', 'B']),
    categoryId: findDocumentsCategoryId(categories),
    dueDate: addDays(doc.expiryDate, -leadDaysFor(doc, household)),
    dueTime: RENEWAL_DUE_TIME,
    timeZone: safeTimeZone(zoneSource),
    sourceDocId: doc.id,
  };
}

export type RenewalSync =
  | { kind: 'none' }
  | { kind: 'create'; input: NewTaskInput }
  | { kind: 'update'; taskId: string; patch: Partial<Task> }
  /** Expiry removed (or doc deleted) → soft-delete the open renewal task. */
  | { kind: 'remove'; taskId: string };

const sameRoles = (a: Role[], b: Role[]) => a.length === b.length && a.every((r, i) => r === b[i]);

/**
 * What to do to keep exactly one renewal task in line with `doc`. `existing` = the task with
 * id doc.renewalTaskId (null if none/missing; a soft-deleted task counts as missing). A done
 * existing task is left alone unless the due date changed (new expiry or lead time → 'create' a new one).
 * An open task is patched for title, list/assignees (holder change), due date (dueTime and
 * timeZone are re-applied only together with a date or list change, so a user's own time edit
 * survives unrelated document edits) and a missing category.
 */
export function renewalSync(
  doc: DocumentRecord,
  existing: Task | null,
  household: Household | null,
  profiles: Partial<Record<Role, UserProfile>>,
  categories: Category[],
  /** Who is syncing. Moving the task onto the OTHER person's list clears its notes (the rules only
   * let the partner write an empty-notes, canonical renewal there). */
  me?: Role,
): RenewalSync {
  const desired = renewalTaskFor(doc, household, profiles, categories);
  // Only a task that really is this document's renewal counts (sourceDocId is immutable: an
  // ordinary task that renewalTaskId happens to point at is never turned into one).
  const current = existing && existing.deletedAt == null && existing.sourceDocId === doc.id ? existing : null;
  if (!desired) {
    return current && current.status === 'open' ? { kind: 'remove', taskId: current.id } : { kind: 'none' };
  }
  if (!current) return { kind: 'create', input: desired };
  if (current.status === 'done') {
    return current.dueDate !== desired.dueDate ? { kind: 'create', input: desired } : { kind: 'none' };
  }
  const patch: Partial<Task> = {};
  if (current.title !== desired.title) patch.title = desired.title;
  const listChanged = current.list !== desired.list || !sameRoles(current.assignees, desired.assignees);
  if (listChanged) {
    patch.list = desired.list;
    patch.assignees = desired.assignees;
    if (me && desired.list !== 'ours' && desired.list !== me && current.notes !== '') patch.notes = '';
  }
  const dateChanged = current.dueDate !== desired.dueDate;
  if (dateChanged) patch.dueDate = desired.dueDate;
  if (dateChanged || listChanged) {
    if (current.dueTime !== desired.dueTime) patch.dueTime = desired.dueTime;
    if (current.timeZone !== desired.timeZone) patch.timeZone = desired.timeZone;
  }
  if (current.categoryId == null && desired.categoryId != null) patch.categoryId = desired.categoryId;
  return Object.keys(patch).length ? { kind: 'update', taskId: current.id, patch } : { kind: 'none' };
}

/**
 * Drive file name '<holder name> – <type label> – <year>' with unsafe chars removed; never numbers
 * from the doc (digits are stripped from the name; only the given year appears, when it is a
 * plausible 4-digit year).
 */
export function driveFileName(doc: Pick<DocumentRecord, 'docType' | 'holder'>, holderName: string, year: number): string {
  const name = cleanName(holderName).slice(0, 60).trim() || (doc.holder === 'both' ? 'Shared' : 'Document');
  const label = DOC_TYPE_LABELS[doc.docType] ?? 'Document';
  const parts = [name, label];
  if (Number.isInteger(year) && year >= 1900 && year <= 9999) parts.push(String(year));
  return parts.join(' – ');
}

/** Non-sensitive Drive appProperties {hdDocId, hdType, hdHolder}. */
export function driveAppProperties(doc: Pick<DocumentRecord, 'id' | 'docType' | 'holder'>): Record<string, string> {
  return { hdDocId: doc.id, hdType: doc.docType, hdHolder: doc.holder };
}

/** Own Drive folder name: "Documents · <Name>". */
export function ownFolderName(displayName: string): string {
  return `Documents · ${displayName}`;
}
