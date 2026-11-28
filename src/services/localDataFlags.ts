/**
 * Small flags in localStorage (no firebase import, so the sign-in page and demo bundle can read
 * them). They hold no household data, only "is there a cache to clear?" and "why were you signed out?".
 * Every access is wrapped: storage can be missing or blocked (private windows), and then the flags
 * simply read as unset.
 */
const PRESENT = 'duo.localData.present';
const WIPE_FAILED = 'duo.localData.wipeFailed';
const SIGNED_OUT_REASON = 'duo.signedOutReason';

function get(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function set(key: string, value: string | null): void {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch { /* storage unavailable */ }
}

export const localDataFlags = {
  /** A member session ran here, so the offline cache may hold household data. */
  markPresent: () => set(PRESENT, '1'),
  isPresent: () => get(PRESENT) === '1',
  /** The cache was cleared (or there was none). */
  markCleared: () => { set(PRESENT, null); set(WIPE_FAILED, null); },
  /** Clearing failed (usually another open tab still uses it): shown on the sign-in page. */
  markWipeFailed: () => set(WIPE_FAILED, '1'),
  wipeFailed: () => get(WIPE_FAILED) === '1',
  /** Why the last session ended when it wasn't this tab's own Sign out (e.g. "Sign out other devices"). */
  setSignedOutReason: (reason: 'revoked' | null) => set(SIGNED_OUT_REASON, reason),
  signedOutReason: (): 'revoked' | null => (get(SIGNED_OUT_REASON) === 'revoked' ? 'revoked' : null),
};
