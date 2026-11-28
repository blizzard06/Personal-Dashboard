/** exportBackup (OWNER: ui-docs-setup-builder). */
import { describe, expect, it, vi } from 'vitest';
import type { Category } from '../../domain/types';
import type { DriveClient } from '../backend';
import { backupFileName, backupToJson, buildBackup, categoriesToCsv, csvCell, tasksToCsv, uploadCsvToDrive } from '../exportBackup';
import { fakeProfile, fakeTask } from '../../test/fakeBackend';
import { DEFAULT_HOUSEHOLD } from '../../domain/defaults';

const cat = (p: Partial<Category>): Category => ({
  id: 'c', name: 'Cat', emoji: null, parentId: null, childCount: 0, sortOrder: 1, archivedAt: null, createdBy: 'A',
  updatedAt: '2026-11-01T00:00:00.000Z', deletedAt: null, ...p,
});

describe('buildBackup', () => {
  it('stamps time + schema and strips googleSub', () => {
    const now = new Date('2026-11-28T10:00:00.000Z');
    const data = buildBackup({
      household: { ...DEFAULT_HOUSEHOLD }, profiles: { A: fakeProfile('A', { googleSub: 'secret-sub' }) }, categories: [], tasks: [fakeTask()], documents: [],
    }, now);
    expect(data.exportedAt).toBe('2026-11-28T10:00:00.000Z');
    expect(data.schemaVersion).toBe(1);
    expect(data.profiles.A?.googleSub).toBeNull();
    expect(data.profiles.B).toBeUndefined();
    const parsed = JSON.parse(backupToJson(data)) as typeof data;
    expect(parsed.tasks).toHaveLength(1);
    expect(backupToJson(data)).not.toContain('secret-sub');
  });
});

describe('CSV', () => {
  it('quotes, doubles quotes and neutralises formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell(null)).toBe('');
  });

  it('tasks CSV has readable names, breadcrumb and CRLF', () => {
    const cats = [cat({ id: 'money', name: 'Money' }), cat({ id: 'ins', name: 'Insurance', parentId: 'money' })];
    const t = fakeTask({ title: 'Renew car insurance', list: 'ours', assignees: ['A', 'B'], categoryId: 'ins', dueDate: '2026-12-15', dueTime: '17:00', status: 'done', completedBy: 'B' });
    const out = tasksToCsv([t], cats, { A: fakeProfile('A'), B: fakeProfile('B') });
    const lines = out.split('\r\n');
    expect(lines[0]).toMatch(/^Title,List,Assigned to,Category,/);
    expect(lines[1]).toContain('Renew car insurance,Ours,Asha and Ben,Money › Insurance,2026-12-15,17:00');
    expect(lines[1]).toContain(',Done,Ben,');
    expect(out.endsWith('\r\n')).toBe(true);
  });

  it('categories CSV lists parents before children', () => {
    const out = categoriesToCsv([cat({ id: 'ins', name: 'Insurance', parentId: 'money', sortOrder: 1 }), cat({ id: 'money', name: 'Money', sortOrder: 2 })]);
    const lines = out.trim().split('\r\n');
    expect(lines[1]).toBe('Money,,,No,No');
    expect(lines[2]).toBe('Insurance,Money,,No,No');
  });
});

describe('file names + Drive', () => {
  it('names files by UTC date', () => {
    const now = new Date('2026-11-28T23:30:00.000Z');
    expect(backupFileName(now, 'json')).toBe('duo-dashboard-backup-2026-11-28.json');
    expect(backupFileName(now, 'csv', 'To-dos!')).toBe('duo-dashboard-to-dos-2026-11-28.csv');
  });

  it('uploads CSV as a file and asks for a Sheet conversion', async () => {
    const upload = vi.fn(async (file: File, o: Parameters<DriveClient['upload']>[1]) => ({ id: 'f1', name: o.name, webViewLink: 'https://drive.google.com/file/d/f1/view', size: file.size }));
    const drive = { upload } as unknown as DriveClient;
    const info = await uploadCsvToDrive(drive, 'a,b\r\n', { folderId: 'folder', name: 'duo-dashboard-todos-2026-11-28.csv' });
    expect(info.id).toBe('f1');
    const [file, opts] = upload.mock.calls[0]!;
    expect(file.type).toBe('text/csv');
    expect(opts).toMatchObject({ folderId: 'folder', name: 'duo-dashboard-todos-2026-11-28', convertTo: 'sheet' });
  });
});
