import { describe, expect, it, vi } from 'vitest';
import type { DriveClient, DrivePermission } from '../backend';
import { GoogleApiError } from '../google/errors';
import { scanDrivePermissions } from '../driveHealth';

const me = { id: 'p0', type: 'user', role: 'owner', emailAddress: 'asha@example.com' } as DrivePermission;
const ben = { id: 'p1', type: 'user', role: 'reader', emailAddress: 'ben@example.com' } as DrivePermission;

function drive(perms: Record<string, DrivePermission[] | Error>): DriveClient & { ensureSubfolder: ReturnType<typeof vi.fn> } {
  return {
    ensureOwnFolder: vi.fn(), ensureSubfolder: vi.fn(), shareWithReader: vi.fn(), upload: vi.fn(), getFile: vi.fn(), deleteFile: vi.fn(),
    findSubfolder: vi.fn(async () => 'ids'),
    listPermissions: vi.fn(async (id: string) => {
      const p = perms[id];
      if (p instanceof Error) throw p;
      return p ?? [me];
    }),
  } as unknown as DriveClient & { ensureSubfolder: ReturnType<typeof vi.fn> };
}

const base = { folderId: 'folder', myEmail: 'asha@example.com', partnerEmail: 'ben@example.com', linkOnly: [] as string[] };

describe('scanDrivePermissions', () => {
  it('checks the folder, the IDs folder (find-only) and every file; flags anyone-links', async () => {
    const d = drive({ folder: [me, ben], ids: [me, ben], f1: [me, { id: 'x', type: 'anyone', role: 'reader' }] });
    const r = await scanDrivePermissions({ ...base, drive: d, files: [{ id: 'f1', label: '"Passport"' }] });
    expect(r.checkedCount).toBe(3);
    expect(r.findings).toEqual([{ fileId: 'f1', label: '"Passport"', problems: ['Anyone with the link can open it'] }]);
    expect(d.ensureSubfolder).not.toHaveBeenCalled();
  });

  it('skips only confirmed-missing files; other failures are reported as unchecked', async () => {
    const d = drive({ gone: new GoogleApiError(404, 'File not found', 'notFound'), denied: new GoogleApiError(403, 'no', 'insufficientFilePermissions') });
    const r = await scanDrivePermissions({ ...base, drive: d, files: [{ id: 'gone', label: '"Old"' }, { id: 'denied', label: '"Lease"' }] });
    expect(r.unchecked).toEqual(['"Lease"']);
    expect(r.findings).toEqual([]);
  });

  it('rejects on auth problems so the caller can ask to reconnect', async () => {
    const d = drive({ folder: new GoogleApiError(401, 'Invalid Credentials', 'authError') });
    await expect(scanDrivePermissions({ ...base, drive: d, files: [] })).rejects.toMatchObject({ kind: 'auth' });
  });

  it('NEW-5: flags my folders the partner is not on yet, and shares them when asked', async () => {
    const d = drive({ folder: [me], ids: [me] });
    const r = await scanDrivePermissions({ ...base, drive: d, files: [] });
    expect(r.notShared).toEqual(['Your documents folder', 'Your IDs folder']);
    expect(d.shareWithReader).not.toHaveBeenCalled();
    const shared = await scanDrivePermissions({ ...base, drive: d, files: [], shareMissing: true });
    expect(shared.notShared).toEqual([]);
    expect(d.shareWithReader).toHaveBeenCalledWith('folder', 'ben@example.com');
    expect(d.shareWithReader).toHaveBeenCalledWith('ids', 'ben@example.com');
    // No partner address yet: nothing to compare with, nothing flagged.
    expect((await scanDrivePermissions({ ...base, partnerEmail: null, drive: d, files: [] })).notShared).toEqual([]);
  });
});
