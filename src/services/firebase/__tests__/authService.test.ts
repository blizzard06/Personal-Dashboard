import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../../backend';
import type { FirebaseHandles } from '../firebaseApp';

const fb = vi.hoisted(() => ({
  stateCb: null as null | ((u: unknown) => void),
  popup: vi.fn(),
  redirect: vi.fn(),
  signOut: vi.fn(),
  getRedirectResult: vi.fn(() => Promise.resolve(null)),
}));

vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: class { setCustomParameters() {} },
  getRedirectResult: fb.getRedirectResult,
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => { fb.stateCb = cb; return () => {}; },
  signInWithPopup: fb.popup,
  signInWithRedirect: fb.redirect,
  signOut: fb.signOut,
}));

const { createAuthService, isIosStandalone, authErrorMessage } = await import('../authService');

const ALLOWED = ['asha@example.com', 'ben@example.com'];
const handles = { app: {}, auth: {}, db: {} } as unknown as FirebaseHandles;

function user(email: string, claims: Record<string, unknown> = {}) {
  return {
    uid: `uid-${email}`, email, emailVerified: true,
    getIdTokenResult: async () => ({
      claims: { email_verified: true, auth_time: 1_800_000_123, firebase: { sign_in_provider: 'google.com' }, ...claims },
      authTime: new Date(1_800_000_000_000).toUTCString(), signInProvider: 'google.com',
    }),
  };
}

async function sessionAfter(u: unknown): Promise<Session | null> {
  const auth = createAuthService(handles, { allowedEmails: ALLOWED });
  const seen: (Session | null)[] = [];
  auth.onChange((s) => seen.push(s));
  fb.stateCb?.(u);
  await vi.waitFor(() => expect(seen.length).toBe(1));
  return seen[0] ?? null;
}

const codeError = (code: string) => Object.assign(new Error(code), { code });

afterEach(() => {
  vi.clearAllMocks();
});

describe('createAuthService', () => {
  it('reports the initial state once it is known, and immediately to late subscribers', async () => {
    const auth = createAuthService(handles, { allowedEmails: ALLOWED });
    const early = vi.fn();
    auth.onChange(early);
    expect(early).not.toHaveBeenCalled();
    fb.stateCb?.(null);
    expect(early).toHaveBeenCalledWith(null);
    const late = vi.fn();
    auth.onChange(late);
    expect(late).toHaveBeenCalledWith(null);
    expect(auth.current()).toBeNull();
  });

  it('gives an allowlisted, verified Google account its role and auth_time', async () => {
    expect(await sessionAfter(user('Ben@Example.com'))).toEqual({ uid: 'uid-Ben@Example.com', email: 'ben@example.com', role: 'B', authTime: 1_800_000_123 });
  });

  it('gives no role to strangers, unverified emails and other providers', async () => {
    expect((await sessionAfter(user('eve@example.com')))?.role).toBeNull();
    expect((await sessionAfter({ ...user('asha@example.com', { email_verified: false }), emailVerified: false }))?.role).toBeNull();
    expect((await sessionAfter(user('asha@example.com', { firebase: { sign_in_provider: 'password' } })))?.role).toBeNull();
  });

  it('falls back to auth_time from the token result date when the claim is missing', async () => {
    expect((await sessionAfter(user('asha@example.com', { auth_time: undefined })))?.authTime).toBe(1_800_000_000);
  });

  it('uses a popup, and a redirect when the popup is blocked', async () => {
    const auth = createAuthService(handles, { allowedEmails: ALLOWED });
    fb.popup.mockResolvedValueOnce({});
    await auth.signIn();
    expect(fb.popup).toHaveBeenCalledTimes(1);
    expect(fb.redirect).not.toHaveBeenCalled();
    fb.popup.mockRejectedValueOnce(codeError('auth/popup-blocked'));
    fb.redirect.mockResolvedValueOnce(undefined);
    await auth.signIn();
    expect(fb.redirect).toHaveBeenCalledTimes(1);
  });

  it('explains a closed popup without redirecting', async () => {
    const auth = createAuthService(handles, { allowedEmails: ALLOWED });
    fb.popup.mockRejectedValueOnce(codeError('auth/popup-closed-by-user'));
    await expect(auth.signIn()).rejects.toThrow(/closed before you finished/);
    expect(fb.redirect).not.toHaveBeenCalled();
  });

  it('goes straight to a redirect in iOS standalone mode', async () => {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    Object.defineProperty(nav, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', configurable: true });
    Object.defineProperty(nav, 'standalone', { value: true, configurable: true });
    try {
      const auth = createAuthService(handles, { allowedEmails: ALLOWED });
      fb.redirect.mockResolvedValueOnce(undefined);
      await auth.signIn();
      expect(fb.redirect).toHaveBeenCalledTimes(1);
      expect(fb.popup).not.toHaveBeenCalled();
    } finally {
      delete (nav as { userAgent?: string }).userAgent;
      delete nav.standalone;
    }
  });
});

describe('createAuthService: local data clean-up when the session ends', () => {
  it('runs afterSignOut when the session ends by ANY route (e.g. Sign out in another tab), once', async () => {
    const afterSignOut = vi.fn(async () => {});
    const whenStartedSignedOut = vi.fn(async () => {});
    const auth = createAuthService(handles, { allowedEmails: ALLOWED, afterSignOut, whenStartedSignedOut });
    const seen: (Session | null)[] = [];
    auth.onChange((s) => seen.push(s));
    fb.stateCb?.(user('asha@example.com'));
    await vi.waitFor(() => expect(seen.length).toBe(1));
    // Another tab signs out: Firebase reports null here without this tab's signOut().
    fb.stateCb?.(null);
    expect(afterSignOut).toHaveBeenCalledTimes(1);
    fb.stateCb?.(null);
    expect(afterSignOut).toHaveBeenCalledTimes(1);
    expect(whenStartedSignedOut).not.toHaveBeenCalled();
  });

  it("this tab's Sign out waits for the same single clean-up", async () => {
    const afterSignOut = vi.fn(async () => {});
    const auth = createAuthService(handles, { allowedEmails: ALLOWED, afterSignOut });
    const seen: (Session | null)[] = [];
    auth.onChange((s) => seen.push(s));
    fb.stateCb?.(user('asha@example.com'));
    await vi.waitFor(() => expect(seen.length).toBe(1));
    fb.signOut.mockImplementationOnce(async () => { fb.stateCb?.(null); });
    await auth.signOut();
    expect(afterSignOut).toHaveBeenCalledTimes(1);
  });

  it('starting signed out clears a cache an earlier session left (no afterSignOut)', async () => {
    const afterSignOut = vi.fn(async () => {});
    const whenStartedSignedOut = vi.fn(async () => {});
    createAuthService(handles, { allowedEmails: ALLOWED, afterSignOut, whenStartedSignedOut });
    fb.stateCb?.(null);
    expect(whenStartedSignedOut).toHaveBeenCalledTimes(1);
    expect(afterSignOut).not.toHaveBeenCalled();
  });
});

describe('isIosStandalone', () => {
  const nav = (userAgent: string, extra: Record<string, unknown> = {}) => ({ userAgent, maxTouchPoints: 0, ...extra }) as unknown as Navigator;
  it('detects iPhone and iPad home-screen apps only', () => {
    expect(isIosStandalone(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', { standalone: true }))).toBe(true);
    expect(isIosStandalone(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', { standalone: true, maxTouchPoints: 5 }))).toBe(true);
    expect(isIosStandalone(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'))).toBe(false);
    expect(isIosStandalone(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', { standalone: true }))).toBe(false);
    expect(isIosStandalone(nav('Mozilla/5.0 (Linux; Android 15)', { standalone: true }))).toBe(false);
    expect(isIosStandalone(undefined)).toBe(false);
  });
});

describe('authErrorMessage', () => {
  it('says what went wrong and how to fix it', () => {
    expect(authErrorMessage(codeError('auth/unauthorized-domain'))).toMatch(/Authorised domains/);
    expect(authErrorMessage(codeError('auth/network-request-failed'))).toMatch(/connection/);
    expect(authErrorMessage(new Error('Other'))).toBe('Other');
  });
});
