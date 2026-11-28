/**
 * Google Identity Services token model, tokens in JS memory only. OWNER: alerts-builder.
 * - Loads https://accounts.google.com/gsi/client lazily (never in demo mode).
 * - getToken(set, {interactive:true}) MUST be invoked synchronously inside a user tap (no await
 *   before it); it opens the GIS popup with incremental scopes (include_granted_scopes) and the
 *   session email as login_hint.
 * - getToken(set, {interactive:false}) resolves only with a cached, unexpired token; otherwise it
 *   rejects with GoogleApiError(401, ..., kind 'auth').
 * - onChange fires when a token is granted, expires or is disconnected.
 * - disconnect() revokes the token (google.accounts.oauth2.revoke) and clears memory.
 */
import type { GoogleScopeSet, TokenBroker } from '../backend';

export interface TokenBrokerOptions {
  clientId: string;
  /** Email of the signed-in Firebase user, passed as login_hint. */
  loginHint: () => string | null;
  /** Override for tests: resolves once window.google.accounts.oauth2 is available. */
  loadGis?: () => Promise<void>;
  now?: () => number;
}

export function createTokenBroker(opts: TokenBrokerOptions): TokenBroker {
  throw new Error('not implemented: createTokenBroker');
}

/** Injects the GIS client script once; resolves when loaded. */
export function loadGisScript(): Promise<void> {
  throw new Error('not implemented: loadGisScript');
}

export type { GoogleScopeSet };
