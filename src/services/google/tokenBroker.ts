/**
 * Google Identity Services token model, tokens in JS memory only. OWNER: alerts-builder.
 * - Loads https://accounts.google.com/gsi/client lazily (never in demo mode): the load starts when
 *   the broker is created (live backend only) so it is ready before the first tap.
 * - getToken(set, {interactive:true}) MUST be invoked synchronously inside a user tap (no await
 *   before it); it opens the GIS popup with incremental scopes (include_granted_scopes) and the
 *   session email as login_hint. One token client per scope set (initTokenClient), created on
 *   first use. Every request also asks for 'openid email' so whoAmI() can read the account.
 * - getToken(set, {interactive:false}) resolves only with a cached, unexpired token; otherwise it
 *   rejects with GoogleApiError(401, ..., kind 'auth').
 * - A freshly granted token is held UNVERIFIED: getToken(interactive) resolves with it, but
 *   hasToken / non-interactive getToken / grantedScopes ignore it and onChange does not fire until
 *   confirm(token) (googleGrant calls it after the account check passes). reject(token) drops it
 *   (and revokes it on a wrong account). So nothing (reconciler, calendar fetch, Drive health)
 *   can use a token before whoAmI() has proved it belongs to the signed-in person.
 * - A confirmed token serves every scope set it fully covers; a token that lacks some scopes is
 *   still returned (googleGrant then reports the missing ones).
 * - Expiry is tracked (60 s safety margin); onChange fires when a token is granted, expires,
 *   is rejected by Google (invalidate) or is disconnected.
 * - disconnect() revokes the token(s) (google.accounts.oauth2.revoke) and clears memory; a popup
 *   still open is rejected, and its answer (if it still arrives) is revoked and dropped.
 */
import type { GoogleScopeSet, TokenBroker, Unsub } from '../backend';
import { GoogleApiError } from './errors';
import { SCOPES } from './scopes';

export interface TokenBrokerOptions {
  clientId: string;
  /** Email of the signed-in Firebase user, passed as login_hint. */
  loginHint: () => string | null;
  /** Override for tests: resolves once window.google.accounts.oauth2 is available. */
  loadGis?: () => Promise<void>;
  now?: () => number;
}

export const GIS_SRC = 'https://accounts.google.com/gsi/client';
/** Tokens count as expired this long before Google's expiry. */
export const EXPIRY_MARGIN_MS = 60_000;
/** Identity scopes added to every request so the account can be checked (whoAmI). */
export const IDENTITY_SCOPES = ['openid', 'email'] as const;
const ALL_SETS: readonly GoogleScopeSet[] = ['calendar', 'drive'];

// ---- Minimal GIS typings (only what we use) ----
export interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}
export interface GisTokenClientConfig {
  client_id: string;
  scope: string;
  include_granted_scopes?: boolean;
  login_hint?: string;
  prompt?: string;
  callback: (resp: GisTokenResponse) => void;
  error_callback?: (err: { type?: string; message?: string }) => void;
}
export interface GisTokenClient {
  requestAccessToken(override?: { prompt?: string; login_hint?: string; scope?: string; include_granted_scopes?: boolean }): void;
}
export interface GisOauth2 {
  initTokenClient(config: GisTokenClientConfig): GisTokenClient;
  hasGrantedAllScopes?(resp: GisTokenResponse, first: string, ...rest: string[]): boolean;
  revoke?(token: string, done?: (r: unknown) => void): void;
}

export function gisOauth2(): GisOauth2 | null {
  const w = globalThis as unknown as { google?: { accounts?: { oauth2?: GisOauth2 } } };
  return w.google?.accounts?.oauth2 ?? null;
}

interface TokenRecord { accessToken: string; expiresAt: number; scopes: string[]; verified: boolean }

export function createTokenBroker(opts: TokenBrokerOptions): TokenBroker & { invalidate(token: string): void } {
  const now = opts.now ?? (() => Date.now());
  const load = opts.loadGis ?? loadGisScript;
  const listeners = new Set<() => void>();
  let records: TokenRecord[] = [];
  const clients = new Map<GoogleScopeSet, GisTokenClient>();
  const pending = new Map<GoogleScopeSet, { resolve: (t: string) => void; reject: (e: unknown) => void; generation: number }>();
  /** Bumped by disconnect(): a popup answer that arrives after it belongs to the earlier session and is dropped. */
  let generation = 0;
  const inflight = new Map<GoogleScopeSet, Promise<string>>();
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;
  let loadPromise: Promise<void> | null = null;
  /** After a disconnect (e.g. wrong account), let the person pick the account again. */
  let forceSelectAccount = false;

  const emit = () => {
    for (const l of [...listeners]) {
      try {
        l();
      } catch (e) {
        console.warn('Token listener failed:', e);
      }
    }
  };

  const isValid = (r: TokenRecord) => r.expiresAt - EXPIRY_MARGIN_MS > now();
  const isUsable = (r: TokenRecord) => r.verified && isValid(r);
  const covers = (r: TokenRecord, set: GoogleScopeSet) => SCOPES[set].every((s) => r.scopes.includes(s));

  /** Drops expired records; true when a VERIFIED one went (listeners care only about those). */
  function prune(): boolean {
    const goneVerified = records.some((r) => r.verified && !isValid(r));
    records = records.filter(isValid);
    return goneVerified;
  }

  function scheduleExpiry() {
    if (expiryTimer) clearTimeout(expiryTimer);
    expiryTimer = null;
    if (records.length === 0) return;
    const soonest = Math.min(...records.map((r) => r.expiresAt - EXPIRY_MARGIN_MS));
    const delay = Math.max(0, soonest - now());
    expiryTimer = setTimeout(() => {
      expiryTimer = null;
      if (prune()) emit();
      scheduleExpiry();
    }, Math.min(delay, 2_147_000_000));
  }

  function validFor(set: GoogleScopeSet): TokenRecord | null {
    let best: TokenRecord | null = null;
    for (const r of records) {
      if (!isUsable(r) || !covers(r, set)) continue;
      if (!best || r.expiresAt > best.expiresAt) best = r;
    }
    return best;
  }

  function ensureLoaded(): Promise<void> {
    if (gisOauth2()) return Promise.resolve();
    if (!loadPromise) {
      loadPromise = load().catch((e: unknown) => {
        loadPromise = null;
        throw e;
      });
    }
    return loadPromise;
  }

  function scopeString(set: GoogleScopeSet, also: readonly GoogleScopeSet[] = []): string {
    return [...new Set([...IDENTITY_SCOPES, ...SCOPES[set], ...also.flatMap((a) => SCOPES[a])])].join(' ');
  }

  function onResponse(set: GoogleScopeSet, resp: GisTokenResponse) {
    const p = pending.get(set);
    pending.delete(set);
    if (!p || p.generation !== generation) {
      // Nobody is waiting any more (disconnected / signed out while the popup was open): never
      // keep a token taken for an earlier session.
      if (resp.access_token) void revokeAll([resp.access_token]);
      return;
    }
    if (resp.error || !resp.access_token) {
      const reason = resp.error ?? 'no_token';
      const kind = reason === 'access_denied' ? 'scope' : reason === 'popup_closed' || reason === 'popup_failed_to_open' ? 'popupClosed' : 'auth';
      const message = resp.error_description ?? (reason === 'access_denied' ? 'Google access was not granted.' : 'Google did not return a token.');
      p?.reject(new GoogleApiError(kind === 'popupClosed' ? 0 : 401, message, reason, kind));
      return;
    }
    const scopes = (resp.scope ?? '').split(/\s+/).filter(Boolean);
    const expiresIn = Number(resp.expires_in ?? 3600);
    const known = records.find((r) => r.accessToken === resp.access_token);
    if (known) {
      // Same token again (GIS reuses a live grant): keep its verified state, refresh its expiry.
      known.expiresAt = now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000;
      known.scopes = scopes;
    } else {
      // Held unverified: invisible to hasToken/onChange until confirm().
      records.push({
        accessToken: resp.access_token,
        expiresAt: now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000,
        scopes,
        verified: false,
      });
    }
    scheduleExpiry();
    p?.resolve(resp.access_token);
  }

  function clientFor(oauth2: GisOauth2, set: GoogleScopeSet): GisTokenClient {
    const existing = clients.get(set);
    if (existing) return existing;
    const hint = opts.loginHint();
    const client = oauth2.initTokenClient({
      client_id: opts.clientId,
      scope: scopeString(set),
      include_granted_scopes: true,
      ...(hint ? { login_hint: hint } : {}),
      callback: (resp) => onResponse(set, resp),
      error_callback: (err) => {
        const p = pending.get(set);
        pending.delete(set);
        const type = err?.type ?? 'unknown';
        p?.reject(new GoogleApiError(0, type === 'popup_failed_to_open' ? 'The Google window was blocked. Allow pop-ups and try again.' : 'The Google window was closed before you finished.', type, 'popupClosed'));
      },
    });
    clients.set(set, client);
    return client;
  }

  /** Opens the GIS popup now (synchronously). */
  function requestNow(oauth2: GisOauth2, set: GoogleScopeSet, also: readonly GoogleScopeSet[]): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const previous = pending.get(set);
      if (previous) previous.reject(new GoogleApiError(0, 'Superseded by a new Google request.', 'popup_closed', 'popupClosed'));
      pending.set(set, { resolve, reject, generation });
      try {
        const hint = opts.loginHint();
        clientFor(oauth2, set).requestAccessToken({
          ...(hint ? { login_hint: hint } : {}),
          prompt: forceSelectAccount ? 'select_account' : '',
          include_granted_scopes: true,
          ...(also.length > 0 ? { scope: scopeString(set, also) } : {}),
        });
      } catch (e) {
        pending.delete(set);
        reject(e instanceof GoogleApiError ? e : new GoogleApiError(0, 'Could not open the Google window.', 'popup_failed_to_open', 'popupClosed'));
      }
    });
  }

  function getToken(set: GoogleScopeSet, o: { interactive: boolean; alsoFor?: GoogleScopeSet[] }): Promise<string> {
    const also = (o.alsoFor ?? []).filter((a) => a !== set && validFor(a) == null);
    const cached = validFor(set);
    if (cached && also.length === 0) return Promise.resolve(cached.accessToken);
    if (!o.interactive) {
      return Promise.reject(new GoogleApiError(401, 'Not connected to Google yet. Tap Load calendar or Reconnect Google.', 'no_token', 'auth'));
    }
    const running = inflight.get(set);
    if (running) return running;
    const oauth2 = gisOauth2();
    // Synchronous path when GIS is ready (the normal case: it is preloaded). Otherwise load first;
    // the browser may then block the popup, which surfaces as 'popupClosed' ("tap to try again").
    const p = oauth2 ? requestNow(oauth2, set, also) : ensureLoaded().then(() => {
      const loaded = gisOauth2();
      if (!loaded) throw new GoogleApiError(0, "Couldn't load Google sign-in. Check your connection.", 'gis_unavailable', 'network');
      return requestNow(loaded, set, also);
    });
    inflight.set(set, p);
    const clear = () => {
      if (inflight.get(set) === p) inflight.delete(set);
    };
    p.then(clear, clear);
    return p;
  }

  async function revokeAll(tokens: string[]): Promise<void> {
    const oauth2 = gisOauth2();
    if (!oauth2?.revoke) return;
    await Promise.all(tokens.map((t) => new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3000);
      try {
        oauth2.revoke?.(t, () => {
          clearTimeout(timer);
          resolve();
        });
      } catch {
        clearTimeout(timer);
        resolve();
      }
    })));
  }

  // Lazy preload (live mode only constructs this broker).
  queueMicrotask(() => {
    ensureLoaded().catch(() => {
      /* retried on the next getToken */
    });
  });

  return {
    hasToken(set) {
      return validFor(set) != null;
    },
    getToken,
    grantedScopes() {
      const out = new Set<string>();
      for (const r of records) if (isUsable(r)) r.scopes.forEach((s) => out.add(s));
      return [...out];
    },
    confirm(token) {
      const rec = records.find((r) => r.accessToken === token);
      if (!rec || rec.verified) return;
      rec.verified = true;
      forceSelectAccount = false;
      // Keep older verified tokens only for the sets this one does not cover.
      const coveredSets = ALL_SETS.filter((s) => covers(rec, s));
      records = records.filter((r) => r === rec || (isValid(r) && !coveredSets.some((s) => covers(r, s))));
      scheduleExpiry();
      emit();
    },
    async reject(token, o) {
      const rec = records.find((r) => r.accessToken === token);
      records = records.filter((r) => r.accessToken !== token);
      scheduleExpiry();
      if (o?.revoke) {
        forceSelectAccount = true;
        clients.clear();
        await revokeAll([token]);
      }
      if (rec?.verified) emit();
    },
    scopesOf(token) {
      return [...(records.find((r) => r.accessToken === token)?.scopes ?? [])];
    },
    onChange(cb): Unsub {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    invalidate(token) {
      const wasVerified = records.some((r) => r.accessToken === token && r.verified);
      const before = records.length;
      records = records.filter((r) => r.accessToken !== token);
      if (records.length !== before) {
        scheduleExpiry();
        if (wasVerified) emit();
      }
    },
    async disconnect() {
      const tokens = [...new Set(records.map((r) => r.accessToken))];
      generation += 1;
      const waiting = [...pending.values()];
      pending.clear();
      inflight.clear();
      for (const w of waiting) w.reject(new GoogleApiError(401, 'You were signed out while Google was open. Try again.', 'disconnected', 'auth'));
      records = [];
      clients.clear();
      forceSelectAccount = true;
      scheduleExpiry();
      await revokeAll(tokens);
      emit();
    },
  };
}

let gisLoad: Promise<void> | null = null;

/** Injects the GIS client script once; resolves when loaded. */
export function loadGisScript(): Promise<void> {
  if (gisOauth2()) return Promise.resolve();
  if (gisLoad) return gisLoad;
  const p = new Promise<void>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new GoogleApiError(0, 'Google sign-in needs a browser.', 'gis_unavailable', 'network'));
      return;
    }
    const fail = () => reject(new GoogleApiError(0, "Couldn't load Google sign-in. Check your connection and try again.", 'gis_load_failed', 'network'));
    const timer = setTimeout(fail, 15_000);
    const ok = () => {
      clearTimeout(timer);
      if (gisOauth2()) resolve();
      else fail();
    };
    let script = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SRC}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = GIS_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', ok, { once: true });
    script.addEventListener('error', () => {
      clearTimeout(timer);
      script?.remove();
      fail();
    }, { once: true });
  });
  gisLoad = p.catch((e: unknown) => {
    gisLoad = null;
    throw e;
  });
  return gisLoad;
}

export type { GoogleScopeSet };
