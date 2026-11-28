import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GoogleApiError, asSharingRevoked, classifyGoogleError, googleErrorFromBody, googleErrorFromResponse, isAuthProblem, isRetryable, userMessageFor,
} from '../errors';
import { googleError, jsonResponse } from './helpers';

afterEach(() => vi.unstubAllGlobals());

describe('GoogleApiError classification', () => {
  it.each([
    [401, 'authError', 'auth'],
    [400, 'invalid_grant', 'auth'],
    [403, 'insufficientPermissions', 'scope'],
    [403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'scope'],
    [403, 'rateLimitExceeded', 'rateLimit'],
    [403, 'userRateLimitExceeded', 'rateLimit'],
    [429, null, 'rateLimit'],
    [403, 'storageQuotaExceeded', 'storageFull'],
    [403, 'requiredAccessLevel', 'forbidden'],
    [403, 'forbidden', 'forbidden'],
    [404, 'notFound', 'notFound'],
    [409, 'duplicate', 'conflict'],
    [410, 'deleted', 'gone'],
    [500, null, 'server'],
    [503, 'backendError', 'server'],
    [0, null, 'network'],
    [0, 'popup_closed', 'popupClosed'],
    [418, null, 'other'],
  ] as const)('%i %s → %s', (status, reason, kind) => {
    expect(new GoogleApiError(status, 'x', reason).kind).toBe(kind);
  });

  it('classifies thrown non-Google values', () => {
    expect(classifyGoogleError(new TypeError('Failed to fetch'))).toBe('network');
    expect(classifyGoogleError(new DOMException('aborted', 'AbortError'))).toBe('network');
    expect(classifyGoogleError(new Error('boom'))).toBe('other');
    expect(classifyGoogleError('nope')).toBe('other');
  });

  it('auth/scope are auth problems; rate limit, 5xx and network are retryable', () => {
    expect(isAuthProblem(new GoogleApiError(401, 'x'))).toBe(true);
    expect(isAuthProblem(new GoogleApiError(403, 'x', 'insufficientPermissions'))).toBe(true);
    expect(isAuthProblem(new GoogleApiError(403, 'x', 'forbidden'))).toBe(false);
    expect(isRetryable(new GoogleApiError(429, 'x'))).toBe(true);
    expect(isRetryable(new GoogleApiError(502, 'x'))).toBe(true);
    expect(isRetryable(new TypeError('x'))).toBe(true);
    expect(isRetryable(new GoogleApiError(409, 'x'))).toBe(false);
  });

  it('marks a 403/404 on a calendar as sharingRevoked with the calendar id', () => {
    const e = asSharingRevoked(new GoogleApiError(404, 'Not Found', 'notFound'), 'cal-b') as GoogleApiError;
    expect(e.kind).toBe('sharingRevoked');
    expect(e.calendarId).toBe('cal-b');
    expect(isAuthProblem(e)).toBe(false);
    const auth = new GoogleApiError(401, 'x');
    expect(asSharingRevoked(auth, 'cal-b')).toBe(auth);
  });
});

describe('parsing Google error bodies', () => {
  it('reads the legacy errors[0].reason', async () => {
    const e = await googleErrorFromResponse(googleError(403, 'rateLimitExceeded', 'Rate Limit Exceeded'));
    expect(e).toMatchObject({ status: 403, reason: 'rateLimitExceeded', kind: 'rateLimit', message: 'Rate Limit Exceeded' });
  });

  it('prefers ErrorInfo ACCESS_TOKEN_SCOPE_INSUFFICIENT', async () => {
    const e = await googleErrorFromResponse(jsonResponse(403, {
      error: { code: 403, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', errors: [{ reason: 'insufficientPermissions' }], details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] },
    }));
    expect(e.kind).toBe('scope');
    expect(e.reason).toBe('ACCESS_TOKEN_SCOPE_INSUFFICIENT');
  });

  it('reads OAuth-style string errors and non-JSON bodies', async () => {
    expect(googleErrorFromBody(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })).toMatchObject({ kind: 'auth', message: 'Token has been expired or revoked.' });
    expect(googleErrorFromBody(502, '<html>bad gateway</html>')).toMatchObject({ kind: 'server', reason: null });
  });

  it('carries context', () => {
    expect(googleErrorFromBody(404, '', { fileId: 'f1' }).fileId).toBe('f1');
  });
});

describe('userMessageFor', () => {
  it('says what went wrong and how to fix it', () => {
    expect(userMessageFor(new GoogleApiError(401, 'x'))).toMatch(/Reconnect Google/);
    expect(userMessageFor(new GoogleApiError(403, 'x', 'storageQuotaExceeded'))).toMatch(/storage is full/);
    expect(userMessageFor(new GoogleApiError(404, 'x', null, 'sharingRevoked'))).toMatch(/Setup & Health/);
    vi.stubGlobal('navigator', { onLine: false });
    expect(userMessageFor(new TypeError('Failed to fetch'))).toMatch(/offline/);
  });
});
