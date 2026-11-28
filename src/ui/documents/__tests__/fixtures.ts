/** Test fixtures for Documents (OWNER: ui-docs-setup-builder). */
import type { DocumentRecord } from '../../../domain/types';
import { addDays, todayISO } from '../../../domain/time';

export function fakeDoc(p: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: crypto.randomUUID(), title: 'Doc', docType: 'insurance', isIdentity: false, holder: 'A', categoryId: null,
    location: 'drive', link: 'https://drive.google.com/file/d/x/view', driveFileId: 'x', driveOwner: 'A',
    expiryDate: null, renewalLeadDays: null, renewalTaskId: null, lostOrStolenNote: '',
    createdBy: 'A', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', deletedAt: null, ...p,
  };
}


/** Date `n` days from today (London), for expiry fixtures. */
export const inDays = (n: number) => addDays(todayISO('Europe/London'), n);

/**
 * jsdom gaps hit by Mantine's autosize Textarea (document.fonts) and the backup download
 * (URL.createObjectURL). Installed when this module is imported (tests only).
 */
if (typeof document !== 'undefined' && !('fonts' in document)) {
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { addEventListener: () => {}, removeEventListener: () => {}, ready: Promise.resolve() },
  });
}
if (typeof URL !== 'undefined' && typeof URL.createObjectURL !== 'function') {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:test' });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => {} });
}
