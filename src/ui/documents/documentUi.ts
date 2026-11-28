/**
 * Pure helpers for the Documents UI. OWNER: ui-docs-setup-builder.
 */
import type { DocType, DocumentRecord, Role } from '../../domain/types';
import { DOC_TYPE_LABELS, isIdentityType } from '../../domain/documents';
import { classifyGoogleError, isAbortError, userMessageFor } from '../../services/google/errors';

export interface DocumentGroup {
  key: string;
  title: string;
  holder: Role | 'both' | null;
  documents: DocumentRecord[];
}

const holderOrder = (h: Role | 'both', me: Role) => (h === me ? 0 : h === 'both' ? 2 : 1);

/** Identity section first, then one group per holder (me, partner, both). Empty groups dropped. */
export function groupDocuments(docs: DocumentRecord[], me: Role, nameOf: (r: Role) => string): DocumentGroup[] {
  const byTitle = (a: DocumentRecord, b: DocumentRecord) => a.title.localeCompare(b.title);
  const identity = docs
    .filter((d) => d.isIdentity || isIdentityType(d.docType))
    .sort((a, b) => holderOrder(a.holder, me) - holderOrder(b.holder, me) || byTitle(a, b));
  const rest = docs.filter((d) => !(d.isIdentity || isIdentityType(d.docType)));
  const partner: Role = me === 'A' ? 'B' : 'A';
  const groups: DocumentGroup[] = [{ key: 'identity', title: 'Identity', holder: null, documents: identity }];
  for (const h of [me, partner, 'both'] as const) {
    groups.push({
      key: `holder-${h}`,
      title: h === 'both' ? 'Ours' : `${nameOf(h)}'s documents`,
      holder: h,
      documents: rest.filter((d) => d.holder === h).sort(byTitle),
    });
  }
  return groups.filter((g) => g.documents.length > 0);
}

export const ORDINARY_DOC_TYPES: DocType[] = ['insurance', 'lease', 'warranty', 'medical', 'vehicle', 'tax', 'other'];
export const IDENTITY_TYPES: DocType[] = ['passport', 'nationalId', 'drivingLicence'];

export function docTypeOptions(identity: boolean): { value: DocType; label: string }[] {
  return (identity ? IDENTITY_TYPES : ORDINARY_DOC_TYPES).map((t) => ({ value: t, label: DOC_TYPE_LABELS[t] }));
}

/** Default title: "Asha's passport", "Home insurance" stays user-chosen for ordinary documents. */
export function defaultTitle(docType: DocType, holder: Role | 'both', nameOf: (r: Role) => string): string {
  const label = DOC_TYPE_LABELS[docType];
  if (holder === 'both') return label;
  return `${nameOf(holder)}'s ${label.toLowerCase()}`;
}

/** True when a title looks like it contains a document number (long digit/letter-digit runs). */
export function looksLikeNumber(text: string): boolean {
  return /\d{5,}/.test(text.replace(/[\s-]/g, '')) || /\b[A-Z]{1,3}\d{5,}\b/i.test(text);
}

export type UploadIssueKind = 'interrupted' | 'signed-out' | 'storage-full' | 'cancelled' | 'failed';
export interface UploadIssue { kind: UploadIssueKind; title: string; message: string }

/** Maps an upload failure to one of the upload sheet's states. */
export function uploadIssueFor(e: unknown): UploadIssue {
  if (isAbortError(e)) return { kind: 'cancelled', title: 'Upload cancelled', message: 'Nothing was saved. You can start again.' };
  const kind = classifyGoogleError(e);
  if (kind === 'auth' || kind === 'scope') {
    return { kind: 'signed-out', title: 'Signed out of Google during the upload', message: 'Your Google connection ended before the file finished. Reconnect Google Drive, then upload again.' };
  }
  if (kind === 'storageFull') {
    return { kind: 'storage-full', title: 'Your Google storage is full', message: 'Free up space in Google Drive (or Google One), then try again.' };
  }
  if (kind === 'network' || kind === 'server' || kind === 'rateLimit') {
    return { kind: 'interrupted', title: 'Upload interrupted', message: `${userMessageFor(e)} Your file is still selected, so you can retry.` };
  }
  return { kind: 'failed', title: "Couldn't upload the file", message: userMessageFor(e) };
}

export function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
