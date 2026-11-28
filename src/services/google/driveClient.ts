/**
 * Google Drive v3 REST client (drive.file scope only). OWNER: alerts-builder.
 * - ensureOwnFolder: finds (appProperties hdKind='folder') or creates the user's own app folder.
 * - shareWithReader: permissions.create {type:'user', role:'reader'} with sendNotificationEmail=false.
 * - upload: resumable upload (uploadType=resumable) with progress, AbortSignal, retry on 5xx;
 *   403 storageQuotaExceeded → GoogleApiError kind 'storageFull'.
 * - getFile: fields id,name,webViewLink,size; 404 → null.
 */
import type { DriveClient } from '../backend';
import type { GoogleClientOptions } from './calendarClient';

export function createDriveClient(opts: GoogleClientOptions): DriveClient {
  throw new Error('not implemented: createDriveClient');
}
