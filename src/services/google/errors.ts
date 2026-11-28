/**
 * Google API error type + classification. OWNER: alerts-builder.
 * Every Google call (live clients AND the demo fakes) throws GoogleApiError on HTTP failure.
 */
export type GoogleErrorKind =
  | 'auth'         // 401, invalid/expired token, invalid_grant → "Reconnect Google"
  | 'scope'        // 403 insufficientPermissions / ACCESS_TOKEN_SCOPE_INSUFFICIENT → "Permission missing"
  | 'forbidden'    // 403 other (no access to that calendar/file)
  | 'notFound'     // 404
  | 'gone'         // 410 (deleted)
  | 'conflict'     // 409 (duplicate event id)
  | 'rateLimit'    // 429, 403 rateLimitExceeded/userRateLimitExceeded
  | 'storageFull'  // 403 storageQuotaExceeded
  | 'server'       // 5xx
  | 'network'      // fetch failed / offline / aborted
  | 'popupClosed'  // GIS popup closed or blocked by the user
  | 'other';

export class GoogleApiError extends Error {
  readonly status: number;
  /** Google `error.errors[0].reason` / `error.status` when present. */
  readonly reason: string | null;
  readonly kind: GoogleErrorKind;
  constructor(status: number, message: string, reason: string | null = null, kind?: GoogleErrorKind) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
    this.reason = reason;
    this.kind = kind ?? kindFor(status, reason);
  }
}

function kindFor(status: number, reason: string | null): GoogleErrorKind {
  const r = (reason ?? '').toLowerCase();
  if (status === 0) return 'network';
  if (status === 401 || r === 'invalid_grant' || r === 'autherror') return 'auth';
  if (status === 403) {
    if (r.includes('scope') || r === 'insufficientpermissions') return 'scope';
    if (r.includes('ratelimit')) return 'rateLimit';
    if (r.includes('storagequota')) return 'storageFull';
    return 'forbidden';
  }
  if (status === 404) return 'notFound';
  if (status === 409) return 'conflict';
  if (status === 410) return 'gone';
  if (status === 429) return 'rateLimit';
  if (status >= 500) return 'server';
  return 'other';
}

/** Classifies any thrown value. Non-GoogleApiError TypeErrors (fetch) and AbortErrors → 'network'. */
export function classifyGoogleError(e: unknown): GoogleErrorKind {
  if (e instanceof GoogleApiError) return e.kind;
  if (e instanceof TypeError) return 'network';
  if (e && typeof e === 'object' && 'name' in e && (e as { name: unknown }).name === 'AbortError') return 'network';
  return 'other';
}

/** True when the fix is "Reconnect Google" (auth) or re-granting a scope. */
export function isAuthProblem(e: unknown): boolean {
  const k = classifyGoogleError(e);
  return k === 'auth' || k === 'scope';
}

/** True for errors worth retrying with exponential backoff. */
export function isRetryable(e: unknown): boolean {
  const k = classifyGoogleError(e);
  return k === 'rateLimit' || k === 'server' || k === 'network';
}

/** Builds a GoogleApiError from a failed fetch Response (reads the JSON error body when possible). */
export async function googleErrorFromResponse(res: Response): Promise<GoogleApiError> {
  let message = `Google request failed (${res.status})`;
  let reason: string | null = null;
  try {
    const body = (await res.json()) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } | string; error_description?: string };
    if (typeof body.error === 'string') {
      reason = body.error;
      message = body.error_description ?? body.error;
    } else if (body.error) {
      message = body.error.message ?? message;
      reason = body.error.errors?.[0]?.reason ?? body.error.status ?? null;
    }
  } catch {
    /* non-JSON body */
  }
  return new GoogleApiError(res.status, message, reason);
}

/** Plain user-facing copy: what went wrong and how to fix it. */
export function userMessageFor(e: unknown): string {
  switch (classifyGoogleError(e)) {
    case 'auth': return 'Your Google connection has expired. Tap Reconnect Google.';
    case 'scope': return 'Google permission is missing. Tap Reconnect Google and tick every box.';
    case 'forbidden': return "Google says you don't have access to that. Check the sharing settings in Setup & Health.";
    case 'notFound': return "Google couldn't find that item. It may have been deleted.";
    case 'gone': return 'That item was deleted in Google.';
    case 'conflict': return 'Google already has that item.';
    case 'rateLimit': return 'Google is busy. Trying again shortly.';
    case 'storageFull': return 'Your Google storage is full. Free up space in Google Drive, then try again.';
    case 'server': return 'Google is having trouble right now. Try again in a minute.';
    case 'network': return "Couldn't reach Google. Check your connection and try again.";
    case 'popupClosed': return 'The Google window was closed before you finished. Tap to try again.';
    default: return e instanceof Error && e.message ? e.message : 'Something went wrong talking to Google.';
  }
}
