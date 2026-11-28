/**
 * Drive folder helpers for Documents (through useBackend().drive only). OWNER: ui-docs-setup-builder.
 * - My own app-created folder "Documents · <Name>", shared with the partner as reader, id saved in
 *   my profile (docsFolderId).
 * - IDs subfolder (addendum): identity documents go into an app-created "IDs" subfolder of that
 *   folder (DriveClient.ensureSubfolder, idempotent), also shared with the partner as reader.
 * - "Delete file too": DriveClient.deleteFile (moves the file to the Drive trash).
 */
import type { DriveClient } from '../../services/backend';
import type { Role, UserProfile } from '../../domain/types';
import { ownFolderName } from '../../domain/documents';

export const IDS_SUBFOLDER_NAME = 'IDs';

export function canDeleteDriveFiles(drive: DriveClient): boolean {
  return typeof drive.deleteFile === 'function';
}

/** ID scans are deleted for good (a trashed copy keeps its sharing for 30 days); others go to the bin. */
export async function deleteDriveFile(drive: DriveClient, fileId: string, opts?: { permanent?: boolean }): Promise<void> {
  await drive.deleteFile(fileId, opts);
}

export function supportsIdsSubfolder(drive: DriveClient): boolean {
  return typeof drive.ensureSubfolder === 'function';
}

/** The IDs subfolder id if it exists (never creates one: for health checks). */
export async function findIdsFolderId(drive: DriveClient, parentId: string): Promise<string | null> {
  if (typeof drive.findSubfolder !== 'function') return null;
  return drive.findSubfolder(parentId, IDS_SUBFOLDER_NAME);
}

/** The IDs subfolder id (find-or-create, idempotent). */
export async function idsFolderIdOf(drive: DriveClient, parentId: string): Promise<string | null> {
  if (!supportsIdsSubfolder(drive)) return null;
  return drive.ensureSubfolder(parentId, IDS_SUBFOLDER_NAME);
}

/**
 * Partner's email from their profile. (The bundle carries only hashes of the allowlist, so before
 * the partner's first sign-in there is no address; the folder is shared on the next upload.)
 */
export function partnerEmailFor(partnerRole: Role | null, partner: UserProfile | null): string | null {
  if (partner?.email) return partner.email;
  void partnerRole;
  return null;
}

export interface FolderResult {
  folderId: string;
  /** Where this upload goes (IDs subfolder for identity documents when supported). */
  targetId: string;
  sharedWith: string | null;
  usedIdsSubfolder: boolean;
}

/**
 * Finds or creates my documents folder (and the IDs subfolder for identity documents), shares
 * it with the partner as reader and saves docsFolderId. Needs a Drive token already.
 */
export async function ensureMyFolders(opts: {
  drive: DriveClient;
  me: UserProfile;
  myName: string;
  partnerEmail: string | null;
  identity: boolean;
  saveFolderId: (id: string) => Promise<void>;
}): Promise<FolderResult> {
  const { drive, me } = opts;
  let folderId = me.docsFolderId;
  if (folderId) {
    const existing = await drive.getFile(folderId);
    if (!existing) folderId = null;
  }
  if (!folderId) folderId = await drive.ensureOwnFolder(ownFolderName(opts.myName));
  if (folderId !== me.docsFolderId) await opts.saveFolderId(folderId);
  if (opts.partnerEmail) await drive.shareWithReader(folderId, opts.partnerEmail);
  let targetId = folderId;
  let usedIdsSubfolder = false;
  if (opts.identity) {
    const idsId = await idsFolderIdOf(drive, folderId);
    if (idsId) {
      targetId = idsId;
      usedIdsSubfolder = true;
      if (opts.partnerEmail) await drive.shareWithReader(idsId, opts.partnerEmail);
    }
  }
  return { folderId, targetId, sharedWith: opts.partnerEmail, usedIdsSubfolder };
}
