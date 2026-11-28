/**
 * Backup export: JSON download + CSV (tasks, categories) uploaded to the user's own Drive folder.
 * OWNER: ui-docs-setup-builder. Pure builders plus thin browser/Drive helpers.
 * Note: DriveClient has no "convert to Google Sheet" option in v1; the CSV is uploaded as text/csv
 * (Drive can open it in Sheets).
 */
import type { Category, DocumentRecord, Household, ISOTimestamp, Role, Task, UserProfile } from '../domain/types';
import type { DriveClient, DriveFileInfo } from './backend';

export interface BackupData {
  exportedAt: ISOTimestamp;
  schemaVersion: 1;
  household: Household | null;
  profiles: Partial<Record<Role, UserProfile>>;
  categories: Category[];
  tasks: Task[];
  documents: DocumentRecord[];
}

/** Assembles the backup object (profiles stripped of googleSub). */
export function buildBackup(input: Omit<BackupData, 'exportedAt' | 'schemaVersion'>, now: Date): BackupData {
  throw new Error('not implemented: buildBackup');
}

/** Pretty JSON string of a backup. */
export function backupToJson(data: BackupData): string {
  throw new Error('not implemented: backupToJson');
}

/** RFC 4180 CSV of tasks with readable columns (title, list, assignees by name, category breadcrumb, due, status, done by). */
export function tasksToCsv(tasks: Task[], categories: Category[], profiles: Partial<Record<Role, UserProfile>>): string {
  throw new Error('not implemented: tasksToCsv');
}

/** RFC 4180 CSV of categories (name, parent, emoji, archived). */
export function categoriesToCsv(categories: Category[]): string {
  throw new Error('not implemented: categoriesToCsv');
}

/** "duo-dashboard-backup-2026-11-28.json" */
export function backupFileName(now: Date, ext: 'json' | 'csv', kind?: string): string {
  throw new Error('not implemented: backupFileName');
}

/** Triggers a browser download of `content` (Blob + object URL). */
export function downloadText(content: string, filename: string, mime: string): void {
  throw new Error('not implemented: downloadText');
}

/** Uploads a CSV into the user's own folder via DriveClient.upload. */
export function uploadCsvToDrive(drive: DriveClient, csv: string, opts: { folderId: string; name: string }): Promise<DriveFileInfo> {
  throw new Error('not implemented: uploadCsvToDrive');
}
