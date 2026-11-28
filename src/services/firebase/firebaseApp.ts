/**
 * Firebase initialisation (live mode only; loaded via dynamic import). OWNER: data-builder.
 * - authDomain comes from VITE_FIREBASE_AUTH_DOMAIN and should be the HOSTING domain (so the auth
 *   iframe/redirect helper is same-origin; see docs/SETUP.md).
 * - Firestore uses persistentLocalCache + persistentMultipleTabManager (offline reads, pending
 *   writes survive reloads; rows with hasPendingWrites show "Not synced yet"). If IndexedDB is not
 *   available (some private windows) it falls back to the memory cache.
 * - ignoreUndefinedProperties so partial patches with `undefined` values never throw.
 * - wipeLocalData(): on sign-out, terminate Firestore and clear its IndexedDB cache so titles,
 *   notes, links and profiles don't stay readable on the device.
 */
import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import {
  clearIndexedDbPersistence, initializeFirestore, memoryLocalCache, persistentLocalCache, persistentMultipleTabManager, terminate, type Firestore,
} from 'firebase/firestore';
import type { FirebaseWebConfig } from '../../config';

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
 * Removes the Firestore offline cache from this device (call after signing out, then reload).
 * Another open tab keeps the cache in use: then it is cleared when the last tab signs out.
 */
export async function wipeLocalData(h: FirebaseHandles): Promise<void> {
  try {
    await terminate(h.db);
    await clearIndexedDbPersistence(h.db);
  } catch (e) {
    console.warn('Could not clear the offline cache (another tab may still be open):', e);
  } finally {
    if (handles?.db === h.db) handles = null;
  }
}
