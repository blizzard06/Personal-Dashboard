/**
 * Firebase initialisation (live mode only; loaded via dynamic import). OWNER: data-builder.
 * - authDomain comes from VITE_FIREBASE_AUTH_DOMAIN and should be the HOSTING domain (so the auth
 *   iframe/redirect helper is same-origin; see docs/SETUP.md).
 * - Firestore uses persistentLocalCache + persistentMultipleTabManager (offline reads, pending
 *   writes survive reloads; rows with hasPendingWrites show "Not synced yet"). If IndexedDB is not
 *   available (some private windows) it falls back to the memory cache.
 * - ignoreUndefinedProperties so partial patches with `undefined` values never throw.
 * - wipeLocalData(): when the session ends by ANY route (this tab's Sign out, Sign out in another
 *   tab, revocation), terminate Firestore and clear its IndexedDB cache so titles, notes, links
 *   and profiles don't stay readable on the device; clearLeftoverLocalData() retries at start-up.
 */
import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import {
  clearIndexedDbPersistence, initializeFirestore, memoryLocalCache, persistentLocalCache, persistentMultipleTabManager, terminate, type Firestore,
} from 'firebase/firestore';
import type { FirebaseWebConfig } from '../../config';
import { localDataFlags } from '../localDataFlags';

export interface FirebaseHandles { app: FirebaseApp; auth: Auth; db: Firestore }

let handles: FirebaseHandles | null = null;

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB != null;
  } catch {
    return false;
  }
}

/** Initialises (once) and returns the Firebase app, Auth and Firestore. */
export function initFirebase(cfg: FirebaseWebConfig): FirebaseHandles {
  if (handles) return handles;
  const app = getApps().length ? getApp() : initializeApp({
    apiKey: cfg.apiKey,
    authDomain: cfg.authDomain,
    projectId: cfg.projectId,
    appId: cfg.appId,
  });
  const auth = getAuth(app);
  let db: Firestore;
  try {
    db = initializeFirestore(app, {
      localCache: hasIndexedDb()
        ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
        : memoryLocalCache(),
      ignoreUndefinedProperties: true,
    });
  } catch (e) {
    console.warn('Firestore persistent cache unavailable; using the memory cache.', e);
    db = initializeFirestore(app, { localCache: memoryLocalCache(), ignoreUndefinedProperties: true });
  }
  handles = { app, auth, db };
  return handles;
}

/**
 * Removes the Firestore offline cache from this device. `started`: Firestore has been used in this
 * tab, so it is terminated first (the tab must then reload). Returns false when it could not be
 * cleared (another open tab keeps the cache in use); the flag then makes the sign-in page say so,
 * and the next tab that starts signed out tries again (clearLeftoverLocalData).
 */
export async function wipeLocalData(h: FirebaseHandles, started = true): Promise<boolean> {
  try {
    if (started) await terminate(h.db);
    await clearIndexedDbPersistence(h.db);
    localDataFlags.markCleared();
    return true;
  } catch (e) {
    console.warn('Could not clear the offline cache (another tab may still be open):', e);
    localDataFlags.markWipeFailed();
    return false;
  } finally {
    if (started && handles?.db === h.db) handles = null;
  }
}

/**
 * At start-up with nobody signed in: if an earlier session left a cache here (signed out in
 * another tab, revoked, or an earlier clear failed), clear it now. Firestore hasn't started in
 * this tab yet, so no terminate (and no reload) is needed.
 */
export async function clearLeftoverLocalData(h: FirebaseHandles): Promise<void> {
  if (!localDataFlags.isPresent() && !localDataFlags.wipeFailed()) return;
  await wipeLocalData(h, false);
}
