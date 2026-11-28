# Duo Dashboard — build brief (the contract every builder follows)

Source of truth, in priority order:
1. This brief (it already folds in the critics' fixes, which came AFTER the design JSON).
2. `docs/design-final.json` (full design: stack, components, data model, flows, UI, security).
3. `docs/design-critiques.json` (attacks on the design; every blocker/major is resolved below).
Human-readable spec: https://claude.ai/artifact/DwK2w1KGHKGCKrLs4DCVoj (same content as this brief + design-final).

## What we are building

A private, phone-first PWA for exactly two people (A and B), both on personal Gmail. v1 scope = six requirements only:
1. Shared calendar ("Ours"). 2. Individual calendars, fully visible to each other; a personal event can be shared into Ours.
3. To-dos: personal list per person + shared list "Ours"; categories with ONE level of sub-categories (2 levels max); assign to A, B or both.
4. Deadline reminders delivered by Google Calendar (pop-up + email). 5. Document store (ordinary docs in Drive; ID scans in an E2EE vault, dashboard keeps only metadata + link).
6. Simple, calm, Notion-like UI that works on phones.

Out of scope for v1 (do NOT build): recurring to-dos (keep `repeat: null` field), subtasks/checklists, tags, web push, drag-and-drop, command palette, activity feed, bill split, chores, shopping list.

## Hard requirement: DEMO MODE

The owner has not created the Firebase project or Google OAuth client yet. The app MUST run fully with no credentials:
- If `VITE_DEMO === '1'` OR Firebase config env vars are missing → use `createDemoBackend()`.
- Demo backend = in-memory implementation of every interface below, seeded with example data that is visibly marked (a persistent "Demo mode — example data, nothing is saved to Google" pill in the shell). Persist demo state to localStorage (every access in try/catch) so a reload keeps it. Include a "Reset demo data" action in Settings.
- Demo simulates both people: a "Viewing as A / B" switcher in Settings (demo only) so both perspectives can be checked.
- Demo Google calendar: in-memory events across A primary, B primary, Ours, Deadlines·A, Deadlines·B, including one joint invitation present on both primaries with the same iCalUID, one recurring series with one flagged instance, one Private event on B's calendar, and alert events created by the real reconciler code running against the demo calendar client.
- Demo Drive: in-memory files; uploads read the File and store a size/name only.
Live mode uses the real Firebase + Google implementations behind the SAME interfaces. UI code must never import firebase/* or call Google directly — only through the `Backend` from `useBackend()`.

## Stack (exact versions, already chosen to be ≥2 weeks old — do not change without reason)

react 19.3.1, react-dom 19.3.1, react-router-dom 7.18.5, @mantine/core|hooks|dates|notifications|schedule 9.8.0, @tabler/icons-react 3.51.0, dayjs 1.11.23, firebase 13.3.0.
Dev: vite 8.3.8, @vitejs/plugin-react 6.3.0, vite-plugin-pwa 2.0.0, typescript 7.0.2 (if TS 7 breaks tooling, fall back to the newest 5.x/6.x ≥2 weeks old and note it), vitest 5.1.0, jsdom 31.0.1, @testing-library/react 16.3.3, @testing-library/jest-dom 7.0.1, @testing-library/user-event 14.6.10, postcss 8.5.33, postcss-preset-mantine 1.18.0, postcss-simple-vars 7.0.1, @types/react 19.3.0, @types/react-dom 19.3.0, firebase-tools 15.36.0, @firebase/rules-unit-testing 6.0.0.
Use npm with a committed package-lock.json and exact versions (no ^ or ~). No Tailwind, shadcn, Radix, RRULE libs, analytics, third-party fonts/CDNs at runtime (Inter via system stack fallback: `Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`; do not load Google Fonts). Day.js with utc + timezone plugins.

## Directory layout and ownership

```
src/
  main.tsx, App.tsx (routes), config.ts (env parsing, demo detection, ALLOWED_EMAILS)
  domain/            pure TypeScript, no React, no I/O — fully unit tested
    types.ts         ALL shared types (below)
    ids.ts           deterministic alert event IDs (base32hex, Google rules: chars a-v0-9, length 5-1024)
    categories.ts    tree build, depth checks, breadcrumbs, delete re-homing plan
    tasks.ts         list/assignee rules, permission checks (canEdit/canTick), sorting, smart filters, Today grouping
    alerts.ts        desired alert specs per task, reconcile PLAN (pure diff), alert event body builder
    calendarMerge.ts normalise Google events, merge A/B/Ours, dedupe by iCalUID(+originalStartTime), showOnShared precedence (instance beats series), view filters
    documents.ts     renewal task computation, expiry badge state, vault/public-link validation, safe file naming
    time.ts          date/time helpers in IANA zones (dayjs)
  services/
    backend.ts       interfaces (below) + Backend type
    demo/            demo backend (in-memory, seeded)
    firebase/        firebaseApp.ts, authService.ts, firestoreStore.ts (live)
    google/          tokenBroker.ts (GIS token model), calendarClient.ts, driveClient.ts, errors.ts (GoogleApiError + classify)
    reconciler.ts    executes alerts.ts plan against CalendarClient + DataStore (409 read-back, safe deletion, caps, logging)
    exportBackup.ts  JSON export + CSV for Google Sheet
  state/             BackendProvider.tsx + hooks: useBackend, useSession, useProfiles, useHousehold, useCategories, useTasks, useDocuments, useCalendar (window fetch + 3-min poll + focus refetch), useStatus (single status slot priority), useGoogleConnect
  ui/
    theme.ts         Mantine theme + CSS variables (tokens below), light + dark
    layout/          AppLayout (bottom tabs on phone, sidebar on desktop), StatusSlot, DemoPill, Fab
    components/      shared bits (PersonBadge, Breadcrumb, EmptyState, Skeletons, OfflineCard, ConfirmSheet, PlainText)
    pages/           TodayPage, CalendarPage, TodosPage, DocumentsPage, SetupHealthPage, SettingsPage, SignInPage, PrivatePage, NotFound
    calendar/        AgendaList, MonthWeekGrid, EventSheet, ShareSheet
    todos/           TaskRow, TaskEditor, CategoryPicker, CategoryManager
    documents/       DocumentCard, AddDocumentSheet, UploadProgress
    setup/           SetupWizard, HealthRows
tests/rules/         firestore.rules.test.ts (emulator)
firestore.rules, firestore.indexes.json, firebase.json (hosting + headers), .env.example, README.md, docs/SETUP.md, docs/RUNBOOK.md
```

## Shared types (domain/types.ts) — authoritative names

```ts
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
export interface MergedEvent { key: string; event: CalEvent; people: Role[]; inOurs: boolean; seriesShared: boolean }
```

## Service interfaces (services/backend.ts) — authoritative

```ts
export type Unsub = () => void;
export interface Session { uid: string; email: string; role: Role | null /* null = not allowlisted → PrivatePage */; authTime: number }
export interface AuthService { current(): Session | null; onChange(cb: (s: Session | null) => void): Unsub; signIn(): Promise<void>; signOut(): Promise<void> }
export interface SnapshotMeta { fromCache: boolean; hasPendingWrites: boolean }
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
  getToken(set: GoogleScopeSet, opts: { interactive: boolean }): Promise<string>;
  grantedScopes(): string[];
  onChange(cb: () => void): Unsub;
  disconnect(): Promise<void>;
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
  whoAmI(): Promise<{ email: string; sub: string | null }>; // tokeninfo/userinfo; used to check account matches the session
}
export interface DriveFileInfo { id: string; name: string; webViewLink: string; size: number | null }
export interface DrivePermission { id: string; type: 'user' | 'group' | 'domain' | 'anyone'; role: string; emailAddress?: string }
export interface DriveClient {
  ensureOwnFolder(name: string): Promise<string>;
  shareWithReader(fileId: string, email: string): Promise<void>; // sendNotificationEmail=false
  upload(file: File, opts: { folderId: string; name: string; appProperties: Record<string, string>; onProgress?: (fraction: number) => void; signal?: AbortSignal }): Promise<DriveFileInfo>; // resumable
  listPermissions(fileId: string): Promise<DrivePermission[]>;
  getFile(fileId: string): Promise<DriveFileInfo | null>;
}
export interface Backend { mode: 'demo' | 'live'; auth: AuthService; store: DataStore; tokens: TokenBroker; calendar: CalendarClient; drive: DriveClient; demo?: { viewAs(role: Role): void; reset(): void } }
```

## Behaviour rules (critics' fixes included — these override design-final.json where they differ)

Alerts / reconciler
- One alert event per assignee per open task with a dueDate, on the ASSIGNEE's Deadlines calendar, `reminders: {useDefault: true}`, `transparency: 'transparent'`, timed 15-min event (never all-day; date-only tasks start at the assignee's defaultAlertTime in the assignee's zone), `extendedProperties.private: {hdKind:'deadline', hdTaskId, hdFor}`, summary `Due: <title>` (renewals `Renew <name>'s <doc type>`, never numbers), description = dashboard deep link only, insert/patch with `sendUpdates=none`.
- Deterministic id = base32hex encoding of `${taskId}:${role}:v${version}` lowercased, only chars [a-v0-9], 5–1024 chars.
- Save is the token gesture: when saving a task with a due date (or an event), call `tokens.getToken('calendar', {interactive:true})` synchronously in the click handler before any await. NO in-memory write queue. If it fails, the task still saves to Firestore with alert state `pending` and the row shows red "Alert not set — tap to fix".
- On insert 409: getEvent. confirmed & matches spec → mark ok. cancelled → bump version, insert new id. Mark ok only after a confirmed read-back.
- Orphan deletion: candidates = hdKind=deadline events on both Deadlines calendars whose task is done/deleted/missing/unassigned per LISTENER data; before deleting each, re-read the task with `getTaskFromServer`; delete only if the server confirms; on read error skip. Max 10 deletions per run; if exceeded stop and surface status "Alert clean-up paused (N look orphaned)". Log every insert/patch/delete/recreate via appendReconcilerLog.
- Partner not set up (no deadlinesCalendarId): alert stays pending; flushed automatically when it appears. Editor shows "<Partner> won't be reminded until they finish setup".
- Editor warns when due time is < 1 hour away.
- Reconciler runs after a calendar token becomes available, after task changes (debounced), and never concurrently with itself (in-process mutex).

Calendar
- Fetch window 30 days back → 120 days ahead, singleEvents=true, refetch on open, window focus, view change, every household.pollSeconds (180) while visible. Never persist events anywhere.
- Merge A primary + A extras, B primary + B extras, Ours. NEVER render Deadlines calendars' events; tasks with due dates appear as task chips instead.
- Dedupe by iCalUID + originalStartTime: one row, both people's initials. Declined invitations (selfResponse 'declined') shown struck through and muted.
- Ours view = Ours calendar events + personal events whose effective flag is '1'. Effective flag: instance value ('1' or '0') wins over the series parent's value (fetch parent by recurringEventId, cache in memory).
- Share with <Partner> sheet, two options: "Show it in Ours here" (sets flag; copy: stays on my calendar, shows in the dashboard's Ours view only, <partner> gets no reminder) and "Move it to Ours" (events.move; copy: shows in Google Calendar too, both get reminders, leaves my calendar). Move only offered when organizerSelf && !recurringEventId && eventType==='default'; otherwise disabled with a one-line reason. For recurring events the flag sheet asks "This event / All events in the series". Default choice = "Show it in Ours here".
- The partner's personal events are read-only in the dashboard. Whole-series edits → "Open in Google Calendar" (htmlLink).
- All Google-sourced text rendered as plain text (React text nodes only). Links only http/https with rel="noopener noreferrer". Never dangerouslySetInnerHTML anywhere in the codebase.
- Private events the viewer can't read → "Private (details hidden)".

Tasks & categories
- Category depth 2: a category may get a parent only if its childCount === 0 and the parent is top-level (parentId null). Deleting: tasks move to parent (or Uncategorised), children promoted to top level after prompt; soft delete. Breadcrumb on every task chip ("Money › Insurance").
- Starter categories (seed when none exist): Home (Repairs, Cleaning, Garden), Money (Bills, Insurance, Savings), Admin (Documents, Appointments), Health (Appointments, Medication).
- list vs assignees: on a personal list assignees = [owner]; assignee picker only on Ours. Partner's personal list is read-only except ticking done. Changing list in a way that changes assignees → inline confirmation "<Partner> will no longer be reminded".
- "Both" = one joint job, done once by either; show "Done by B, 2 h ago". Undo for done and delete (toast with Undo, ~6 s).
- Smart filters: Assigned to me, Overdue, Upcoming, No date. Show completed toggle. Default sort: overdue first, then due date/time ascending, undated last by sortOrder.
- Today: Overdue, Due today, Next 7 days for ME; collapsed "<Partner>'s overdue (n)"; today's events; documents surface only through their renewal tasks.

Documents
- Identity docs (passport, nationalId, drivingLicence): vault mode by default → metadata card with "Open in vault"; form has NO number field and says "Never type the document number here". Reject URLs that look like public share links (e.g. Proton `/urls/` share links, Bitwarden Send `send.bitwarden.com`, Drive `?usp=sharing` with anyone access unknown → warn) with an explanation.
- Expiry date → exactly one renewal task for the holder (both → assigned both on Ours), due = expiry − lead days at 09:00, category Admin › Documents, list = holder's own list (or Ours when both).
- "Mark renewed": new expiry, optional file replace, completes old renewal task, creates next.
- Delete only by creator: "Remove from dashboard" vs "Delete file too" (Drive file delete only if I own it; otherwise explain).
- Drive: own app-created folder "Documents · <Name>", shared with partner as reader, resumable upload with progress/abort/retry, states for interrupted / signed out mid-upload / storage full. appProperties {hdDocId, hdType, hdHolder}. No thumbnails/previews. Health row: list permissions on own folder + files; red if type anyone/domain or a user other than partner.
- Multi-page tip in upload sheet: combine pages into one PDF with the Drive app's scan feature.

Auth & security
- Firebase Auth Google provider (signInWithPopup; fallback signInWithRedirect when popup blocked or iOS standalone). authDomain = hosting domain (documented in SETUP).
- After every Google token grant: check granted scopes, and call `whoAmI()`; if the account's email ≠ session email → discard token and show "Wrong Google account selected — pick <email>". Bind googleSub on first connect.
- Session revocation: rules require `request.auth.token.auth_time >= users/{uid}.sessionsValidAfter`; Settings → "Sign out other devices".
- Firestore rules: allow only if uid in the two allowlisted UIDs AND email in the two addresses AND email_verified AND sign_in_provider == 'google.com' AND auth_time check. Allowlist placeholders in rules are filled from config by a script `npm run rules:render` reading `.env` (ALLOWED_UIDS, ALLOWED_EMAILS) → writes firestore.rules from firestore.rules.template; tests use fixed test values. Before UIDs are known, a bootstrap rules variant allows email-only for profile creation (documented).
- Rules also enforce: field types/enums, no unknown fields, category depth via childCount, no hard deletes (tasks, categories, documents: delete denied; soft delete via deletedAt), personal list writes only by owner except status/completedAt/completedBy change by partner, documents deletable (soft) only by createdBy, users/{uid} writable only by self, sessionsValidAfter may only be set to request.auth.token.auth_time.
- Headers in firebase.json: CSP (script-src 'self' https://accounts.google.com/gsi/client https://apis.google.com; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; connect-src 'self' https://www.googleapis.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com/gsi/ https://oauth2.googleapis.com; frame-src 'self' https://accounts.google.com https://*.firebaseapp.com; img-src 'self' data: https://lh3.googleusercontent.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self') shipped as Content-Security-Policy-Report-Only initially; Referrer-Policy strict-origin-when-cross-origin; HSTS; Permissions-Policy camera=(self); NO Cross-Origin-Opener-Policy same-origin (use same-origin-allow-popups or omit); Cache-Control no-store for index.html.
- Service worker: precache app shell only (vite-plugin-pwa generateSW, navigateFallback index.html, runtimeCaching NONE for googleapis/firestore). Show "Update available" toast (registerType 'prompt').
- Firestore persistent cache (persistentLocalCache + persistentMultipleTabManager) — rows with hasPendingWrites show "Not synced yet".
- Never store tokens anywhere but JS memory. localStorage only for view prefs and demo data (try/catch).

UI
- Glossary everywhere: "Ours" (shared calendar, shared list, shared view), people's first names (never A/B/Mine in UI text; demo names: "Asha" (A) and "Ben" (B)), "Everything" (merged), "Deadlines" rarely shown.
- Phone: bottom tabs Today / Calendar / To-dos / Docs (≥44 px targets), floating + (To-do or Event), avatar menu (Setup & Health, Settings, Sign out). Desktop (≥ 900px): left sidebar with the same items + category tree under To-dos.
- ONE status slot (useStatus) showing only the top problem in order: Reconnect Google > Alert not set > Health red > (Load calendar is an inline placeholder in the events area, not in the slot). Others = count badge on avatar.
- Every list has loading skeleton (until first non-cache snapshot), empty state with action, offline card, waiting-for-partner card, error state. Undo toasts.
- Visual language: Notion-like restraint. Warm off-white surface (light) / deep neutral (dark), hairline borders, 8px grid, almost no shadows, radius 8, one accent (a muted indigo-blue), person colours A (warm terracotta) / B (teal) / Ours (indigo accent) always with initials. ~12 tokens as CSS variables: surface, surface-muted, border, text, text-muted (≥4.5:1), accent, person-a, person-b, shared, warning, danger, focus. Dark mode via prefers-color-scheme + toggle in Settings. Type scale 28/20/16/13, body 15–16px, line-height 1.55. prefers-reduced-motion respected. Optional emoji per category.
- Copy: plain, active, specific. Buttons say what happens. Errors say what went wrong and how to fix it.

## Quality bar
- `npm run typecheck`, `npm run build`, `npm test` (vitest, domain + services with fakes), `npm run test:rules` (emulator via `firebase emulators:exec --only firestore`) all pass.
- Domain logic 100% pure with thorough unit tests (alerts plan incl. both/reassign/complete/reopen/409/cancelled/orphan caps; calendar merge incl. dedupe & flag precedence; categories depth/re-homing; documents renewal; tasks permissions).
- No `any` without a comment. No dangerouslySetInnerHTML. No direct firebase/google imports outside services/.
- Commit attribution lines (when the integrator commits):
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01NScKjz1M1H5yk5jaxDoD6T

## ADDENDUM — owner's answers (28 Nov 2026). These OVERRIDE anything above.

1. Sub-categories = folders (two-level category tree). Unchanged.
2. **No vault.** The owner declined a separate vault app. ID scans live in Google Drive:
   - `household.idStorageMode` defaults to `'drive'`. Vault mode stays supported in the data model and code paths, but is no longer the default and the UI must not push the user toward a vault (at most one quiet line in Settings: "You can move IDs to an encrypted vault later").
   - Each holder's own app-created folder "Documents · <Name>" gets an "IDs" subfolder (created by the app under drive.file, so it is covered by the scope). Identity documents upload into it; ordinary documents into the parent folder. Both shared with the partner as reader only.
   - Guard rails (all required): Health row "Passkeys on both Google accounts" (self-attested, red until ticked by BOTH people); Health row checks permissions on the IDs folder and every indexed ID file on each open — red if type anyone/domain or any user other than the partner; no thumbnails/previews; identity form still has NO number field and says "Never type the document number here"; alert/renewal titles never contain numbers; runbook says never "make available offline" for ID files and to keep an encrypted USB copy.
   - The identity Add path is now "Identity (upload to my IDs folder)" plus "Identity (paper copy only / already in Drive — add by link)". Remove "Open in vault" as the default action; show "Open in Drive".
   - Demo seed: Asha's passport and Ben's driving licence are Drive files in their IDs folders (not vault links).
3. The owners will use the dashboard day to day instead of the Google Calendar app. The dashboard reads and writes Google Calendar through the Calendar API (this is already the design). Default share choice stays "Show it in Ours here".
4. **Yes, they have extra personal calendars** (work, gym…). Setup must list every calendar the person owns or can write and let them tick which count as theirs; ticked ones go into `extraCalendarIds`, are merged into that person's view, and each gets a Health row "Shared with <partner> at See all event details" (check via calendarList/ACL visibility from the partner's side: the partner's calendarList contains it with accessRole reader or higher). Demo seed: Asha has an extra "Work" calendar and Ben a "Gym" calendar, each with a few events.
