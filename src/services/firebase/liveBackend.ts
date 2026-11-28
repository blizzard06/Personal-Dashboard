/**
 * Live Backend wiring (Firebase + Google). Imported ONLY via dynamic import from createBackend.ts,
 * so demo builds never load firebase. OWNER: data-builder.
 */
import type { Backend } from '../backend';
import type { AppConfig } from '../../config';
import { clearLeftoverLocalData, initFirebase, wipeLocalData } from './firebaseApp';
import { localDataFlags } from '../localDataFlags';
import { createAuthService } from './authService';
import { createFirestoreStore } from './firestoreStore';
import { createTokenBroker } from '../google/tokenBroker';
import { createCalendarClient } from '../google/calendarClient';
import { createDriveClient } from '../google/driveClient';

export function createLiveBackend(cfg: AppConfig): Backend {
  if (!cfg.firebase) throw new Error('Firebase config is missing; the app should be in demo mode.');
  if (!cfg.googleClientId) throw new Error('VITE_GOOGLE_CLIENT_ID is missing.');
  const handles = initFirebase(cfg.firebase);
  const auth = createAuthService(handles, {
    allowedEmailHashes: cfg.allowedEmailHashes,
    allowedEmails: cfg.allowedEmails,
    // Nothing of the household stays readable on the device after the session ends, however it
    // ended (this tab, another tab, revocation).
    afterSignOut: async () => {
      await wipeLocalData(handles);
      try { window.location.reload(); } catch { /* not in a browser */ }
    },
    whenStartedSignedOut: () => clearLeftoverLocalData(handles),
  });
  auth.onChange((s) => { if (s?.role) localDataFlags.markPresent(); });
  const store = createFirestoreStore(handles, auth);
  const tokens = createTokenBroker({ clientId: cfg.googleClientId, loginHint: () => auth.current()?.email ?? null });
  const calendar = createCalendarClient({ tokens });
  const drive = createDriveClient({ tokens });
  return { mode: 'live', auth, store, tokens, calendar, drive };
}
