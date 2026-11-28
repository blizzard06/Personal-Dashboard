/** Fixtures for domain-builder tests (categories, tasks, calendarMerge, documents). */
import type { CalEvent, Category, DocumentRecord, Role, Task, UserProfile } from '../types';
import { defaultProfile, DEFAULT_HOUSEHOLD } from '../defaults';

export const NOW_ISO = '2026-11-28T09:00:00.000Z';

export function cat(patch: Partial<Category> & { id: string }): Category {
  return {
    name: patch.id, emoji: null, parentId: null, childCount: 0, sortOrder: 1, archivedAt: null,
    createdBy: 'A', updatedAt: NOW_ISO, deletedAt: null, ...patch,
  };
}

let taskSeq = 0;
export function task(patch: Partial<Task> = {}): Task {
  taskSeq += 1;
  return {
    id: `t${taskSeq}`, title: 'Example', notes: '', list: 'ours', assignees: ['A', 'B'], categoryId: null,
    dueDate: null, dueTime: null, timeZone: 'Europe/London', status: 'open', completedAt: null, completedBy: null,
    sourceDocId: null, createdBy: 'A', createdAt: NOW_ISO, updatedAt: NOW_ISO, sortOrder: 1, alerts: {}, repeat: null,
    deletedAt: null, ...patch,
  };
}

export function profile(role: Role, patch: Partial<UserProfile> = {}): UserProfile {
  const name = role === 'A' ? 'Asha Patel' : 'Ben Okoro';
  return {
    ...defaultProfile({ uid: `uid-${role}`, role, email: `${role.toLowerCase()}@example.com`, displayName: name, timeZone: 'Europe/London', now: NOW_ISO }),
    ...patch,
  };
}

export const PROFILES = { A: profile('A'), B: profile('B') };
export const HOUSEHOLD = { ...DEFAULT_HOUSEHOLD };

let evSeq = 0;
export function ev(patch: Partial<CalEvent> = {}): CalEvent {
  evSeq += 1;
  return {
    id: `e${evSeq}`, calendarId: 'a@example.com', source: 'A', summary: `Event ${evSeq}`, description: '', location: '',
    start: { dateTime: '2026-12-01T10:00:00Z' }, end: { dateTime: '2026-12-01T11:00:00Z' }, allDay: false,
    htmlLink: 'https://calendar.google.com/event?eid=x', iCalUID: `uid-${evSeq}@google.com`, recurringEventId: null,
    originalStartTime: null, organizerSelf: true, eventType: 'default', status: 'confirmed', isPrivateHidden: false,
    showOnShared: null, hdKind: null, hdTaskId: null, hdFor: null, selfResponse: null, ...patch,
  };
}

export function doc(patch: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: 'doc1', title: 'Passport', docType: 'passport', isIdentity: true, holder: 'A', categoryId: null,
    location: 'vault', link: 'https://drive.proton.me/u/0/abc/file/xyz', driveFileId: null, driveOwner: null,
    expiryDate: '2031-04-02', renewalLeadDays: null, renewalTaskId: null, lostOrStolenNote: '',
    createdBy: 'A', createdAt: NOW_ISO, updatedAt: NOW_ISO, deletedAt: null, ...patch,
  };
}
