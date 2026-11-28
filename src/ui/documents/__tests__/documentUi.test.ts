/** Documents UI helpers (OWNER: ui-docs-setup-builder). */
import { describe, expect, it } from 'vitest';
import { GoogleApiError } from '../../../services/google/errors';
import { groupDocuments, looksLikeNumber, uploadIssueFor } from '../documentUi';
import { deleteFileBlocker } from '../DeleteDocumentSheet';
import { fakeDoc } from './fixtures';

const names = (r: 'A' | 'B') => (r === 'A' ? 'Asha' : 'Ben');

describe('groupDocuments', () => {
  it('puts Identity first, then my, the partner\'s and shared documents', () => {
    const docs = [
      fakeDoc({ title: 'Lease', holder: 'both' }),
      fakeDoc({ title: "Ben's licence", docType: 'drivingLicence', isIdentity: true, holder: 'B' }),
      fakeDoc({ title: 'Car', docType: 'vehicle', holder: 'B' }),
      fakeDoc({ title: "Asha's passport", docType: 'passport', isIdentity: true, holder: 'A' }),
      fakeDoc({ title: 'Warranty', docType: 'warranty', holder: 'A' }),
    ];
    const g = groupDocuments(docs, 'A', names);
    expect(g.map((x) => x.title)).toEqual(['Identity', "Asha's documents", "Ben's documents", 'Ours']);
    expect(g[0]!.documents.map((d) => d.title)).toEqual(["Asha's passport", "Ben's licence"]);
  });

  it('drops empty groups and orders from the viewer\'s side', () => {
    const g = groupDocuments([fakeDoc({ title: 'Car', holder: 'B' })], 'B', names);
    expect(g.map((x) => x.title)).toEqual(["Ben's documents"]);
  });
});

describe('looksLikeNumber', () => {
  it('spots document numbers but not normal names', () => {
    expect(looksLikeNumber("Asha's passport")).toBe(false);
    expect(looksLikeNumber('Passport 2031')).toBe(false);
    expect(looksLikeNumber('Passport 123456789')).toBe(true);
    expect(looksLikeNumber('Licence AB 12 34 56')).toBe(true);
  });
});

describe('uploadIssueFor', () => {
  it('maps failures to the sheet states', () => {
    expect(uploadIssueFor(new GoogleApiError(401, 'x', 'invalid_token')).kind).toBe('signed-out');
    expect(uploadIssueFor(new GoogleApiError(403, 'x', 'storageQuotaExceeded')).kind).toBe('storage-full');
    expect(uploadIssueFor(new GoogleApiError(0, 'x', 'network')).kind).toBe('interrupted');
    expect(uploadIssueFor(new GoogleApiError(503, 'x')).kind).toBe('interrupted');
    const abort = new Error('cancelled');
    abort.name = 'AbortError';
    expect(uploadIssueFor(abort).kind).toBe('cancelled');
    expect(uploadIssueFor(new GoogleApiError(400, 'Bad thing')).kind).toBe('failed');
  });
});

describe('deleteFileBlocker', () => {
  it('only lets the owner delete a Drive file, and only when supported', () => {
    expect(deleteFileBlocker(fakeDoc({ driveOwner: 'A' }), 'A', 'Ben', true)).toBeNull();
    expect(deleteFileBlocker(fakeDoc({ driveOwner: 'B' }), 'A', 'Ben', true)).toMatch(/only Ben can delete/);
    expect(deleteFileBlocker(fakeDoc({ driveOwner: 'A' }), 'A', 'Ben', false)).toMatch(/can't delete Drive files/);
  });
});
