import { afterEach, describe, expect, it, vi } from 'vitest';
import type { XhrLike } from '../calendarClient';
import { createDriveClient, nextOffsetFromRange } from '../driveClient';
import { classifyGoogleError } from '../errors';
import { StubTokens, googleError, jsonResponse, scriptedFetch } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const SESSION = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=xyz';

type Handler = (x: FakeXhr) => void;

class FakeXhr implements XhrLike {
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: Blob | null | undefined;
  status = 0;
  responseText = '';
  private resHeaders: Record<string, string> = {};
  upload: XhrLike['upload'] = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  constructor(private readonly handler: Handler | undefined, readonly log: FakeXhr[]) {}
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send(body?: Blob | null) {
    this.body = body;
    this.log.push(this);
    const h = this.handler;
    if (!h) throw new Error('unexpected XHR');
    queueMicrotask(() => h(this));
  }
  abort() {
    queueMicrotask(() => this.onabort?.());
  }
  getResponseHeader(name: string) {
    return this.resHeaders[name] ?? null;
  }
  respond(status: number, body: unknown = '', headers: Record<string, string> = {}) {
    this.status = status;
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body);
    this.resHeaders = headers;
    this.onload?.();
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ loaded, total, lengthComputable: true });
  }
  networkFail() {
    this.onerror?.();
  }
}

function setup(fetchReplies: Parameters<typeof scriptedFetch>[0], xhrHandlers: Handler[]) {
  const f = scriptedFetch(fetchReplies);
  const xhrs: FakeXhr[] = [];
  const queue = [...xhrHandlers];
  const tokens = new StubTokens();
  const drive = createDriveClient({
    tokens, fetchImpl: f.fetchImpl, sleep: async () => {}, random: () => 0,
    xhrFactory: () => new FakeXhr(queue.shift(), xhrs),
  });
  return { drive, xhrs, tokens, ...f };
}

const initOk = () => new Response(null, { status: 200, headers: { Location: SESSION } });
const file = (size = 10, type = 'application/pdf') => new File([new Uint8Array(size)], 'scan.pdf', { type });
const uploadOpts = { folderId: 'folder-1', name: 'Asha – Lease – 2026.pdf', appProperties: { hdDocId: 'd1', hdType: 'lease', hdHolder: 'A' } };

describe('drive upload (resumable)', () => {
  it('starts a session, uploads with progress and returns the file info', async () => {
    const progress: number[] = [];
    const { drive, requests, xhrs } = setup([initOk()], [
      (x) => {
        x.progress(5, 10);
        x.respond(200, { id: 'file-1', name: 'Asha – Lease – 2026.pdf', webViewLink: 'https://drive.google.com/file/d/file-1/view', size: '10' });
      },
    ]);
    const info = await drive.upload(file(), { ...uploadOpts, onProgress: (p) => progress.push(p) });
    expect(info).toEqual({ id: 'file-1', name: 'Asha – Lease – 2026.pdf', webViewLink: 'https://drive.google.com/file/d/file-1/view', size: 10 });
    expect(progress).toEqual([0, 0.5, 1]);
    const init = requests[0]!;
    expect(init.method).toBe('POST');
    expect(new URL(init.url).searchParams.get('uploadType')).toBe('resumable');
    expect(init.headers['X-Upload-Content-Type']).toBe('application/pdf');
    expect(init.headers['X-Upload-Content-Length']).toBe('10');
    expect(init.body).toEqual({ name: uploadOpts.name, parents: ['folder-1'], appProperties: uploadOpts.appProperties });
    expect(xhrs[0]!.method).toBe('PUT');
    expect(xhrs[0]!.url).toBe(SESSION);
    expect(xhrs[0]!.headers['Content-Range']).toBe('bytes 0-9/10');
    expect(xhrs[0]!.headers.Authorization).toBe('Bearer drive-token');
  });

  it('resumes from the byte Drive has after a dropped connection', async () => {
    const { drive, xhrs } = setup([initOk()], [
      (x) => x.networkFail(),
      (x) => x.respond(308, '', { Range: 'bytes=0-3' }),
      (x) => x.respond(200, { id: 'file-1', name: 'n', webViewLink: 'w', size: '10' }),
    ]);
    const info = await drive.upload(file(), uploadOpts);
    expect(info.id).toBe('file-1');
    expect(xhrs[1]!.headers['Content-Range']).toBe('bytes */10');
    expect(xhrs[2]!.headers['Content-Range']).toBe('bytes 4-9/10');
    expect(xhrs[2]!.body?.size).toBe(6);
  });

  it('reports storage full', async () => {
    const { drive } = setup([googleError(403, 'storageQuotaExceeded', 'The user has exceeded their Drive storage quota')], []);
    await expect(drive.upload(file(), uploadOpts)).rejects.toMatchObject({ kind: 'storageFull' });
  });

  it('reports storage full during the transfer too', async () => {
    const { drive } = setup([initOk()], [(x) => x.respond(403, { error: { code: 403, message: 'quota', errors: [{ reason: 'storageQuotaExceeded' }] } })]);
    await expect(drive.upload(file(), uploadOpts)).rejects.toMatchObject({ kind: 'storageFull' });
  });

  it('reports auth when the token expires mid-upload', async () => {
    const { drive, tokens } = setup([initOk()], [(x) => x.respond(401, { error: { code: 401, message: 'Invalid Credentials', errors: [{ reason: 'authError' }] } })]);
    await expect(drive.upload(file(), uploadOpts)).rejects.toMatchObject({ kind: 'auth' });
    expect(tokens.invalidated).toEqual(['drive-token']);
  });

  it('can be aborted, and cancels the session', async () => {
    const controller = new AbortController();
    const { drive, requests } = setup([initOk(), new Response(null, { status: 499 })], [
      () => controller.abort(),
    ]);
    const p = drive.upload(file(), { ...uploadOpts, signal: controller.signal });
    const err = await p.catch((e: unknown) => e);
    expect((err as Error).name).toBe('AbortError');
    expect(classifyGoogleError(err)).toBe('network');
    await new Promise((r) => setTimeout(r, 0));
    expect(requests.at(-1)).toMatchObject({ method: 'DELETE', url: SESSION });
  });

  it('gives up after repeated interruptions', async () => {
    const handlers = Array.from({ length: 20 }, () => (x: FakeXhr) => x.networkFail());
    const { drive } = setup([initOk()], handlers);
    await expect(drive.upload(file(), uploadOpts)).rejects.toMatchObject({ kind: 'network' });
  });

  it('can convert a CSV into a Google Sheet', async () => {
    const { drive, requests } = setup([initOk()], [(x) => x.respond(200, { id: 's1', name: 'Backup', webViewLink: 'w' })]);
    const info = await drive.upload(new File(['a,b\n1,2'], 'b.csv', { type: 'text/csv' }), { ...uploadOpts, convertTo: 'sheet' });
    expect(info.size).toBeNull();
    expect(requests[0]!.body).toMatchObject({ mimeType: 'application/vnd.google-apps.spreadsheet' });
    expect(requests[0]!.headers['X-Upload-Content-Type']).toBe('text/csv');
  });

  it('parses Range headers', () => {
    expect(nextOffsetFromRange('bytes=0-1048575')).toBe(1048576);
    expect(nextOffsetFromRange(null)).toBe(0);
  });
});

describe('drive metadata calls', () => {
  it('ensureOwnFolder reuses the app folder or creates it', async () => {
    const a = setup([jsonResponse(200, { files: [{ id: 'f-existing', name: 'Documents · Asha' }] })], []);
    expect(await a.drive.ensureOwnFolder('Documents · Asha')).toBe('f-existing');
    const q = new URL(a.requests[0]!.url).searchParams.get('q') ?? '';
    expect(q).toContain("appProperties has { key='hdKind' and value='folder' }");
    expect(q).toContain('trashed = false');

    const b = setup([jsonResponse(200, { files: [] }), jsonResponse(200, { id: 'f-new' })], []);
    expect(await b.drive.ensureOwnFolder('Documents · Asha')).toBe('f-new');
    expect(b.requests[1]!.body).toEqual({ name: 'Documents · Asha', mimeType: 'application/vnd.google-apps.folder', appProperties: { hdKind: 'folder' } });
  });

  it('shares as reader without a notification email', async () => {
    const { drive, requests } = setup([jsonResponse(200, { id: 'p1' })], []);
    await drive.shareWithReader('f1', 'ben@example.com');
    expect(new URL(requests[0]!.url).searchParams.get('sendNotificationEmail')).toBe('false');
    expect(requests[0]!.body).toEqual({ type: 'user', role: 'reader', emailAddress: 'ben@example.com' });
  });

  it('lists permissions with paging', async () => {
    const { drive } = setup([
      jsonResponse(200, { permissions: [{ id: '1', type: 'user', role: 'owner', emailAddress: 'asha@example.com' }], nextPageToken: 'n' }),
      jsonResponse(200, { permissions: [{ id: 'anyoneWithLink', type: 'anyone', role: 'reader' }] }),
    ], []);
    expect(await drive.listPermissions('f1')).toEqual([
      { id: '1', type: 'user', role: 'owner', emailAddress: 'asha@example.com' },
      { id: 'anyoneWithLink', type: 'anyone', role: 'reader' },
    ]);
  });

  it('getFile returns null for missing or trashed files', async () => {
    const { drive } = setup([
      jsonResponse(200, { id: 'f1', name: 'n', webViewLink: 'w', size: '42' }),
      googleError(404, 'notFound'),
      jsonResponse(200, { id: 'f2', name: 'n', webViewLink: 'w', trashed: true }),
    ], []);
    expect(await drive.getFile('f1')).toEqual({ id: 'f1', name: 'n', webViewLink: 'w', size: 42 });
    expect(await drive.getFile('gone')).toBeNull();
    expect(await drive.getFile('f2')).toBeNull();
  });

  it('deleteFile moves the file to the trash; missing files are fine', async () => {
    const { drive, requests } = setup([jsonResponse(200, { id: 'f1' }), googleError(404, 'notFound')], []);
    await drive.deleteFile('f1');
    expect(requests[0]).toMatchObject({ method: 'PATCH', body: { trashed: true } });
    await expect(drive.deleteFile('f2')).resolves.toBeUndefined();
  });
});
