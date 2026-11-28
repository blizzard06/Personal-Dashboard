/**
 * Drive sharing scan (ADDENDUM 2 guard rail): permissions of my documents folder, its IDs
 * subfolder and every indexed file I own. Red when shared with anyone / a domain / a group / any
 * user other than the partner. Run at app start whenever a Drive token exists (DriveHealthProvider)
 * and on Setup & Health. Never creates anything (find-only lookup of the IDs folder). With
 * `shareMissing`, a folder of mine that the partner isn't on yet (uploads made before the
 * partner's first sign-in, when there was no address to share with) is shared with them as
 * reader now (ADDENDUM 2: both folders shared with the partner as reader only).
 * Only a confirmed missing file (404/410) is skipped; any other failure counts as "couldn't check".
 */
import type { DriveClient, DrivePermission } from './backend';
import { classifyGoogleError, isAuthProblem } from './google/errors';

export interface DriveFinding { fileId: string; label: string; problems: string[] }

export interface DriveHealthInput {
  status: 'no-token' | 'loading' | 'ok' | 'error' | 'not-used';
  findings: DriveFinding[];
  checkedCount: number;
  error: string | null;
  /** Items whose permissions could not be read (not a confirmed 404): never reported as fine. */
  unchecked?: string[];
  /** Identity documents added by link: the app can't read their sharing (drive.file). */
  linkOnly?: string[];
  /** My folders the partner is not on yet (and sharing them now failed or wasn't tried). */
  notShared?: string[];
}

export function permissionProblems(perms: DrivePermission[], myEmail: string, partnerEmail: string | null): string[] {
  const me = myEmail.toLowerCase();
  const partner = partnerEmail?.toLowerCase() ?? null;
  const out: string[] = [];
  for (const p of perms) {
    if (p.type === 'anyone') out.push('Anyone with the link can open it');
    else if (p.type === 'domain') out.push('Everyone in an organisation can open it');
    else if (p.type === 'group') out.push(`Shared with a Google group${p.emailAddress ? ` (${p.emailAddress})` : ''}`);
    else {
      const email = p.emailAddress?.toLowerCase() ?? '';
      if (email === me) continue;
      if (partner && email === partner) {
        if (p.role !== 'reader' && p.role !== 'commenter') out.push(`${email} can edit it (should be "Viewer")`);
        continue;
      }
      out.push(`Shared with ${email || 'another account'}`);
    }
  }
  return out;
}

export interface DriveScanInput {
  drive: DriveClient;
  folderId: string | null;
  files: { id: string; label: string }[];
  myEmail: string;
  partnerEmail: string | null;
  linkOnly: string[];
  /** Share a folder the partner is missing from (reader, no email). */
  shareMissing?: boolean;
}

/** Runs the scan. Auth/scope errors reject (the caller reports them); everything else is in the result. */
export async function scanDrivePermissions(input: DriveScanInput): Promise<DriveHealthInput> {
  const { drive } = input;
  const targets: { id: string; label: string; folder?: boolean }[] = [];
  const unchecked: string[] = [];
  const notShared: string[] = [];
  const partner = input.partnerEmail?.toLowerCase() ?? null;
  if (input.folderId) {
    targets.push({ id: input.folderId, label: 'Your documents folder', folder: true });
    try {
      const idsId = typeof drive.findSubfolder === 'function' ? await drive.findSubfolder(input.folderId, 'IDs') : null;
      if (idsId && idsId !== input.folderId) targets.push({ id: idsId, label: 'Your IDs folder', folder: true });
    } catch (e) {
      if (isAuthProblem(e)) throw e;
      unchecked.push('Your IDs folder');
    }
  }
  targets.push(...input.files);
  const findings: DriveFinding[] = [];
  let checked = 0;
  for (const t of targets) {
    try {
      const perms = await drive.listPermissions(t.id);
      checked++;
      const problems = permissionProblems(perms, input.myEmail, input.partnerEmail);
      if (problems.length) findings.push({ fileId: t.id, label: t.label, problems });
      if (t.folder && partner && !perms.some((p) => p.type === 'user' && p.emailAddress?.toLowerCase() === partner)) {
        let shared = false;
        if (input.shareMissing && input.partnerEmail) {
          try {
            await drive.shareWithReader(t.id, input.partnerEmail);
            shared = true;
          } catch (e) {
            if (isAuthProblem(e)) throw e;
          }
        }
        if (!shared) notShared.push(t.label);
      }
    } catch (e) {
      if (isAuthProblem(e)) throw e;
      const k = classifyGoogleError(e);
      // Only a file that is confirmed gone is not a sharing question.
      if (k === 'notFound' || k === 'gone') continue;
      unchecked.push(t.label);
    }
  }
  return { status: 'ok', findings, checkedCount: checked, error: null, unchecked, linkOnly: input.linkOnly, notShared };
}
