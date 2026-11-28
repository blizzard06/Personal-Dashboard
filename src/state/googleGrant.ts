/**
 * The one place that asks Google for a token interactively (shared).
 * requestGrant() calls tokens.getToken(set, {interactive:true}) SYNCHRONOUSLY as its first
 * statement, so it must itself be called synchronously inside a tap handler (no await before it).
 * After the grant: calls whoAmI(token) on the JUST-GRANTED token (still unverified in the broker,
 * so nothing can use it yet) and compares with the session email (and the bound googleSub); only
 * then confirm()s it, checks that token's own scopes, and binds googleSub on first connect.
 * Fails closed when there is no session email, or when the Firebase session at the end is not
 * the one the tap happened in (sign-out / another account while the popup was open).
 */
import type { Backend, GoogleScopeSet } from '../services/backend';
import type { UserProfile } from '../domain/types';
import { classifyGoogleError, userMessageFor } from '../services/google/errors';
import { missingScopes } from '../services/google/scopes';
import { googleSignals } from './signals';

export type ConnectError =
  | { kind: 'wrong-account'; expectedEmail: string; gotEmail: string; message: string }
  | { kind: 'scope-missing'; missing: string[]; message: string }
  | { kind: 'popup-closed'; message: string }
  | { kind: 'failed'; message: string };

export type ConnectResult = { ok: true } | { ok: false; error: ConnectError };

export interface GrantContext { sessionEmail: string | null; myProfile: UserProfile | null }

export interface GrantOptions {
  /** Ask for these scope sets in the same popup (one popup per tap), e.g. Drive + Calendar on an upload with an expiry date. */
  alsoFor?: GoogleScopeSet[];
}

export function requestGrant(backend: Backend, ctx: GrantContext, set: GoogleScopeSet, opts: GrantOptions = {}): Promise<ConnectResult> {
  // MUST be the first statement: GIS needs the popup opened inside the user gesture.
  const tokenPromise = backend.tokens.getToken(set, opts.alsoFor?.length ? { interactive: true, alsoFor: opts.alsoFor } : { interactive: true });
  // The Firebase session the tap happened in: the token may only go live in that same session.
  const tapSession = backend.auth.current();
  return (async (): Promise<ConnectResult> => {
    let token: string;
    try {
      token = await tokenPromise;
    } catch (e) {
      const message = userMessageFor(e);
      return { ok: false, error: classifyGoogleError(e) === 'popupClosed' ? { kind: 'popup-closed', message } : { kind: 'failed', message } };
    }
    // The token is still UNVERIFIED in the broker (nothing else can use it). Check THIS token's
    // account, not whichever older token another scope set holds.
    let who: { email: string; sub: string | null };
    try {
      who = await backend.calendar.whoAmI(token);
    } catch (e) {
      try { await backend.tokens.reject(token); } catch { /* ignore */ }
      googleSignals.report(e, set);
      return { ok: false, error: { kind: 'failed', message: userMessageFor(e) } };
    }
    const expected = ctx.sessionEmail?.toLowerCase() ?? null;
    // Fail closed: no session to compare with, or the session changed (sign-out, another account
    // signed in from another tab) while the popup was open.
    const nowSession = backend.auth.current();
    if (expected == null || !tapSession || !nowSession || nowSession.uid !== tapSession.uid || nowSession.email.toLowerCase() !== expected) {
      try { await backend.tokens.reject(token, { revoke: true }); } catch { /* ignore */ }
      return { ok: false, error: { kind: 'failed', message: 'You were signed out or switched accounts while Google was open. Sign in and try again.' } };
    }
    const wrongEmail = who.email.toLowerCase() !== expected;
    const wrongSub = ctx.myProfile?.googleSub != null && who.sub != null && ctx.myProfile.googleSub !== who.sub;
    if (wrongEmail || wrongSub) {
      try { await backend.tokens.reject(token, { revoke: true }); } catch { /* ignore */ }
      try { await backend.tokens.disconnect(); } catch { /* ignore */ }
      const expectedEmail = ctx.sessionEmail ?? '';
      googleSignals.setProblem({ kind: 'wrong-account', expectedEmail, gotEmail: who.email });
      return {
        ok: false,
        error: { kind: 'wrong-account', expectedEmail, gotEmail: who.email, message: `Wrong Google account selected — pick ${expectedEmail}` },
      };
    }
    // Right account: only now does the token become visible (hasToken, onChange → reconciler etc.).
    backend.tokens.confirm(token);
    const granted = backend.tokens.scopesOf(token);
    const missing = [...new Set([set, ...(opts.alsoFor ?? [])])].flatMap((s) => (backend.tokens.hasToken(s) && s !== set ? [] : missingScopes(s, granted)));
    if (missing.length > 0) {
      googleSignals.setProblem({ kind: 'scope', set, missing });
      return { ok: false, error: { kind: 'scope-missing', missing, message: 'Some permissions were not granted. Tap Reconnect Google and tick every box.' } };
    }
    if (ctx.myProfile && ctx.myProfile.googleSub == null && who.sub) {
      try {
        await backend.store.updateMyProfile({ googleSub: who.sub, primaryCalendarId: ctx.myProfile.primaryCalendarId ?? who.email });
      } catch { /* non-fatal; retried next connect */ }
    }
    googleSignals.clear();
    return { ok: true };
  })();
}

/**
 * For Save handlers: if there is no calendar token yet, start the interactive grant NOW (inside the
 * tap) and return its promise; otherwise null. Never throws.
 */
export function startCalendarGestureIfNeeded(backend: Backend, ctx: GrantContext): Promise<ConnectResult> | null {
  if (backend.tokens.hasToken('calendar')) return null;
  try {
    return requestGrant(backend, ctx, 'calendar').catch((e: unknown) => ({ ok: false as const, error: { kind: 'failed' as const, message: userMessageFor(e) } }));
  } catch (e) {
    return Promise.resolve({ ok: false, error: { kind: 'failed', message: userMessageFor(e) } });
  }
}
