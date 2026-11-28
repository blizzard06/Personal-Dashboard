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
import { config } from '../../config';

export const IDS_SUBFOLDER_NAME = 'IDs';

export function canDeleteDriveFiles(drive: DriveClient): boolean {
  return typeof drive.deleteFile === 'function';
}

export async function deleteDriveFile(drive: DriveClient, fileId: string): Promise<void> {
  await drive.deleteFile(fileId);
}

export function supportsIdsSubfolder(drive: DriveClient): boolean {
  return typeof drive.ensureSubfolder === 'function';
}

/** The IDs subfolder id (find-or-create, idempotent). */
export async function idsFolderIdOf(drive: DriveClient, parentId: string): Promise<string | null> {
  if (!supportsIdsSubfolder(drive)) return null;
  return drive.ensureSubfolder(parentId, IDS_SUBFOLDER_NAME);
}

/** Partner's email: their profile, else the allowlist entry for their role. */
export function partnerEmailFor(partnerRole: Role | null, partner: UserProfile | null): string | null {
  if (partner?.email) return partner.email;
  if (!partnerRole) return null;
  return config.allowedEmails[partnerRole === 'A' ? 0 : 1] ?? null;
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
