/**
 * Google API error type + classification. OWNER: alerts-builder.
 * Every Google call (live clients AND the demo fakes) throws GoogleApiError on HTTP failure.
 *
 * Classification (critique "Google API error handling"): by HTTP status AND the `reason` in the
 * error body:
 * - 401 / authError / invalid_grant / invalid_token        → 'auth'        ("Reconnect Google")
 * - 403 insufficientPermissions / ACCESS_TOKEN_SCOPE_INSUFFICIENT → 'scope' ("Permission missing")
 * - 403 rateLimitExceeded / userRateLimitExceeded / quota, 429 → 'rateLimit' (backoff)
 * - 403 storageQuotaExceeded                                → 'storageFull'
 * - 403 other (e.g. requiredAccessLevel)                    → 'forbidden'
 * - 403/404 on a specific calendar (list / insert)          → 'sharingRevoked' (set by the client,
 *   carries `calendarId`): "Sharing of <calendar> was removed or changed" → Setup, stop retrying it.
 * - 404 → 'notFound', 409 → 'conflict', 410 → 'gone', 5xx → 'server'
 * - fetch failure / offline / aborted → 'network'; GIS popup closed or blocked → 'popupClosed'.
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
  | 'sharingRevoked' // 403/404 for a whole calendar: the partner removed or changed sharing
  | 'server'       // 5xx
  | 'network'      // fetch failed / offline / aborted
  | 'popupClosed'  // GIS popup closed or blocked by the user
  | 'other';

/** Which resource a failed call was about (for 'sharingRevoked' and better copy). */
export interface GoogleErrorContext {
  calendarId?: string | null;
  fileId?: string | null;
}

export class GoogleApiError extends Error {
  readonly status: number;
  /** Google `error.errors[0].reason` / `error.status` when present. */
  readonly reason: string | null;
  readonly kind: GoogleErrorKind;
  /** Calendar the call was about, when known. */
  readonly calendarId: string | null;
  /** Drive file the call was about, when known. */
  readonly fileId: string | null;
  constructor(status: number, message: string, reason: string | null = null, kind?: GoogleErrorKind, context: GoogleErrorContext = {}) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
    this.reason = reason;
    this.kind = kind ?? kindFor(status, reason);
    this.calendarId = context.calendarId ?? null;
    this.fileId = context.fileId ?? null;
  }
}

function kindFor(status: number, reason: string | null): GoogleErrorKind {
  const r = (reason ?? '').toLowerCase();
  if (r === 'popup_closed' || r === 'popup_failed_to_open') return 'popupClosed';
  if (status === 0) return 'network';
  if (status === 401 || r === 'invalid_grant' || r === 'autherror' || r === 'invalid_token' || r === 'unauthenticated') return 'auth';
  if (status === 403 || status === 400) {
    if (r.includes('scope') || r === 'insufficientpermissions') return 'scope';
    if (status === 403) {
      if (r.includes('ratelimit') || r === 'quotaexceeded' || r === 'dailylimitexceeded') return 'rateLimit';
      if (r.includes('storagequota')) return 'storageFull';
      return 'forbidden';
    }
  }
  if (status === 404) return 'notFound';
  if (status === 409) return 'conflict';
  if (status === 410) return 'gone';
  if (status === 429) return 'rateLimit';
  if (status >= 500) return 'server';
  return 'other';
}

/** True for a DOMException/Error named AbortError (fetch/XHR aborted via AbortSignal). */
export function isAbortError(e: unknown): boolean {
  return !!e && typeof e === 'object' && 'name' in e && (e as { name: unknown }).name === 'AbortError';
}

/** Classifies any thrown value. Non-GoogleApiError TypeErrors (fetch) and AbortErrors → 'network'. */
export function classifyGoogleError(e: unknown): GoogleErrorKind {
  if (e instanceof GoogleApiError) return e.kind;
  if (e instanceof TypeError) return 'network';
  if (isAbortError(e)) return 'network';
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

/** True when the browser says it is offline. */
export function isOffline(): boolean {
  try {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  } catch {
    return false;
  }
}

/** The error thrown when a call is not attempted because the device is offline. */
export function offlineError(context: GoogleErrorContext = {}): GoogleApiError {
  return new GoogleApiError(0, "You're offline, so Google can't be reached.", 'offline', 'network', context);
}

/** The error thrown when fetch itself fails (DNS, connection reset, CORS). */
export function networkError(context: GoogleErrorContext = {}): GoogleApiError {
  return new GoogleApiError(0, "Couldn't reach Google.", 'network', 'network', context);
}

type ErrorBody = {
  error?: { code?: number; message?: string; status?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] } | string;
  error_description?: string;
};

/** Builds a GoogleApiError from a status and an already-parsed (or raw text) error body. */
export function googleErrorFromBody(status: number, body: unknown, context: GoogleErrorContext = {}): GoogleApiError {
  let message = `Google request failed (${status})`;
  let reason: string | null = null;
  let parsed: ErrorBody | null = null;
  if (typeof body === 'string') {
    try {
      parsed = JSON.parse(body) as ErrorBody;
    } catch {
      parsed = null;
    }
  } else if (body && typeof body === 'object') {
    parsed = body as ErrorBody;
  }
  if (parsed) {
    if (typeof parsed.error === 'string') {
      reason = parsed.error;
      message = parsed.error_description ?? parsed.error;
    } else if (parsed.error && typeof parsed.error === 'object') {
      const err = parsed.error;
      message = err.message ?? message;
      const detailReason = err.details?.find((d) => typeof d.reason === 'string')?.reason ?? null;
      const first = err.errors?.[0]?.reason ?? null;
      // ErrorInfo.reason (e.g. ACCESS_TOKEN_SCOPE_INSUFFICIENT) is more specific than the legacy
      // reason for scope problems; otherwise prefer the legacy reason (rateLimitExceeded, …).
      reason = detailReason && /scope/i.test(detailReason) ? detailReason : first ?? detailReason ?? err.status ?? null;
    }
  }
  return new GoogleApiError(status, message, reason, undefined, context);
}

/** Builds a GoogleApiError from a failed fetch Response (reads the JSON error body when possible). */
export async function googleErrorFromResponse(res: Response, context: GoogleErrorContext = {}): Promise<GoogleApiError> {
  let text = '';
  try {
    text = await res.text();
  } catch {
    /* body unreadable */
  }
  return googleErrorFromBody(res.status, text, context);
}

/**
 * Re-labels a 403 'forbidden' or 404 'notFound' on a whole calendar as 'sharingRevoked' (with the
 * calendar id). Other errors are returned unchanged.
 */
export function asSharingRevoked(e: unknown, calendarId: string): unknown {
  if (!(e instanceof GoogleApiError)) return e;
  if (e.kind !== 'forbidden' && e.kind !== 'notFound') return e;
  return new GoogleApiError(e.status, e.message, e.reason, 'sharingRevoked', { calendarId });
}

/** Plain user-facing copy: what went wrong and how to fix it. */
export function userMessageFor(e: unknown): string {
  switch (classifyGoogleError(e)) {
    case 'auth': return 'Your Google connection has expired. Tap Reconnect Google.';
    case 'scope': return 'Google permission is missing. Tap Reconnect Google and tick every box.';
    case 'forbidden': return "Google says you don't have access to that. Check the sharing settings in Setup & Health.";
    case 'sharingRevoked': return 'Sharing of that calendar was removed or changed, so alerts there are paused. Open Setup & Health to fix it.';
    case 'notFound': return "Google couldn't find that item. It may have been deleted.";
    case 'gone': return 'That item was deleted in Google.';
    case 'conflict': return 'Google already has that item.';
    case 'rateLimit': return 'Google is busy. Trying again shortly.';
    case 'storageFull': return 'Your Google storage is full. Free up space in Google Drive, then try again.';
    case 'server': return 'Google is having trouble right now. Try again in a minute.';
    case 'network':
      if (isAbortError(e)) return 'Cancelled.';
      return isOffline() ? "You're offline. Reconnect to the internet and try again." : "Couldn't reach Google. Check your connection and try again.";
    case 'popupClosed': return 'The Google window was closed before you finished. Tap to try again.';
    default: return e instanceof Error && e.message ? e.message : 'Something went wrong talking to Google.';
  }
}
