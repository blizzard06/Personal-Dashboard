/**
 * Runtime configuration parsed from Vite env vars (see .env.example).
 * Demo mode: VITE_DEMO === '1' OR any Firebase config value missing.
 */
import type { Role } from './domain/types';

export interface FirebaseWebConfig { apiKey: string; authDomain: string; projectId: string; appId: string }

export interface AppConfig {
  /** True when the app must use createDemoBackend(). */
  isDemo: boolean;
  /** Why demo mode is on: 'flag' (VITE_DEMO=1), 'missing-config' (Firebase env incomplete), null in live mode. */
  demoReason: 'flag' | 'missing-config' | null;
  /** Firebase web config, or null when incomplete. */
  firebase: FirebaseWebConfig | null;
  /** OAuth web client ID for the GIS token client; null when unset. */
  googleClientId: string | null;
  /** The two allowlisted emails, lower-cased, A first then B. May be empty in demo mode. */
  allowedEmails: string[];
  /** Public app URL without trailing slash; used in alert-event deep links. */
  appUrl: string;
}

export type EnvLike = Record<string, string | boolean | undefined>;

function str(env: EnvLike, key: string): string {
  const v = env[key];
  return typeof v === 'string' ? v.trim() : '';
}

/** Parses a comma/space separated email list, lower-cased, de-duplicated, order kept. */
export function parseEmailList(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const e = part.trim().toLowerCase();
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

/** Pure parser (unit-testable). */
export function parseConfig(env: EnvLike, fallbackOrigin = ''): AppConfig {
  const fb = {
    apiKey: str(env, 'VITE_FIREBASE_API_KEY'),
    authDomain: str(env, 'VITE_FIREBASE_AUTH_DOMAIN'),
    projectId: str(env, 'VITE_FIREBASE_PROJECT_ID'),
    appId: str(env, 'VITE_FIREBASE_APP_ID'),
  };
  const firebaseComplete = Boolean(fb.apiKey && fb.authDomain && fb.projectId && fb.appId);
  const demoFlag = str(env, 'VITE_DEMO') === '1';
  const isDemo = demoFlag || !firebaseComplete;
  const appUrl = (str(env, 'VITE_APP_URL') || fallbackOrigin).replace(/\/+$/, '');
  return {
    isDemo,
    demoReason: demoFlag ? 'flag' : !firebaseComplete ? 'missing-config' : null,
    firebase: firebaseComplete ? fb : null,
    googleClientId: str(env, 'VITE_GOOGLE_CLIENT_ID') || null,
    allowedEmails: parseEmailList(str(env, 'VITE_ALLOWED_EMAILS')),
    appUrl,
  };
}

/**
 * Role for an email by position in the allowlist (index 0 → 'A', 1 → 'B'); null when not allowed.
 * The real authorisation is in firestore.rules; this only decides which screen to show.
 */
export function roleForEmail(email: string | null | undefined, allowedEmails: string[]): Role | null {
  if (!email) return null;
  const i = allowedEmails.indexOf(email.trim().toLowerCase());
  return i === 0 ? 'A' : i === 1 ? 'B' : null;
}

function currentOrigin(): string {
  try {
    return typeof window !== 'undefined' ? window.location.origin : '';
  } catch {
    return '';
  }
}

/** The app's configuration, parsed once from import.meta.env. */
export const config: AppConfig = parseConfig(import.meta.env as unknown as EnvLike, currentOrigin());
