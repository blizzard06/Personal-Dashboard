/** Test helpers for the Google REST clients: a scripted fetch and a token broker stub. OWNER: alerts-builder. */
import type { GoogleScopeSet, TokenBroker } from '../../backend';
import { GoogleApiError } from '../errors';

export interface Recorded { url: string; method: string; headers: Record<string, string>; body: unknown }

type Reply = Response | Error | ((req: Recorded) => Response | Error);

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

export function googleError(status: number, reason: string, message = 'error'): Response {
  return jsonResponse(status, { error: { code: status, message, errors: [{ reason, message }] } });
}

/** fetch that answers from a queue, in order, and records every request. */
export function scriptedFetch(replies: Reply[]) {
  const requests: Recorded[] = [];
  const queue = [...replies];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    const h = init?.headers;
    if (h && typeof h === 'object' && !(h instanceof Headers) && !Array.isArray(h)) Object.assign(headers, h);
    const req: Recorded = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    requests.push(req);
    const next = queue.shift();
    if (!next) throw new Error(`unexpected request ${req.method} ${req.url}`);
    const r = typeof next === 'function' ? next(req) : next;
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fetch;
  return { fetchImpl, requests, remaining: () => queue.length };
}

export class StubTokens implements TokenBroker {
  invalidated: string[] = [];
  tokens: Partial<Record<GoogleScopeSet, string>> = { calendar: 'cal-token', drive: 'drive-token' };
  hasToken(set: GoogleScopeSet) {
    return this.tokens[set] != null;
  }
  async getToken(set: GoogleScopeSet) {
    const t = this.tokens[set];
    if (!t) throw new GoogleApiError(401, 'no token', 'no_token', 'auth');
    return t;
  }
  grantedScopes() {
    return [];
  }
  /** Scopes per token, for whoAmI(token). */
  scopes: Record<string, string[]> = {};
  confirm() {}
  async reject() {}
  scopesOf(token: string) {
    return this.scopes[token] ?? [];
  }
  onChange() {
    return () => {};
  }
  async disconnect() {
    this.tokens = {};
  }
  invalidate(token: string) {
    this.invalidated.push(token);
    for (const k of Object.keys(this.tokens) as GoogleScopeSet[]) if (this.tokens[k] === token) delete this.tokens[k];
  }
}

export const noSleep = async () => {};
