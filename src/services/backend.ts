/**
 * Service interfaces. Authoritative: copied from docs/BUILD_BRIEF.md ("Service interfaces").
 * UI code reaches every one of these only through `useBackend()`; it never imports firebase/* or
 * calls Google directly. Shared file: builders must not change these shapes.
 */
import type {
  CalEvent, CalendarSource, Category, DocumentRecord, Household, ISOTimestamp, Role, Task, TaskAlert, UserProfile,
} from '../domain/types';

export type Unsub = () => void;
export interface Session { uid: string; email: string; role: Role | null /* null = not allowlisted → PrivatePage */; authTime: number }
/**
 * `onChange` MUST invoke `cb` once with the initial state as soon as it is known (like Firebase
 * onAuthStateChanged), and again on every change. `current()` may return null before that.
 */
export interface AuthService { current(): Session | null; onChange(cb: (s: Session | null) => void): Unsub; signIn(): Promise<void>; signOut(): Promise<void> }
export interface SnapshotMeta {
  fromCache: boolean; hasPendingWrites: boolean;
  /** Ids of the documents with unacknowledged local writes (exact per-row "Not synced yet"); absent = unknown. */
  pendingIds?: string[];
}
export interface DataStore {
  watchProfiles(cb: (p: Partial<Record<Role, UserProfile>>) => void, onError?: (e: Error) => void): Unsub;
  updateMyProfile(patch: Partial<UserProfile>): Promise<void>;
  watchHousehold(cb: (h: Household | null) => void, onError?: (e: Error) => void): Unsub;
  updateHousehold(patch: Partial<Household>): Promise<void>;
  watchCategories(cb: (c: Category[]) => void, onError?: (e: Error) => void): Unsub;
  createCategory(input: { name: string; emoji: string | null; parentId: string | null }): Promise<string>;
  updateCategory(id: string, patch: Partial<Pick<Category, 'name' | 'emoji' | 'sortOrder' | 'archivedAt'>>): Promise<void>;
  moveCategory(id: string, newParentId: string | null): Promise<void>;   // batched with childCount updates
  deleteCategory(id: string, opts: { moveTasksTo: string | null; promoteChildren: boolean }): Promise<void>; // soft delete
  watchTasks(cb: (t: Task[], meta: SnapshotMeta) => void, onError?: (e: Error) => void): Unsub; // excludes deletedAt != null
  watchRecentlyDeleted(cb: (t: Task[]) => void): Unsub;
  createTask(input: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'alerts' | 'repeat' | 'deletedAt' | 'completedAt' | 'completedBy' | 'status' | 'sortOrder'> & Partial<Pick<Task,'sortOrder'>>): Promise<Task>;
  updateTask(id: string, patch: Partial<Task>): Promise<void>;
  softDeleteTask(id: string): Promise<void>; restoreTask(id: string): Promise<void>;
  getTaskFromServer(id: string): Promise<Task | null>;   // MUST bypass cache (getDocFromServer); used before deleting alerts
  setTaskAlert(taskId: string, role: Role, alert: TaskAlert): Promise<void>;
  watchDocuments(cb: (d: DocumentRecord[]) => void, onError?: (e: Error) => void): Unsub;
  createDocument(input: Omit<DocumentRecord, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'deletedAt'>): Promise<DocumentRecord>;
  updateDocument(id: string, patch: Partial<DocumentRecord>): Promise<void>;
  softDeleteDocument(id: string): Promise<void>;
  appendReconcilerLog(entry: { at: ISOTimestamp; by: Role; action: 'insert' | 'patch' | 'delete' | 'recreate' | 'paused'; taskId: string | null; recipient: Role | null; eventId: string | null; detail: string }): Promise<void>;
  signOutOtherDevices(): Promise<void>;                  // sets my sessionsValidAfter = my auth_time
}
export type GoogleScopeSet = 'calendar' | 'drive';
export interface TokenBroker {
  hasToken(set: GoogleScopeSet): boolean;
  // interactive=true MUST be called synchronously inside a user tap handler (GIS requirement).
  // alsoFor: ask for those sets' scopes in the SAME popup (GIS allows one popup per gesture).
  getToken(set: GoogleScopeSet, opts: { interactive: boolean; alsoFor?: GoogleScopeSet[] }): Promise<string>;
  grantedScopes(): string[];
  onChange(cb: () => void): Unsub;
  disconnect(): Promise<void>;
  /**
   * An interactive grant comes back UNVERIFIED: getToken(interactive) resolves with the token, but
   * hasToken / non-interactive getToken / grantedScopes / onChange ignore it until confirm(token)
   * (called by requestGrant after the account check). reject(token) forgets it (and revokes it
   * when asked). scopesOf(token) = the scopes Google granted on that token (verified or not).
   */
  confirm(token: string): void;
  reject(token: string, opts?: { revoke?: boolean }): Promise<void>;
  scopesOf(token: string): string[];
}
export interface CalendarListEntry { id: string; summary: string; accessRole: string; primary: boolean; selected: boolean; hidden: boolean; defaultReminders: { method: 'popup' | 'email'; minutes: number }[] }
export interface GoogleEventBody { [k: string]: unknown }
export interface CalendarClient {
  listCalendars(): Promise<CalendarListEntry[]>;
  listEvents(calendarId: string, source: CalendarSource, timeMin: string, timeMax: string): Promise<CalEvent[]>; // singleEvents=true
  getEvent(calendarId: string, eventId: string, source: CalendarSource): Promise<CalEvent | null>; // returns cancelled events too
  insertEvent(calendarId: string, body: GoogleEventBody): Promise<{ id: string }>; // throws GoogleApiError(status 409) on duplicate id
  patchEvent(calendarId: string, eventId: string, patch: GoogleEventBody): Promise<void>;
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
  moveEvent(calendarId: string, eventId: string, destinationCalendarId: string): Promise<void>;
  listByPrivateProperty(calendarId: string, source: CalendarSource, key: string, value: string): Promise<CalEvent[]>;
  /** userinfo for `token` (an exact, possibly unverified bearer) or, without it, the current token; used to check the account matches the session. */
  whoAmI(token?: string): Promise<{ email: string; sub: string | null }>;
}
export interface DriveFileInfo { id: string; name: string; webViewLink: string; size: number | null }
export interface DrivePermission { id: string; type: 'user' | 'group' | 'domain' | 'anyone'; role: string; emailAddress?: string }
export interface DriveUploadOptions {
  folderId: string; name: string; appProperties: Record<string, string>;
  onProgress?: (fraction: number) => void; signal?: AbortSignal;
  /** 'sheet': ask Drive to convert the upload (text/csv) into a Google Sheet. */
  convertTo?: 'sheet';
}
export interface DriveClient {
  ensureOwnFolder(name: string): Promise<string>;
  /** Finds or creates an app-created subfolder (e.g. "IDs") inside one of my folders. Idempotent. */
  ensureSubfolder(parentId: string, name: string): Promise<string>;
  /** Find-only twin of ensureSubfolder (health checks must not create folders). */
  findSubfolder(parentId: string, name: string): Promise<string | null>;
  shareWithReader(fileId: string, email: string): Promise<void>; // sendNotificationEmail=false
  upload(file: File, opts: DriveUploadOptions): Promise<DriveFileInfo>; // resumable
  listPermissions(fileId: string): Promise<DrivePermission[]>;
  getFile(fileId: string): Promise<DriveFileInfo | null>;
  /**
   * Moves a file I own to the Drive trash (recoverable for 30 days), or with `permanent` deletes it
   * for good (ID scans: a trashed copy stays shared). A missing file resolves.
   */
  deleteFile(fileId: string, opts?: { permanent?: boolean }): Promise<void>;
}
export interface Backend { mode: 'demo' | 'live'; auth: AuthService; store: DataStore; tokens: TokenBroker; calendar: CalendarClient; drive: DriveClient; demo?: { viewAs(role: Role): void; reset(): void } }

/** Convenience alias for the createTask input shape. */
export type NewTaskInput = Parameters<DataStore['createTask']>[0];
/** Convenience alias for the createDocument input shape. */
export type NewDocumentInput = Parameters<DataStore['createDocument']>[0];
