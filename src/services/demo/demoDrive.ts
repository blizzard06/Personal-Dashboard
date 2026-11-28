/**
 * In-memory Google Drive for the demo backend. OWNER: data-builder.
 * - Uploads read only the File's name and size (never its bytes); progress is simulated in steps
 *   and an AbortSignal cancels with an AbortError, like the live client.
 * - drive.file semantics: you only see files and folders you created through the app; the
 *   partner's files are 404 / null for you (they open them under their own login).
 * - Files inherit their folder's permissions (sharing the folder with the partner shares its files).
 * - "Storage full" is simulated for a single file over DEMO_DRIVE_MAX_FILE_BYTES (403 storageQuotaExceeded).
 * Every method throws GoogleApiError like the live client (401 'auth' without a drive token).
 */
import type { DriveClient, DriveFileInfo, DrivePermission } from '../backend';
import type { Role } from '../../domain/types';
import { GoogleApiError } from '../google/errors';

export const DEMO_DRIVE_MAX_FILE_BYTES = 50 * 1024 * 1024;
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';

export interface DemoDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
  parents: string[];
  owner: Role;
  appProperties: Record<string, string>;
  permissions: DrivePermission[];
  trashed: boolean;
  createdTime: string;
}
export interface DemoDriveState { files: DemoDriveFile[] }

export interface DemoDriveDeps {
  state: () => DemoDriveState;
  mutate: (fn: (s: DemoDriveState) => void) => void;
  viewer: () => Role;
  emailOf: (role: Role) => string;
  hasToken: () => boolean;
  delay: () => Promise<void>;
  now: () => Date;
  /** ms between simulated upload progress steps (0 in tests). */
  progressStepMs: number;
}

export function demoWebViewLink(id: string, folder = false): string {
  return folder ? `https://drive.google.com/drive/folders/${id}` : `https://drive.google.com/file/d/${id}/view`;
}

function newDriveId(): string {
  return `demo-${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
}

function abortError(): Error {
  try {
    return new DOMException('The operation was cancelled.', 'AbortError');
  } catch {
    const e = new Error('The operation was cancelled.');
    e.name = 'AbortError';
    return e;
  }
}

const notFound = (fileId: string) => new GoogleApiError(404, `File not found: ${fileId}.`, 'notFound', undefined, { fileId });

export function createDemoDriveClient(deps: DemoDriveDeps): DriveClient {
  async function begin(): Promise<void> {
    if (!deps.hasToken()) throw new GoogleApiError(401, 'Not connected to Google Drive yet. Tap Connect Google Drive.', 'no_token', 'auth');
    await deps.delay();
  }
  /** A file I can see under drive.file (created by me through the app, not trashed). */
  function mine(fileId: string): DemoDriveFile | null {
    const f = deps.state().files.find((x) => x.id === fileId);
    return f && !f.trashed && f.owner === deps.viewer() ? f : null;
  }
  /** Own permissions plus everything inherited from ancestor folders (like Drive). */
  function effectivePermissions(f: DemoDriveFile): DrivePermission[] {
    const all = [...f.permissions];
    const seen = new Set<string>([f.id]);
    let frontier = [...f.parents];
    while (frontier.length) {
      const next: string[] = [];
      for (const pid of frontier) {
        if (seen.has(pid)) continue;
        seen.add(pid);
        const parent = deps.state().files.find((x) => x.id === pid);
        for (const p of parent?.permissions ?? []) {
          if (!all.some((q) => q.type === p.type && q.emailAddress === p.emailAddress)) all.push(p);
        }
        next.push(...(parent?.parents ?? []));
      }
      frontier = next;
    }
    return all.map((p) => ({ ...p }));
  }
  const info = (f: DemoDriveFile): DriveFileInfo => ({
    id: f.id, name: f.name, webViewLink: demoWebViewLink(f.id, f.mimeType === FOLDER_MIME), size: f.size,
  });
  const ownerPermission = (): DrivePermission => ({ id: `perm-owner-${deps.viewer()}`, type: 'user', role: 'owner', emailAddress: deps.emailOf(deps.viewer()) });

  return {
    async ensureOwnFolder(name) {
      await begin();
      const existing = deps.state().files.find((f) => f.mimeType === FOLDER_MIME && f.owner === deps.viewer() && f.name === name && !f.trashed && f.parents.length === 0);
      if (existing) return existing.id;
      const folder: DemoDriveFile = {
        id: newDriveId(), name, mimeType: FOLDER_MIME, size: null, parents: [], owner: deps.viewer(), appProperties: { hdKind: 'folder' },
        permissions: [ownerPermission()], trashed: false, createdTime: deps.now().toISOString(),
      };
      deps.mutate((s) => { s.files = [...s.files, folder]; });
      return folder.id;
    },

    async findSubfolder(parentId, name) {
      await begin();
      const parent = mine(parentId);
      if (!parent || parent.mimeType !== FOLDER_MIME) return null;
      return deps.state().files.find((f) => f.mimeType === FOLDER_MIME && f.owner === deps.viewer() && f.name === name && !f.trashed && f.parents.includes(parentId))?.id ?? null;
    },

    async ensureSubfolder(parentId, name) {
      await begin();
      const parent = mine(parentId);
      if (!parent || parent.mimeType !== FOLDER_MIME) throw notFound(parentId);
      const existing = deps.state().files.find((f) => f.mimeType === FOLDER_MIME && f.owner === deps.viewer() && f.name === name && !f.trashed && f.parents.includes(parentId));
      if (existing) return existing.id;
      const folder: DemoDriveFile = {
        id: newDriveId(), name, mimeType: FOLDER_MIME, size: null, parents: [parentId], owner: deps.viewer(), appProperties: { hdKind: 'subfolder' },
        permissions: [ownerPermission()], trashed: false, createdTime: deps.now().toISOString(),
      };
      deps.mutate((s) => { s.files = [...s.files, folder]; });
      return folder.id;
    },

    async shareWithReader(fileId, email) {
      await begin();
      const f = mine(fileId);
      if (!f) throw notFound(fileId);
      const addr = email.trim().toLowerCase();
      if (f.permissions.some((p) => p.type === 'user' && p.emailAddress === addr)) return;
      const perm: DrivePermission = { id: `perm-${newDriveId()}`, type: 'user', role: 'reader', emailAddress: addr };
      deps.mutate((s) => { s.files = s.files.map((x) => (x.id === fileId ? { ...x, permissions: [...x.permissions, perm] } : x)); });
    },

    async upload(file, opts) {
      if (opts.signal?.aborted) throw abortError();
      await begin();
      const folder = mine(opts.folderId);
      if (!folder || folder.mimeType !== FOLDER_MIME) throw notFound(opts.folderId);
      const size = typeof file.size === 'number' ? file.size : 0;
      if (size > DEMO_DRIVE_MAX_FILE_BYTES) {
        throw new GoogleApiError(403, 'The user’s Drive storage quota has been exceeded.', 'storageQuotaExceeded');
      }
      const steps = 5;
      for (let i = 1; i <= steps; i++) {
        if (opts.signal?.aborted) throw abortError();
        if (!deps.hasToken()) throw new GoogleApiError(401, 'Your Google connection ended during the upload. Reconnect and try again.', 'invalid_token', 'auth');
        if (deps.progressStepMs > 0) {
          await new Promise<void>((resolve, reject) => {
            const t = setTimeout(resolve, deps.progressStepMs);
            opts.signal?.addEventListener('abort', () => { clearTimeout(t); reject(abortError()); }, { once: true });
          });
        }
        opts.onProgress?.(i / steps);
      }
      const created: DemoDriveFile = {
        id: newDriveId(), name: opts.name || file.name, mimeType: opts.convertTo === 'sheet' ? SHEET_MIME : (file.type || 'application/octet-stream'), size,
        parents: [folder.id], owner: deps.viewer(), appProperties: { ...opts.appProperties },
        permissions: [ownerPermission()], trashed: false, createdTime: deps.now().toISOString(),
      };
      deps.mutate((s) => { s.files = [...s.files, created]; });
      return info(created);
    },

    async listPermissions(fileId) {
      await begin();
      const f = mine(fileId);
      if (!f) throw notFound(fileId);
      return effectivePermissions(f);
    },

    async getFile(fileId) {
      await begin();
      const f = mine(fileId);
      return f ? info(f) : null;
    },

    async deleteFile(fileId, o) {
      await begin();
      // Like live drive.file: a file I can't see (missing, trashed, the partner's) resolves.
      if (!mine(fileId)) return;
      if (o?.permanent) { deps.mutate((s) => { s.files = s.files.filter((x) => x.id !== fileId); }); return; }
      deps.mutate((s) => { s.files = s.files.map((x) => (x.id === fileId ? { ...x, trashed: true } : x)); });
    },
  };
}
