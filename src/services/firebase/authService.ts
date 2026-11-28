/**
 * Firebase Auth (Google provider) → AuthService. OWNER: data-builder.
 * - signIn: signInWithPopup; fallback signInWithRedirect when the popup is blocked or in iOS
 *   standalone mode. Scopes: openid email profile only.
 * - Session.role from roleForEmail(email, allowedEmails) and only when email_verified; else null.
 * - authTime from the ID token's auth_time claim (epoch seconds).
 * - onChange calls back once with the initial state (onAuthStateChanged semantics).
 */
import type { AuthService } from '../backend';
import type { FirebaseHandles } from './firebaseApp';

export function createAuthService(h: FirebaseHandles, opts: { allowedEmails: string[] }): AuthService {
  throw new Error('not implemented: createAuthService');
}
