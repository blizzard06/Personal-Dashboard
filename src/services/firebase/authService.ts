/**
 * Firebase Auth (Google provider) → AuthService. OWNER: data-builder.
 * - signIn: signInWithPopup; falls back to signInWithRedirect when the popup is blocked / not
 *   supported, and goes straight to redirect in iOS standalone (home-screen) mode where popups break.
 *   Scopes: Firebase's defaults for Google (openid email profile) only — Calendar/Drive are separate
 *   incremental grants through the token broker.
 * - Session.role from roleForEmail(email, allowedEmails), and only when the email is verified and the
 *   sign-in provider is google.com (the rules require both); otherwise role null → PrivatePage.
 * - authTime = the ID token's auth_time claim (epoch seconds); signOutOtherDevices writes it.
 * - onChange calls back once with the initial state as soon as it is known (onAuthStateChanged
 *   semantics), then on every change.
 */
import {
  GoogleAuthProvider, getRedirectResult, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut as fbSignOut,
  type User,
} from 'firebase/auth';
import type { AuthService, Session, Unsub } from '../backend';
import { roleForEmail, roleForEmailHash } from '../../config';
import type { FirebaseHandles } from './firebaseApp';

/** True on iPhone/iPad when launched from the home screen (popups do not work there). */
export function isIosStandalone(nav: Navigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined): boolean {
  if (!nav) return false;
  try {
    const ua = nav.userAgent ?? '';
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1);
    if (!ios) return false;
    const legacy = (nav as Navigator & { standalone?: boolean }).standalone === true;
    const displayMode = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(display-mode: standalone)').matches;
    return legacy || displayMode;
  } catch {
    return false;
  }
}

const REDIRECT_CODES = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
]);

function codeOf(e: unknown): string {
  return e && typeof e === 'object' && 'code' in e && typeof (e as { code: unknown }).code === 'string' ? (e as { code: string }).code : '';
}

/** Plain copy for a Firebase Auth error: what went wrong and how to fix it. */
export function authErrorMessage(e: unknown): string {
  switch (codeOf(e)) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return 'The Google window was closed before you finished. Tap Sign in with Google to try again.';
    case 'auth/network-request-failed':
      return "Couldn't reach Google. Check your connection and try again.";
    case 'auth/unauthorized-domain':
      return "This web address isn't allowed to sign in yet. Add it under Firebase Authentication → Settings → Authorised domains (see docs/SETUP.md).";
    case 'auth/too-many-requests':
      return 'Too many sign-in attempts. Wait a minute, then try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled in Firebase Authentication.';
    case 'auth/account-exists-with-different-credential':
      return 'This email is already linked to a different sign-in method. Sign in with Google using the same account as before.';
    default:
      return e instanceof Error && e.message ? e.message : 'Sign-in failed. Try again.';
  }
}

function authError(e: unknown): Error {
  const err = new Error(authErrorMessage(e));
  (err as Error & { code?: string }).code = codeOf(e) || undefined;
  return err;
}

function epochSeconds(raw: unknown, fallbackIso: string | undefined): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  const ms = fallbackIso ? Date.parse(fallbackIso) : NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

async function sessionFor(user: User, opts: AuthAllowlist): Promise<Session> {
  const email = (user.email ?? '').trim().toLowerCase();
  const res = await user.getIdTokenResult();
  const claims = res.claims as Record<string, unknown> & { firebase?: { sign_in_provider?: string } };
  const verified = claims.email_verified === true || user.emailVerified;
  const provider = claims.firebase?.sign_in_provider ?? res.signInProvider ?? null;
  const allowed = verified && provider === 'google.com';
  const role = !allowed ? null
    : opts.allowedEmailHashes?.length ? await roleForEmailHash(email, opts.allowedEmailHashes)
      : roleForEmail(email, opts.allowedEmails ?? []);
  return { uid: user.uid, email, role, authTime: epochSeconds(claims.auth_time, res.authTime) };
}

/** The allowlist: hashes in production builds (no plain addresses in the bundle); plain emails in tests. */
export interface AuthAllowlist {
  allowedEmailHashes?: string[]; allowedEmails?: string[];
  /**
   * The session ended, by ANY route: this tab's Sign out, Sign out in another tab, or the account
   * being signed out by Firebase. Called once per ended session (live backend: wipe the local
   * Firestore cache and reload).
   */
  afterSignOut?: () => Promise<void>;
  /** The first known state is "signed out" (live backend: clear a cache an earlier session left). */
  whenStartedSignedOut?: () => Promise<void>;
}

export function createAuthService(h: FirebaseHandles, opts: AuthAllowlist): AuthService {
  let current: Session | null = null;
  let known = false;
  let seq = 0;
  const listeners = new Set<(s: Session | null) => void>();
  const emit = () => listeners.forEach((cb) => {
    try {
      cb(current);
    } catch (e) {
      console.error('Auth listener failed', e);
    }
  });

  // Errors from a redirect sign-in come back here after the page reloads; success arrives via
  // onAuthStateChanged.
  getRedirectResult(h.auth).catch((e: unknown) => console.warn('Google sign-in (redirect) failed:', authErrorMessage(e)));

  let hadUser = false;
  let ending: Promise<void> | null = null;
  const sessionEnded = () => {
    ending ??= (opts.afterSignOut?.() ?? Promise.resolve()).catch((e: unknown) => console.warn('Clean-up after sign-out failed:', e));
    return ending;
  };

  onAuthStateChanged(h.auth, (user) => {
    const mySeq = ++seq;
    if (!user) {
      const wasKnown = known;
      current = null;
      known = true;
      emit();
      if (hadUser) {
        hadUser = false;
        void sessionEnded();
      } else if (!wasKnown) {
        opts.whenStartedSignedOut?.().catch((e: unknown) => console.warn('Clearing old local data failed:', e));
      }
      return;
    }
    hadUser = true;
    ending = null;
    sessionFor(user, opts).then(
      (s) => {
        if (mySeq !== seq) return;
        current = s;
        known = true;
        emit();
      },
      (e: unknown) => {
        if (mySeq !== seq) return;
        console.warn('Could not read the sign-in token; treating as signed out.', e);
        current = null;
        known = true;
        emit();
      },
    );
  });

  function provider(): GoogleAuthProvider {
    const p = new GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    return p;
  }

  return {
    current: () => current,
    onChange(cb): Unsub {
      listeners.add(cb);
      if (known) cb(current);
      return () => { listeners.delete(cb); };
    },
    async signIn() {
      if (isIosStandalone()) {
        await signInWithRedirect(h.auth, provider()).catch((e: unknown) => { throw authError(e); });
        return;
      }
      try {
        await signInWithPopup(h.auth, provider());
      } catch (e) {
        if (REDIRECT_CODES.has(codeOf(e))) {
          await signInWithRedirect(h.auth, provider()).catch((e2: unknown) => { throw authError(e2); });
          return;
        }
        throw authError(e);
      }
    },
    async signOut() {
      hadUser = true;
      await fbSignOut(h.auth);
      // onAuthStateChanged(null) starts the clean-up; wait for that same run.
      await sessionEnded();
    },
  };
}
