/**
 * Shared fetch helper for the Google REST clients. OWNER: alerts-builder.
 * - Bearer token from TokenBroker.getToken(set, {interactive:false}) (never interactive here).
 * - Exponential backoff with jitter on 429 / 403 rate limits / 5xx / network failures
 *   (5xx and network only for idempotent calls), honouring Retry-After. Max 3 attempts.
 * - 401 → the token is dropped from the broker (when it supports it) and GoogleApiError 'auth'.
 * - Offline (navigator.onLine === false) → GoogleApiError 'network' without trying.
 * - Every fetch uses cache: 'no-store' (events / file metadata are never persisted).
 */
import type { GoogleScopeSet, TokenBroker } from '../backend';
import {
  GoogleApiError, googleErrorFromResponse, isAbortError, isOffline, networkError, offlineError, type GoogleErrorContext,
} from './errors';

/** A TokenBroker that can forget a token Google rejected (the live broker implements this). */
export interface InvalidatingTokenBroker extends TokenBroker {
  invalidate(token: string): void;
}

export function canInvalidate(t: TokenBroker): t is InvalidatingTokenBroker {
  return typeof (t as Partial<InvalidatingTokenBroker>).invalidate === 'function';
}

export interface HttpDeps {
  tokens: TokenBroker;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
}

export const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8000;

export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Delay before retry number `attempt` (1-based): 500 ms, 1 s, 2 s … capped, plus up to 250 ms jitter. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1)) + Math.floor(random() * 250);
}

/** Retry-After header in ms (seconds or HTTP date), capped at 10 s; null when absent/invalid. */
export function retryAfterMs(header: string | null, nowMs: number = Date.now()): number | null {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(10_000, secs * 1000);
  const at = Date.parse(header);
  if (Number.isFinite(at)) return Math.min(10_000, Math.max(0, at - nowMs));
  return null;
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export function withQuery(url: string, query: Query = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    params.append(k, String(v));
  }
  const qs = params.toString();
  if (!qs) return url;
  return url + (url.includes('?') ? '&' : '?') + qs;
}

export interface RequestOptions {
  set: GoogleScopeSet;
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  query?: Query;
  /** JSON body (serialised here). */
  body?: unknown;
  headers?: Record<string, string>;
  /** Safe to repeat after a 5xx / network failure (default: true for GET/PATCH/PUT/DELETE). */
  idempotent?: boolean;
  context?: GoogleErrorContext;
  /** Drop the token from the broker on 401 (default true). */
  invalidateOnAuth?: boolean;
  /** Use exactly this bearer (e.g. a just-granted, not yet verified token) instead of asking the broker. */
  token?: string;
  signal?: AbortSignal;
  maxAttempts?: number;
}

/** Performs the request with retries; resolves with an OK Response or throws GoogleApiError. */
export async function googleRequest(deps: HttpDeps, url: string, opts: RequestOptions): Promise<Response> {
  const method = opts.method ?? 'GET';
  const idempotent = opts.idempotent ?? method !== 'POST';
  const maxAttempts = Math.max(1, opts.maxAttempts ?? MAX_ATTEMPTS);
  const fullUrl = withQuery(url, opts.query);
  const ctx = opts.context ?? {};
  for (let attempt = 1; ; attempt++) {
    if (opts.signal?.aborted) throw abortError();
    if (isOffline()) throw offlineError(ctx);
    const token = opts.token ?? await deps.tokens.getToken(opts.set, { interactive: false });
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, ...(opts.headers ?? {}) };
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json; charset=UTF-8';
      body = JSON.stringify(opts.body);
    }
    let res: Response;
    try {
      // no-store: Calendar/Drive JSON must never land in the browser's disk cache.
      res = await deps.fetchImpl(fullUrl, { method, headers, body, signal: opts.signal, cache: 'no-store' });
    } catch (e) {
      if (isAbortError(e)) throw e;
      const err = isOffline() ? offlineError(ctx) : networkError(ctx);
      if (idempotent && attempt < maxAttempts && !isOffline()) {
        await deps.sleep(backoffMs(attempt, deps.random));
        continue;
      }
      throw err;
    }
    if (res.ok) return res;
    const err = await googleErrorFromResponse(res, ctx);
    if (err.kind === 'auth' && opts.invalidateOnAuth !== false && canInvalidate(deps.tokens)) deps.tokens.invalidate(token);
    const retryable = err.kind === 'rateLimit' || (idempotent && err.kind === 'server');
    if (retryable && attempt < maxAttempts) {
      await deps.sleep(retryAfterMs(res.headers.get('Retry-After')) ?? backoffMs(attempt, deps.random));
      continue;
    }
    throw err;
  }
}

/** googleRequest + JSON body. Empty bodies (204) resolve to `{}`. */
export async function googleJson<T>(deps: HttpDeps, url: string, opts: RequestOptions): Promise<T> {
  const res = await googleRequest(deps, url, opts);
  if (res.status === 204) return {} as T;
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new GoogleApiError(res.status, 'Google sent a response the dashboard could not read.', 'badJson', 'other', opts.context ?? {});
  }
}

export function abortError(): Error {
  try {
    return new DOMException('The operation was cancelled.', 'AbortError');
  } catch {
    const e = new Error('The operation was cancelled.');
    e.name = 'AbortError';
    return e;
  }
}
