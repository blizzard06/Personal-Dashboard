/**
 * Firebase initialisation (live mode only; loaded via dynamic import). OWNER: data-builder.
 * Firestore with persistentLocalCache + persistentMultipleTabManager.
 */
import type { FirebaseApp } from 'firebase/app';
import type { Auth } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import type { FirebaseWebConfig } from '../../config';

export interface FirebaseHandles { app: FirebaseApp; auth: Auth; db: Firestore }

/** Initialises (once) and returns the Firebase app, Auth and Firestore. */
export function initFirebase(cfg: FirebaseWebConfig): FirebaseHandles {
  throw new Error('not implemented: initFirebase');
}
