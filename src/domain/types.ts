/**
 * ALL shared domain types. Authoritative: copied from docs/BUILD_BRIEF.md ("Shared types").
 * Shared file: builders must not change these shapes; record needed changes in your result.
 */
export type Role = 'A' | 'B';
export type ListId = 'A' | 'B' | 'ours';
export type ISODate = string;      // 'YYYY-MM-DD'
export type HHmm = string;         // '17:00'
export type ISOTimestamp = string; // new Date().toISOString()

export interface UserProfile {
  uid: string; role: Role; email: string; displayName: string; initials: string;
  timeZone: string; defaultAlertTime: HHmm;            // '09:00'
  googleSub: string | null;                             // bound on first Google connect; token account must match
  primaryCalendarId: string | null;                     // = email once connected
  extraCalendarIds: string[];                           // other personal calendars ticked in setup
  deadlinesCalendarId: string | null; docsFolderId: string | null;
  sessionsValidAfter: number;                           // epoch seconds; rules compare auth_time
  lastTestPopupConfirmedAt: ISOTimestamp | null;
  phoneCalendarApp: 'google' | 'apple' | 'other' | null;
  setupChecks: { consentInProduction: boolean; sharesAccepted: boolean; phoneNotifications: boolean; passkey: boolean; inactiveAccountManager: boolean };
  updatedAt: ISOTimestamp;
}
export interface Household {
  oursCalendarId: string | null; oursCalendarOwner: Role;
  idStorageMode: 'vault' | 'drive'; vaultName: 'proton' | 'bitwarden' | 'other' | null; vaultUrl: string | null;
  renewalLeadDays: Record<DocType, number>;             // passport 270, nationalId 180, drivingLicence 60, others 30
  lastExportAt: ISOTimestamp | null; pollSeconds: number; schemaVersion: 1;
}
export interface Category {
  id: string; name: string; emoji: string | null; parentId: string | null; childCount: number;
  sortOrder: number; archivedAt: ISOTimestamp | null; createdBy: Role; updatedAt: ISOTimestamp; deletedAt: ISOTimestamp | null;
}
export type AlertState = 'ok' | 'pending' | 'error';
export interface TaskAlert { calendarId: string | null; eventId: string | null; version: number; state: AlertState; lastError: string | null; syncedAt: ISOTimestamp | null }
export interface Task {
  id: string; title: string; notes: string; list: ListId; assignees: Role[]; categoryId: string | null;
  dueDate: ISODate | null; dueTime: HHmm | null; timeZone: string;
  status: 'open' | 'done'; completedAt: ISOTimestamp | null; completedBy: Role | null;
  sourceDocId: string | null; createdBy: Role; createdAt: ISOTimestamp; updatedAt: ISOTimestamp; sortOrder: number;
  alerts: Partial<Record<Role, TaskAlert>>; repeat: null; deletedAt: ISOTimestamp | null;
}
export type DocType = 'passport' | 'nationalId' | 'drivingLicence' | 'insurance' | 'lease' | 'warranty' | 'medical' | 'vehicle' | 'tax' | 'other';
export interface DocumentRecord {
  id: string; title: string; docType: DocType; isIdentity: boolean; holder: Role | 'both'; categoryId: string | null;
  location: 'vault' | 'drive' | 'offline'; link: string | null; driveFileId: string | null; driveOwner: Role | null;
  expiryDate: ISODate | null; renewalLeadDays: number | null; renewalTaskId: string | null; lostOrStolenNote: string;
  createdBy: Role; createdAt: ISOTimestamp; updatedAt: ISOTimestamp; deletedAt: ISOTimestamp | null;
}
export type CalendarSource = 'A' | 'B' | 'ours' | 'deadlinesA' | 'deadlinesB';
export interface CalEvent {   // normalised Google event, held in memory only
  id: string; calendarId: string; source: CalendarSource; summary: string; description: string; location: string;
  start: { dateTime?: string; date?: string; timeZone?: string }; end: { dateTime?: string; date?: string; timeZone?: string };
  allDay: boolean; htmlLink: string; iCalUID: string; recurringEventId: string | null; originalStartTime: string | null;
  organizerSelf: boolean; eventType: string; status: 'confirmed' | 'tentative' | 'cancelled';
  isPrivateHidden: boolean;                 // private event the viewer can only see as busy
  showOnShared: '1' | '0' | null;           // extendedProperties.private.showOnShared on THIS instance
  hdKind: 'deadline' | null; hdTaskId: string | null; hdFor: Role | null;
  selfResponse: 'accepted' | 'declined' | 'tentative' | 'needsAction' | null;
}
export interface MergedEvent {
  key: string; event: CalEvent; people: Role[]; inOurs: boolean; seriesShared: boolean;
  /** Every deduped copy (the viewer acts on THEIR copy: share / edit / delete). */
  copies?: CalEvent[];
  /** Roles whose own personal copy has the effective showOnShared flag '1'. */
  flaggedBy?: Role[];
}
