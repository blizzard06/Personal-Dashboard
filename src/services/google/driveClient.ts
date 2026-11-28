/**
 * Google Drive v3 REST client (drive.file scope only). OWNER: alerts-builder.
 * - ensureOwnFolder: finds (appProperties hdKind='folder', owned by me, not trashed) or creates the
 *   user's own app folder.
 * - shareWithReader: permissions.create {type:'user', role:'reader'} with sendNotificationEmail=false.
 * - upload: resumable upload (uploadType=resumable). The bytes go up with XMLHttpRequest so
 *   progress can be reported; AbortSignal cancels (and best-effort cancels the session); network
 *   drops / 5xx / 429 query the session's received range and resume from there (up to 5 times);
 *   403 storageQuotaExceeded → GoogleApiError kind 'storageFull'; 401 mid-upload → kind 'auth';
 *   404/410 on the session → "upload session expired" (start again).
 * - getFile: fields id,name,webViewLink,size; 404 or trashed → null.
 * - ensureSubfolder: finds (parent, name, appProperties hdKind='subfolder') or creates a subfolder.
 * - findSubfolder: the same lookup as ensureSubfolder without creating anything.
 * - deleteFile moves to Drive trash ({permanent:true}: DELETE, for ID scans); upload option `convertTo: 'sheet'` converts CSV → Google Sheet.
 */
import type { DriveClient, DriveFileInfo, DrivePermission, DriveUploadOptions } from '../backend';
import { httpDeps, type GoogleClientOptions, type XhrLike } from './calendarClient';
import { GoogleApiError, classifyGoogleError, googleErrorFromBody, isOffline, offlineError } from './errors';
import { abortError, backoffMs, canInvalidate, googleJson, googleRequest } from './http';

export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const FILE_FIELDS = 'id,name,webViewLink,size';
/** How many interrupted transfers one upload survives before giving up. */
export const MAX_UPLOAD_RESUMES = 5;

/** Upload options (shared interface). */
export type UploadOptions = DriveUploadOptions;

/** Kept as an alias: the extras are now part of the DriveClient interface. */
export type DriveClientWithExtras = DriveClient;

/** appProperties.hdKind of an app-created subfolder (so ensureOwnFolder never returns it). */
export const SUBFOLDER_KIND = 'subfolder';

interface RawFile { id?: string; name?: string; webViewLink?: string; size?: string | number; trashed?: boolean }

function toFileInfo(raw: RawFile, context: { fileId?: string | null } = {}): DriveFileInfo {
  if (!raw.id) throw new GoogleApiError(200, 'Google Drive did not return the file id.', 'missingId', 'other', context);
  const size = raw.size == null ? null : Number(raw.size);
  return {
    id: raw.id,
    name: raw.name ?? '',
    webViewLink: raw.webViewLink ?? `https://drive.google.com/file/d/${encodeURIComponent(raw.id)}/view`,
    size: size != null && Number.isFinite(size) ? size : null,
  };
}

/** Escapes a value for a Drive `q` string literal. */
export function driveQueryLiteral(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** Parses the `Range: bytes=0-N` header of a 308 into the next offset (N+1); none → 0. */
export function nextOffsetFromRange(range: string | null): number {
  if (!range) return 0;
  const m = /bytes=(\d+)-(\d+)/.exec(range);
  if (!m || !m[2]) return 0;
  return Number(m[2]) + 1;
}

interface XhrResult { status: number; text: string; range: string | null }

function defaultXhr(): XhrLike {
  return new XMLHttpRequest() as unknown as XhrLike;
}

export function createDriveClient(opts: GoogleClientOptions): DriveClientWithExtras {
  const deps = httpDeps(opts);
  const makeXhr = opts.xhrFactory ?? defaultXhr;
  const enc = encodeURIComponent;

  /** One PUT to the resumable session. Resolves with status 0 on network failure; rejects on abort. */
  function put(sessionUrl: string, body: Blob | null, headers: Record<string, string>, signal: AbortSignal | undefined, onLoaded?: (loaded: number) => void): Promise<XhrResult> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      const xhr = makeXhr();
      const onAbortSignal = () => xhr.abort();
      const done = () => signal?.removeEventListener('abort', onAbortSignal);
      xhr.open('PUT', sessionUrl);
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (ev) => {
        if (onLoaded) onLoaded(ev.loaded);
      };
      xhr.onload = () => {
        done();
        resolve({ status: xhr.status, text: xhr.responseText, range: xhr.getResponseHeader('Range') });
      };
      xhr.onerror = () => {
        done();
        resolve({ status: 0, text: '', range: null });
      };
      xhr.ontimeout = xhr.onerror;
      xhr.onabort = () => {
        done();
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbortSignal);
      xhr.send(body);
    });
  }

  async function currentToken(): Promise<string> {
    return deps.tokens.getToken('drive', { interactive: false });
  }

  async function upload(file: File, o: UploadOptions): Promise<DriveFileInfo> {
    const signal = o.signal;
    if (signal?.aborted) throw abortError();
    const size = file.size;
    const contentType = file.type || 'application/octet-stream';
    const metadata: Record<string, unknown> = { name: o.name, parents: [o.folderId], appProperties: o.appProperties };
    if (o.convertTo === 'sheet') metadata.mimeType = SHEET_MIME;

    // 1. Start the resumable session (safe to retry: it only creates a session).
    const init = await googleRequest(deps, DRIVE_UPLOAD_API, {
      set: 'drive', method: 'POST', idempotent: true, signal,
      query: { uploadType: 'resumable', fields: FILE_FIELDS },
      headers: { 'X-Upload-Content-Type': contentType, 'X-Upload-Content-Length': String(size) },
      body: metadata,
      context: { fileId: null },
    });
    const sessionUrl = init.headers.get('Location') ?? init.headers.get('location');
    if (!sessionUrl) throw new GoogleApiError(init.status, 'Google Drive did not start the upload. Try again.', 'noUploadSession', 'other');

    const cancelSession = () => {
      // Best effort: tell Drive to drop the partial upload.
      void deps.fetchImpl(sessionUrl, { method: 'DELETE' }).catch(() => {});
    };
    const report = (loaded: number) => {
      if (!o.onProgress) return;
      o.onProgress(size === 0 ? 1 : Math.max(0, Math.min(1, loaded / size)));
    };

    let offset = 0;
    let interruptions = 0;
    report(0);
    try {
      for (;;) {
        if (isOffline()) throw offlineError();
        const token = await currentToken();
        const headers: Record<string, string> = { Authorization: `Bearer ${token}`, 'Content-Type': contentType };
        if (size > 0) headers['Content-Range'] = `bytes ${offset}-${size - 1}/${size}`;
        const start = offset;
        const r = await put(sessionUrl, size > 0 ? file.slice(offset) : null, headers, signal, (loaded) => report(start + loaded));
        const outcome = await handle(r, token);
        if (outcome.kind === 'done') {
          report(size);
          return outcome.info;
        }
        if (outcome.kind === 'resume-at') {
          offset = outcome.offset;
          continue;
        }
        // Interrupted: back off, then ask Drive how much it has.
        interruptions++;
        if (interruptions > MAX_UPLOAD_RESUMES) throw outcome.error;
        await deps.sleep(backoffMs(interruptions, deps.random));
        if (signal?.aborted) throw abortError();
        if (isOffline()) throw offlineError();
        const statusToken = await currentToken();
        const st = await put(sessionUrl, null, { Authorization: `Bearer ${statusToken}`, 'Content-Range': `bytes */${size}` }, signal);
        const s = await handle(st, statusToken);
        if (s.kind === 'done') {
          report(size);
          return s.info;
        }
        offset = s.kind === 'resume-at' ? s.offset : offset;
      }
    } catch (e) {
      if (classifyGoogleError(e) === 'network' && signal?.aborted) cancelSession();
      throw e;
    }

    async function handle(r: XhrResult, token: string): Promise<
      | { kind: 'done'; info: DriveFileInfo }
      | { kind: 'resume-at'; offset: number }
      | { kind: 'interrupted'; error: GoogleApiError }
    > {
      if (r.status === 200 || r.status === 201) {
        let raw: RawFile;
        try {
          raw = JSON.parse(r.text) as RawFile;
        } catch {
          throw new GoogleApiError(r.status, 'Google Drive sent a response the dashboard could not read.', 'badJson', 'other');
        }
        return { kind: 'done', info: toFileInfo(raw) };
      }
      if (r.status === 308) return { kind: 'resume-at', offset: nextOffsetFromRange(r.range) };
      if (r.status === 0) return { kind: 'interrupted', error: isOffline() ? offlineError() : new GoogleApiError(0, 'The upload was interrupted.', 'network', 'network') };
      const err = googleErrorFromBody(r.status, r.text);
      if (err.kind === 'server' || err.kind === 'rateLimit') return { kind: 'interrupted', error: err };
      if (r.status === 404 || r.status === 410) {
        throw new GoogleApiError(r.status, 'The upload session expired. Start the upload again.', 'uploadSessionExpired', 'other');
      }
      if (err.kind === 'auth' && canInvalidate(deps.tokens)) deps.tokens.invalidate(token);
      throw err;
    }
  }

  return {
    async ensureOwnFolder(name) {
      const q = [
        `mimeType = ${driveQueryLiteral(FOLDER_MIME)}`,
        'trashed = false',
        "'me' in owners",
        "appProperties has { key='hdKind' and value='folder' }",
      ].join(' and ');
      const found = await googleJson<{ files?: RawFile[] }>(deps, `${DRIVE_API}/files`, {
        set: 'drive', query: { q, fields: 'files(id,name)', spaces: 'drive', pageSize: 10, orderBy: 'createdTime' },
      });
      const existing = found.files?.find((f) => f.id);
      if (existing?.id) return existing.id;
      const created = await googleJson<RawFile>(deps, `${DRIVE_API}/files`, {
        set: 'drive', method: 'POST', query: { fields: 'id' },
        body: { name, mimeType: FOLDER_MIME, appProperties: { hdKind: 'folder' } },
      });
      if (!created.id) throw new GoogleApiError(200, 'Google Drive did not return the folder id.', 'missingId', 'other');
      return created.id;
    },

    async findSubfolder(parentId, name) {
      const q = [
        `mimeType = ${driveQueryLiteral(FOLDER_MIME)}`,
        'trashed = false',
        "'me' in owners",
        `${driveQueryLiteral(parentId)} in parents`,
        `name = ${driveQueryLiteral(name)}`,
        `appProperties has { key='hdKind' and value='${SUBFOLDER_KIND}' }`,
      ].join(' and ');
      const found = await googleJson<{ files?: RawFile[] }>(deps, `${DRIVE_API}/files`, {
        set: 'drive', query: { q, fields: 'files(id,name)', spaces: 'drive', pageSize: 10, orderBy: 'createdTime' },
      });
      return found.files?.find((f) => f.id)?.id ?? null;
    },

    async ensureSubfolder(parentId, name) {
      const q = [
        `mimeType = ${driveQueryLiteral(FOLDER_MIME)}`,
        'trashed = false',
        "'me' in owners",
        `${driveQueryLiteral(parentId)} in parents`,
        `name = ${driveQueryLiteral(name)}`,
        `appProperties has { key='hdKind' and value='${SUBFOLDER_KIND}' }`,
      ].join(' and ');
      const found = await googleJson<{ files?: RawFile[] }>(deps, `${DRIVE_API}/files`, {
        set: 'drive', query: { q, fields: 'files(id,name)', spaces: 'drive', pageSize: 10, orderBy: 'createdTime' },
      });
      const existing = found.files?.find((f) => f.id);
      if (existing?.id) return existing.id;
      const created = await googleJson<RawFile>(deps, `${DRIVE_API}/files`, {
        set: 'drive', method: 'POST', query: { fields: 'id' },
        body: { name, mimeType: FOLDER_MIME, parents: [parentId], appProperties: { hdKind: SUBFOLDER_KIND } },
      });
      if (!created.id) throw new GoogleApiError(200, 'Google Drive did not return the folder id.', 'missingId', 'other');
      return created.id;
    },

    async shareWithReader(fileId, email) {
      await googleRequest(deps, `${DRIVE_API}/files/${enc(fileId)}/permissions`, {
        set: 'drive', method: 'POST', idempotent: true, // re-sharing with the same user is a no-op in Drive
        query: { sendNotificationEmail: false, fields: 'id' },
        body: { type: 'user', role: 'reader', emailAddress: email },
        context: { fileId },
      });
    },

    upload,

    async listPermissions(fileId) {
      const out: DrivePermission[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < 20; page++) {
        const res = await googleJson<{ permissions?: { id?: string; type?: string; role?: string; emailAddress?: string }[]; nextPageToken?: string }>(
          deps, `${DRIVE_API}/files/${enc(fileId)}/permissions`,
          { set: 'drive', query: { fields: 'nextPageToken,permissions(id,type,role,emailAddress)', pageSize: 100, pageToken }, context: { fileId } },
        );
        for (const p of res.permissions ?? []) {
          if (!p.id || (p.type !== 'user' && p.type !== 'group' && p.type !== 'domain' && p.type !== 'anyone')) continue;
          out.push({ id: p.id, type: p.type, role: p.role ?? 'reader', ...(p.emailAddress ? { emailAddress: p.emailAddress } : {}) });
        }
        if (!res.nextPageToken) break;
        pageToken = res.nextPageToken;
      }
      return out;
    },

    async getFile(fileId) {
      try {
        const raw = await googleJson<RawFile>(deps, `${DRIVE_API}/files/${enc(fileId)}`, {
          set: 'drive', query: { fields: `${FILE_FIELDS},trashed` }, context: { fileId },
        });
        if (raw.trashed) return null;
        return toFileInfo(raw, { fileId });
      } catch (e) {
        const k = classifyGoogleError(e);
        if (k === 'notFound' || k === 'gone') return null;
        throw e;
      }
    },

    async deleteFile(fileId, o) {
      try {
        if (o?.permanent) {
          // drive.file allows deleting files this app created.
          await googleRequest(deps, `${DRIVE_API}/files/${enc(fileId)}`, { set: 'drive', method: 'DELETE', context: { fileId } });
          return;
        }
        await googleRequest(deps, `${DRIVE_API}/files/${enc(fileId)}`, {
          set: 'drive', method: 'PATCH', query: { fields: 'id' }, body: { trashed: true }, context: { fileId },
        });
      } catch (e) {
        const k = classifyGoogleError(e);
        if (k === 'notFound' || k === 'gone') return;
        throw e;
      }
    },
  };
}
