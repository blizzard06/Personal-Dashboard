/**
 * Document rules: renewal task computation, expiry badge, vault/public-link validation, safe file
 * naming. OWNER: domain-builder. Pure, no I/O.
 * - Identity docs (passport, nationalId, drivingLicence) default to vault mode; never store numbers.
 * - Expiry → exactly ONE renewal task for the holder ('both' → Ours, assignees both), due =
 *   expiry − lead days, dueTime '09:00', category Admin › Documents, list = holder's own list.
 */
import type { Category, DocType, DocumentRecord, Household, ISODate, Role, Task, UserProfile } from './types';
import type { NewTaskInput } from '../services/backend';

const notImplemented = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export const IDENTITY_DOC_TYPES: readonly DocType[] = ['passport', 'nationalId', 'drivingLicence'];

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  passport: 'Passport', nationalId: 'National ID', drivingLicence: 'Driving licence', insurance: 'Insurance',
  lease: 'Lease', warranty: 'Warranty', medical: 'Medical', vehicle: 'Vehicle', tax: 'Tax', other: 'Other',
};

export function isIdentityType(t: DocType): boolean {
  return IDENTITY_DOC_TYPES.includes(t);
}

/** Lead days: doc.renewalLeadDays ?? household.renewalLeadDays[docType] ?? defaults. */
export function leadDaysFor(doc: Pick<DocumentRecord, 'docType' | 'renewalLeadDays'>, household: Household | null): number {
  return notImplemented('leadDaysFor');
}

export type ExpiryBadgeState = 'none' | 'ok' | 'soon' | 'expired';
export interface ExpiryBadge {
  state: ExpiryBadgeState;
  /** "Expires 3 Mar 2027", "Expires in 40 days", "Expired 2 days ago", "No expiry". */
  label: string;
  /** Days until expiry (negative when expired); null with no expiry date. */
  daysLeft: number | null;
}
/** green 'ok'; amber 'soon' inside the lead time; red 'expired' on/after expiry date. */
export function expiryBadge(doc: Pick<DocumentRecord, 'docType' | 'expiryDate' | 'renewalLeadDays'>, today: ISODate, household: Household | null): ExpiryBadge {
  return notImplemented('expiryBadge');
}

export interface LinkCheck {
  ok: boolean;
  severity: 'ok' | 'warn' | 'error';
  /** User-facing explanation when not 'ok'. */
  reason: string | null;
}
/**
 * Validates a vault/Drive link. Errors: not http(s); Proton public share links (`/urls/`);
 * Bitwarden Send (send.bitwarden.com). Warns: Drive `usp=sharing` links (anyone-access unknown).
 * Empty string → error "Paste the link to the item in your vault."
 */
export function validateVaultLink(url: string, opts?: { isIdentity?: boolean }): LinkCheck {
  return notImplemented('validateVaultLink');
}

/** "Renew Asha's passport" / "Renew our lease" ('both'). Never contains numbers from the document. */
export function renewalTaskTitle(doc: Pick<DocumentRecord, 'docType' | 'holder' | 'title'>, profiles: Partial<Record<Role, UserProfile>>): string {
  return notImplemented('renewalTaskTitle');
}

/**
 * The renewal task a document should have, or null (no expiry date / deleted doc). `categories`
 * is used to find Admin › Documents (findDocumentsCategoryId). timeZone = holder's profile zone
 * (A's for 'both'), falling back to 'UTC'.
 */
export function renewalTaskFor(
  doc: DocumentRecord,
  household: Household | null,
  profiles: Partial<Record<Role, UserProfile>>,
  categories: Category[],
): NewTaskInput | null {
  return notImplemented('renewalTaskFor');
}

export type RenewalSync =
  | { kind: 'none' }
  | { kind: 'create'; input: NewTaskInput }
  | { kind: 'update'; taskId: string; patch: Partial<Task> }
  /** Expiry removed (or doc deleted) → soft-delete the open renewal task. */
  | { kind: 'remove'; taskId: string };

/**
 * What to do to keep exactly one renewal task in line with `doc`. `existing` = the task with
 * id doc.renewalTaskId (null if none/missing). A done existing task is left alone unless the
 * expiry changed (then 'create' a new one).
 */
export function renewalSync(
  doc: DocumentRecord,
  existing: Task | null,
  household: Household | null,
  profiles: Partial<Record<Role, UserProfile>>,
  categories: Category[],
): RenewalSync {
  return notImplemented('renewalSync');
}

/** Drive file name '<holder name> – <type label> – <year>' with unsafe chars removed; never numbers from the doc. */
export function driveFileName(doc: Pick<DocumentRecord, 'docType' | 'holder'>, holderName: string, year: number): string {
  return notImplemented('driveFileName');
}

/** Non-sensitive Drive appProperties {hdDocId, hdType, hdHolder}. */
export function driveAppProperties(doc: Pick<DocumentRecord, 'id' | 'docType' | 'holder'>): Record<string, string> {
  return { hdDocId: doc.id, hdType: doc.docType, hdHolder: doc.holder };
}

/** Own Drive folder name: "Documents · <Name>". */
export function ownFolderName(displayName: string): string {
  return `Documents · ${displayName}`;
}
