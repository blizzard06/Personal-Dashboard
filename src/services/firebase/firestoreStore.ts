/**
 * Firestore → DataStore. OWNER: data-builder.
 * Collections: users/{uid}, household/main, categories/{id}, tasks/{id}, documents/{id},
 * reconcilerLog/{autoId}. No hard deletes (deletedAt). Every write sets updatedAt (ISO).
 * - watchProfiles maps users docs by role. updateMyProfile writes users/{my uid} (creating it with
 *   defaultProfile() on first sign-in is the store's job).
 * - watchCategories seeds starterCategorySeed() with deterministic ids when the first SERVER
 *   snapshot is empty (idempotent set; safe on two devices).
 * - watchTasks reports SnapshotMeta {fromCache, hasPendingWrites} (includeMetadataChanges).
 * - getTaskFromServer uses getDocFromServer (never the cache).
 */
import type { AuthService, DataStore } from '../backend';
import type { FirebaseHandles } from './firebaseApp';

export function createFirestoreStore(h: FirebaseHandles, auth: AuthService): DataStore {
  throw new Error('not implemented: createFirestoreStore');
}
