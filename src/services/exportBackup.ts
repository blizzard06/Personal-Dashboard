/**
 * Backup export: JSON download + CSV (tasks, categories) uploaded to the user's own Drive folder.
 * OWNER: ui-docs-setup-builder. Pure builders plus thin browser/Drive helpers.
 * - The JSON holds every record (soft-deleted ones included, so a restore can recover them), with
 *   profiles stripped of googleSub. No tokens exist outside memory, so none can leak into it.
 * - CSV is RFC 4180 (CRLF line ends, quotes doubled) with a leading "'" on cells starting with
 *   = + - @ so a spreadsheet never runs them as formulas.
 * - uploadCsvToDrive passes DriveClient.upload's `convertTo: 'sheet'`, so Drive converts the CSV
 *   into a Google Sheet.
 */
import type { Category, DocumentRecord, Household, ISOTimestamp, Role, Task, UserProfile } from '../domain/types';
import type { DriveClient, DriveFileInfo } from './backend';
import { DEMO_NAMES } from '../domain/defaults';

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
  const profiles: Partial<Record<Role, UserProfile>> = {};
  for (const role of ['A', 'B'] as const) {
    const p = input.profiles[role];
    if (p) profiles[role] = { ...p, googleSub: null };
  }
  return {
    exportedAt: now.toISOString(),
    schemaVersion: 1,
    household: input.household ? { ...input.household } : null,
    profiles,
    categories: [...input.categories],
    tasks: [...input.tasks],
    documents: [...input.documents],
  };
}

/** Pretty JSON string of a backup. */
export function backupToJson(data: BackupData): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** One CSV cell: formula-safe, quoted when needed. */
export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value == null) return '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csv(rows: (string | number | boolean | null | undefined)[][]): string {
  return `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function nameFor(role: Role, profiles: Partial<Record<Role, UserProfile>>): string {
  return profiles[role]?.displayName.trim().split(/\s+/)[0] || DEMO_NAMES[role];
}

function categoryPath(categories: Category[], id: string | null): string {
  if (!id) return '';
  const byId = new Map(categories.map((c) => [c.id, c]));
  const c = byId.get(id);
  if (!c) return '';
  const parent = c.parentId ? byId.get(c.parentId) : undefined;
  return parent ? `${parent.name} › ${c.name}` : c.name;
}

/** RFC 4180 CSV of tasks with readable columns (title, list, assignees by name, category breadcrumb, due, status, done by). */
export function tasksToCsv(tasks: Task[], categories: Category[], profiles: Partial<Record<Role, UserProfile>>): string {
  const listName = (t: Task) => (t.list === 'ours' ? 'Ours' : nameFor(t.list, profiles));
  const rows: (string | null)[][] = [
    ['Title', 'List', 'Assigned to', 'Category', 'Due date', 'Due time', 'Time zone', 'Status', 'Done by', 'Done at', 'Notes', 'Created at', 'Deleted at'],
  ];
  for (const t of tasks) {
    rows.push([
      t.title,
      listName(t),
      t.assignees.map((r) => nameFor(r, profiles)).join(' and '),
      categoryPath(categories, t.categoryId),
      t.dueDate,
      t.dueTime,
      t.timeZone,
      t.status === 'done' ? 'Done' : 'Open',
      t.completedBy ? nameFor(t.completedBy, profiles) : null,
      t.completedAt,
      t.notes,
      t.createdAt,
      t.deletedAt,
    ]);
  }
  return csv(rows);
}

/** RFC 4180 CSV of categories (name, parent, emoji, archived). */
export function categoriesToCsv(categories: Category[]): string {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const rows: (string | null)[][] = [['Name', 'Parent', 'Emoji', 'Archived', 'Deleted']];
  const sorted = [...categories].sort((a, b) => {
    const pa = a.parentId ? byId.get(a.parentId)?.sortOrder ?? 0 : a.sortOrder;
    const pb = b.parentId ? byId.get(b.parentId)?.sortOrder ?? 0 : b.sortOrder;
    if (pa !== pb) return pa - pb;
    if ((a.parentId == null) !== (b.parentId == null)) return a.parentId == null ? -1 : 1;
    return a.sortOrder - b.sortOrder;
  });
  for (const c of sorted) {
    rows.push([
      c.name,
      c.parentId ? byId.get(c.parentId)?.name ?? '' : '',
      c.emoji,
      c.archivedAt ? 'Yes' : 'No',
      c.deletedAt ? 'Yes' : 'No',
    ]);
  }
  return csv(rows);
}

/** "duo-dashboard-backup-2026-11-28.json"; with kind: "duo-dashboard-todos-2026-11-28.csv". Date in UTC. */
export function backupFileName(now: Date, ext: 'json' | 'csv', kind?: string): string {
  const date = now.toISOString().slice(0, 10);
  const safeKind = (kind ?? 'backup').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'backup';
  return `duo-dashboard-${safeKind}-${date}.${ext}`;
}

/** Triggers a browser download of `content` (Blob + object URL). */
export function downloadText(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    // Give the browser a moment to start the download before revoking.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Uploads a CSV into the user's own folder via DriveClient.upload (asks Drive to convert it to a Sheet where supported). */
export function uploadCsvToDrive(drive: DriveClient, csvText: string, opts: { folderId: string; name: string }): Promise<DriveFileInfo> {
  const file = new File([csvText], opts.name.endsWith('.csv') ? opts.name : `${opts.name}.csv`, { type: 'text/csv' });
  // Extra option understood by the live client (see file header); typed via a widened variable so
  // the DriveClient interface stays unchanged.
  const uploadOpts: Parameters<DriveClient['upload']>[1] = {
    folderId: opts.folderId,
    name: opts.name.replace(/\.csv$/i, ''),
    appProperties: { hdKind: 'backup' },
    convertTo: 'sheet',
  };
  return drive.upload(file, uploadOpts);
}
