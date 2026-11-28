# Duo Dashboard — build CONTRACT (scaffold output)

Written by the scaffold step. Read together with `docs/BUILD_BRIEF.md` (the brief wins on behaviour;
this file wins on file names, signatures and ownership). Every signature below compiles today;
stubs throw `new Error('not implemented: <name>')` at runtime only.

## Toolchain facts (verified at scaffold time)

- Node 22, TypeScript **7.0.2 works** (`tsc --noEmit` is the native TS 7 compiler; no fallback needed).
- **npm 10.9.x crashes** (`Cannot read properties of null (reading 'edgesOut')`) when resolving
  vitest 5.1.0's optional peers during `npm install`. `npm ci` with npm 10 works fine from the
  committed lockfile. To ADD or CHANGE a dependency use npm 11: `npx -y npm@11.21.2 install -E <pkg>@<exact>`.
- Added dev dependency (unavoidable peer of @testing-library/react 16): `@testing-library/dom` **10.4.2**
  (published 2026-09-13). No other packages beyond the brief.
- npm 11 skips install scripts not in allowScripts (@firebase/util, protobufjs, re2): harmless for
  the app; re2 is an optional native speed-up for firebase-tools.
- Commands: `npm run dev` (port 5173), `npm run build` (tsc + vite build + PWA), `npm run preview`,
  `npm run typecheck`, `npm test` (vitest, jsdom, `src/**/*.test.{ts,tsx}`), `npm run test:watch`,
  `npm run test:rules` (Firestore emulator on 8080, needs Java; `tests/rules/**`),
  `npm run rules:render` (writes git-ignored `firestore.rules` from `.env`; `-- --test` for test values),
  `npm run icons` (regenerates `public/icons/*` + `public/favicon.svg`, committed).

## Ownership (build step)

| Builder | Owns (may rewrite) |
|---|---|
| domain-builder | `src/domain/{categories,tasks,calendarMerge,documents,time}.ts` + tests in `src/domain/__tests__/` |
| alerts-builder | `src/domain/{ids,alerts}.ts`, `src/services/reconciler.ts`, `src/services/google/*` (`errors`, `scopes`, `tokenBroker`, `calendarClient`, `driveClient`) + tests (`src/domain/__tests__/`, `src/services/__tests__/`, `src/services/google/__tests__/`) |
| data-builder | `src/services/firebase/*` (incl. `liveBackend.ts`), `src/services/demo/*`, `src/services/createBackend.ts`, `firestore.rules.template`, `scripts/render-rules.mjs`, `tests/rules/*`, `firebase.json`, `firestore.indexes.json` + tests in `src/services/demo/__tests__/` |
| ui-calendar-builder | `src/ui/layout/*`, `src/ui/pages/{TodayPage,CalendarPage}.tsx`, `src/ui/calendar/*` (incl. `EventSheet.tsx`) |
| ui-todos-builder | `src/ui/pages/TodosPage.tsx`, `src/ui/todos/*` (incl. `TaskRow.tsx`, `TaskEditor.tsx`) |
| ui-docs-setup-builder | `src/ui/pages/{DocumentsPage,SetupHealthPage,SettingsPage,SignInPage,PrivatePage,NotFound}.tsx`, `src/ui/documents/*`, `src/ui/setup/*`, `src/services/exportBackup.ts` |
| **shared (nobody)** | `src/state/*`, `src/ui/components/*`, `src/ui/theme.ts`, `src/ui/global.css`, `src/domain/types.ts`, `src/domain/defaults.ts`, `src/services/backend.ts`, `src/config.ts`, `src/App.tsx`, `src/main.tsx`, `src/test/*`, configs (`package.json`, `tsconfig.json`, `vite.config.ts`, `vitest*.config.ts`, `postcss.config.cjs`, `index.html`) |

Rules for everyone:
- You may ADD new files inside your own folders. You must NOT change existing shared files or the
  exported signatures listed below. If you need a change, write it in your result
  ("needs from integrator: …") and work around it locally (e.g. a helper in your own folder).
- Keep the named export and props of every file you own that other builders import:
  `TaskRow`/`TaskEditor` (todos), `EventSheet` (calendar), the page components, `AppLayout`.
- Domain modules stay pure (no React, no I/O, "now" passed in). Tests next to your code in a
  `__tests__/` folder, `*.test.ts(x)`; use `src/test/fakeBackend.ts` + `src/test/render.tsx` for UI tests
  (mock domain functions with `vi.mock` if the real ones are not built yet).
- TypeScript strict + `noUncheckedIndexedAccess`. No `any` without a comment. No new npm deps.
- Never `dangerouslySetInnerHTML`. All Google-sourced text through `<PlainText>` (or plain text nodes).
- UI/state never import `firebase/*` or call Google URLs; only `useBackend()` (and the hooks).
  `firebase/*` imports live only in `src/services/firebase/*`; GIS only in `src/services/google/tokenBroker.ts`.
- `localStorage` only for view prefs and demo data, always in try/catch. Tokens: memory only.
- No `git commit` during the build step.

## Conventions

- **Ids**: `newId()` (`crypto.randomUUID()`) for tasks, categories, documents. Starter categories use
  deterministic ids from `starterCategoryId()`. Alert event ids: `alertEventId(taskId, role, version)`
  = lower-case base32hex of `${taskId}:${role}:v${version}` (implemented in `ids.ts`).
- **Time**: `ISOTimestamp` = `new Date().toISOString()` (UTC). `ISODate` 'YYYY-MM-DD' and `HHmm` 'HH:mm'
  are wall-clock values in `task.timeZone`, never shifted. Helpers in `domain/time.ts` (Day.js utc+timezone,
  already working). Every function needing "now" takes it as a parameter.
- **Roles**: `'A' | 'B'` internally; lists `'A' | 'B' | 'ours'`. UI text NEVER says A/B/Mine: use
  `useProfiles().nameOf(role)` (first name; demo falls back to **Asha** (A) / **Ben** (B)), "Ours",
  "Everything", "Deadlines" (rarely). `otherRole(role)` from `domain/defaults.ts`.
- **Allowlist / role**: `VITE_ALLOWED_EMAILS` = "A email, B email"; `roleForEmail()` in `config.ts`.
  `Session.role === null` → PrivatePage. Rules enforce the real allowlist.
- **Demo detection**: `config.isDemo` (VITE_DEMO=1 or incomplete Firebase env). `createBackend()` picks
  demo or (dynamic import) live. `backend.mode === 'demo'` → `<DemoPill>` shows; `backend.demo.viewAs/reset`
  for the Settings page.
- **Routes** (`ROUTES` in `src/App.tsx`): `/` Today, `/calendar`, `/todos`, `/docs`, `/setup`
  (Setup & Health), `/settings`, `/signin`, `/private`, `*` NotFound. Gate: auth not ready → loader;
  no session → `/signin` (state.from kept); role null → `/private`. Members-only routes render inside
  `AppLayout` (`<Outlet/>`), wrapped in `EditorsProvider`.
- **Deep links**: `/todos?task=<id>` opens that task's editor (alert event descriptions link here;
  `alertDeepLink(appUrl, taskId)`). `/todos?category=<id>` filters by category (sidebar tree).
  TodosPage (ui-todos-builder) handles both query params.
- **"+" button and editors**: `AppLayout` renders `<Fab>` and `<EditorHost>`. The FAB menu (To-do / Event)
  calls `useEditors().quickAdd(kind)`. A page may override with `useQuickAddHandler(kind, handler)` while
  mounted (e.g. Calendar pre-fills the selected day: `openEventSheet({mode:'create', defaults:{date}})`).
  Default: `openTaskEditor({})` / `openEventSheet({mode:'create'})`. Anywhere can open
  `openTaskEditor({taskId})`, `openTaskEditor({defaults:{list, dueDate, categoryId, assignees, title}})`,
  `openEventSheet({mode:'view', merged})`, `openEventSheet({mode:'share', event})`. Exactly one
  `TaskEditor` and one `EventSheet` are mounted (by `EditorHost`) — pages must not mount their own.
- **Token gesture**: Save handlers call `useTasks().create(input)` / `.update(id, patch)` DIRECTLY in the
  click handler (no `await` before). When the task has a due date and there is no calendar token these
  start `tokens.getToken('calendar', {interactive:true})` synchronously; the task saves regardless; the
  result's `grant` tells you if it failed (row shows red "Alert not set — tap to fix"). Same for events:
  call `useGoogleConnect().connect('calendar')` / `useCalendar().connect()` directly in the tap, or
  `startCalendarGestureIfNeeded(backend, ctx)`. Every grant goes through `state/googleGrant.requestGrant`
  (scope check + `whoAmI()` vs session email + googleSub binding + "Wrong Google account selected — pick <email>").
- **Live data**: `BackendProvider` holds ONE listener per collection (profiles, household, categories,
  tasks, documents) for the signed-in member; hooks read context. `useTasks().loading` stays true until the
  first NON-cache snapshot; `meta.hasPendingWrites` → rows show "Not synced yet". Offline: show
  `<OfflineCard>` when `!useOnline()` (with skeleton if still loading).
- **Every list**: `<ListSkeleton>` while loading, `<EmptyState>` with an action, `<OfflineCard>`,
  `<WaitingForPartnerCard>` where the partner isn't set up, `<ErrorCard>` on error, Undo toasts
  (`useTasks().setDone/remove` already show them; else `useToast().undo`).
- **Calendar**: `useCalendar(view)` → `{status, needsToken, merged, events, ...}`; one `CalendarProvider`
  fetches while any consumer is mounted (window 30d back → 120d ahead, focus + visibility + view-change +
  `household.pollSeconds` polling, token change). `status === 'needs-token'` → render the inline
  "Load calendar" placeholder whose button calls `connect()` in the tap. Deadlines calendars are never
  fetched for display. Tasks with due dates are shown as task chips by the pages (from `useTasks`).
  After changing a series flag call `invalidateParentFlag(calId, recurringEventId)` then `refetch()`.
  Event writes (flag via patchEvent `extendedProperties.private.showOnShared`, `moveEvent`, insert) go
  through `useBackend().calendar` with `sendUpdates=none` handled by the client.
- **Status slot**: `useStatus().top` only (priority Reconnect Google / wrong account > Alert not set >
  Alert clean-up paused > Health red); `otherCount` → avatar badge. The Setup & Health page reports its
  red-row count with `healthSignals.setRedCount(n)`. Any Google auth/scope failure caught in UI code →
  `googleSignals.report(e, set)`.
- **Reconciler**: created by `BackendProvider` (`createReconciler(deps)`), run debounced
  (`RECONCILE_DEBOUNCE_MS`) after task/profile/household changes and whenever a calendar token appears;
  `useReconciler()` exposes `{lastReport, running, runNow}`. Its mutex is inside the reconciler.
- **Tasks**: `DataStore.createTask` implementations MUST set `alerts = initialAlerts(assignees, dueDate)`,
  `status 'open'`, `repeat: null`, `deletedAt: null`, `createdBy` = session role, timestamps ISO,
  `sortOrder` default = append. Changing `dueDate`/`dueTime`/`assignees` is a plain `updateTask`; the
  reconciler diffs and patches/creates/deletes alert events. Tick via `tickPatch(done, me, now)`.
- **Categories**: max depth 2 (`canSetParent`). Delete: `planDelete()` → prompt → `useCategories().remove(id, plan.storeOpts)`.
  Breadcrumb text via `<Breadcrumb categoryId>` / `useCategories().breadcrumbFor(id)` ("Money › Insurance").
  Starter set: the LIVE store seeds `starterCategorySeed(now, role)` (deterministic ids, idempotent) when the
  first server snapshot is empty; the demo seeds it in its seed data.
- **Profiles / household**: the store creates `users/{uid}` with `defaultProfile(...)` on first sign-in of an
  allowlisted user, and `household/main` with `DEFAULT_HOUSEHOLD` if missing (A or B, idempotent).
  Read settings via `useHousehold().effective` (defaults filled).
- **Documents**: `useDocuments().create/update/markRenewed/remove` keep exactly one renewal task via
  `domain/documents.renewalSync` (create → link `renewalTaskId`). Identity docs: no number field,
  "Never type the document number here". Link checks: `validateVaultLink(url, {isIdentity})`.
  Drive: `useBackend().drive` (`ensureOwnFolder(ownFolderName(name))`, `shareWithReader`, `upload` with
  `driveFileName(...)` + `driveAppProperties(doc)`), store `docsFolderId` with `updateMine`.
- **Google errors**: every live and demo Google method throws `GoogleApiError` (status, reason, kind);
  use `classifyGoogleError`, `isAuthProblem`, `userMessageFor` for copy.
- **Theme**: Mantine theme `theme` (primary colour `duo`, radius 8, type 28/20/16/13, line-height 1.55) +
  CSS variables `var(--duo-surface|surface-muted|border|text|text-muted|accent|person-a|person-b|shared|warning|danger|focus|on-person)`
  (`v('name')` helper, `personColorVar(role|'ours')`). Light/dark via `defaultColorScheme="auto"`;
  Settings toggles with Mantine's `useMantineColorScheme()` (`setColorScheme('light'|'dark'|'auto')`).
  Contrast of text-muted on surface: light 5.82:1, dark 6.92:1 (all tokens checked ≥4.5:1, see theme.ts).
  Desktop breakpoint 900px: `DESKTOP_QUERY`, `useIsDesktop()`; CSS: `$duo-breakpoint-desktop` (postcss-simple-vars).
  Touch targets ≥44px (`mih={44}`). Sheets: `<ResponsiveSheet>` (bottom Drawer on phone, Modal on desktop);
  confirmations: `<ConfirmSheet>` with a specific confirm label.
- **People**: `<PersonBadge who="A"|"B"|"ours">` (initials + colour, accessible name = first name),
  `<PeopleBadges roles>`.
- **PWA**: generateSW, registerType 'prompt', app-shell precache only, NO runtimeCaching;
  `PwaUpdatePrompt` (main.tsx) shows "Update available · Reload". Icons in `public/icons/`.
- **Hosting headers** (`firebase.json`): CSP as Report-Only, Referrer-Policy, HSTS,
  Permissions-Policy camera=(self), COOP same-origin-allow-popups (never same-origin), no-store for
  index.html, immutable for /assets/**, SPA rewrite.
- **Rules**: `firestore.rules.template` with `__ALLOWED_UIDS__` / `__ALLOWED_EMAILS__` placeholders →
  `npm run rules:render` writes git-ignored `firestore.rules` (contains real emails). Tests render the
  template in-process with `TEST_UIDS`/`TEST_EMAILS` (`uid-asha`/`uid-ben`, `asha@example.com`/`ben@example.com`).
  The data-builder should make `test:rules` work without a pre-rendered `firestore.rules` (e.g. render
  with `--test` first if the emulator requires the file).

## Cross-builder dependencies (build against the signatures; stubs throw until the owner lands)

- ui-calendar-builder → todos: `TaskRow` (Today lists), `useEditors().openTaskEditor`.
- ui-calendar/todos/docs → domain: tasks/categories/calendarMerge/documents/time functions.
- state hooks → domain + reconciler + demo (all already called; they throw until implemented).
- data-builder (demo) → alerts-builder: the demo calendar is driven by the real `createReconciler`;
  demo Google fakes must throw `GoogleApiError` like live ones and use `normaliseGoogleEvent`-shaped `CalEvent`s.
- alerts-builder → domain-builder: `calendarClient` uses `normaliseGoogleEvent` (calendarMerge.ts).
- docs-setup-builder → `exportBackup.ts` (own), DriveClient, `healthSignals`, `useGoogleConnect`,
  `backend.calendar.listCalendars()` for Setup checks.

## Known interface gaps (for the integrator; do NOT change backend.ts during the build)

- `DriveClient` has no delete method, so "Delete file too" cannot be done through the interface yet;
  and no "convert to Google Sheet" upload option (export uploads text/csv). Proposed additions:
  `deleteFile(fileId): Promise<void>` and `upload(..., { mimeType?, convertTo?: 'sheet' })`.
- `AuthService` has no explicit "ready" flag; the contract is that `onChange` fires once with the
  initial state (documented in backend.ts). `useSession().ready` relies on it.

## Exported signatures (generated from the compiled declarations, JSDoc stripped — read the source for docs)

`src/domain/types.ts` and `src/services/backend.ts` are verbatim from the brief (plus two aliases in
backend.ts: `NewTaskInput = Parameters<DataStore['createTask']>[0]`, `NewDocumentInput = Parameters<DataStore['createDocument']>[0]`).

### Domain

`src/domain/defaults.ts`
```ts
export declare const ROLES: readonly Role[];
export declare function otherRole(role: Role): Role;
export declare const DEMO_NAMES: Record<Role, string>;
export declare const DEFAULT_RENEWAL_LEAD_DAYS: Record<DocType, number>;
export declare const DEFAULT_POLL_SECONDS = 180;
export declare const DEFAULT_ALERT_TIME = "09:00";
export declare const CALENDAR_WINDOW: {
    readonly backDays: 30;
    readonly aheadDays: 120;
};
export declare const UNDO_MS = 6000;
export declare const RECONCILE_DEBOUNCE_MS = 2000;
export declare const MAX_DELETIONS_PER_RUN = 10;
export declare const DOCUMENTS_CATEGORY: {
    readonly parent: 'Admin';
    readonly child: 'Documents';
};
export declare const DEFAULT_HOUSEHOLD: Household;
export declare const DEFAULT_SETUP_CHECKS: UserProfile['setupChecks'];
export declare function initialsFor(displayName: string): string;
export declare function defaultProfile(input: {
    uid: string;
    role: Role;
    email: string;
    displayName: string;
    timeZone: string;
    now: string;
}): UserProfile;
export declare function pendingAlert(version?: number): TaskAlert;
export declare function initialAlerts(assignees: Role[], dueDate: ISODate | null): Partial<Record<Role, TaskAlert>>;
```

`src/domain/ids.ts`
```ts
export declare function newId(): string;
export declare function base32hexEncode(input: string): string;
export declare function alertEventId(taskId: string, role: Role, version: number): string;
export declare function isValidGoogleEventId(id: string): boolean;
```

`src/domain/time.ts`
```ts
export { dayjs };
export declare function browserTimeZone(): string;
export declare function isValidISODate(s: string): boolean;
export declare function isValidHHmm(s: string): boolean;
export declare function todayISO(zone: string, now?: Date): ISODate;
export declare function nowHHmm(zone: string, now?: Date): HHmm;
export declare function addDays(date: ISODate, n: number): ISODate;
export declare function daysBetween(from: ISODate, to: ISODate): number;
export declare function zonedToInstant(date: ISODate, time: HHmm, zone: string): ISOTimestamp;
export declare function localDateTime(date: ISODate, time: HHmm): string;
export declare function addMinutesLocal(date: ISODate, time: HHmm, minutes: number): {
    date: ISODate;
    time: HHmm;
};
export declare function localDateOf(instant: ISOTimestamp | Date, zone: string): ISODate;
export declare function formatTime(instant: ISOTimestamp | Date, zone: string): HHmm;
export declare function calendarWindow(now: Date, opts?: {
    backDays: number;
    aheadDays: number;
}): {
    timeMin: ISOTimestamp;
    timeMax: ISOTimestamp;
};
export declare function eventStartMs(start: CalEvent['start'], zone: string): number;
export declare function eventStartDate(start: CalEvent['start'], zone: string): ISODate;
export declare function minutesUntil(date: ISODate, time: HHmm | null, zone: string, now: Date, defaultTime?: HHmm): number;
export declare function formatRelative(instant: ISOTimestamp, now: Date): string;
export declare function formatDueLabel(date: ISODate, time: HHmm | null, today: ISODate): string;
export declare function formatDayHeading(date: ISODate, today: ISODate): string;
```

`src/domain/categories.ts`
```ts
export interface CategoryNode {
    category: Category;
    children: Category[];
}
export declare function buildTree(categories: Category[], opts?: {
    includeArchived?: boolean;
}): CategoryNode[];
export type ParentCheck = {
    ok: true;
} | {
    ok: false;
    reason: string;
};
export declare function canSetParent(categories: Category[], id: string | null, parentId: string | null): ParentCheck;
export declare function breadcrumbParts(categories: Category[], id: string | null): Category[];
export declare function breadcrumb(categories: Category[], id: string | null): string;
export interface CategoryDeletePlan {
    categoryId: string;
    moveTasksTo: string | null;
    children: string[];
    needsPromotePrompt: boolean;
    taskMoves: {
        taskId: string;
        toCategoryId: string | null;
    }[];
    storeOpts: {
        moveTasksTo: string | null;
        promoteChildren: boolean;
    };
}
export declare function planDelete(categories: Category[], tasks: Task[], id: string, opts?: {
    promoteChildren?: boolean;
}): CategoryDeletePlan;
export declare function nextSortOrder(siblings: Pick<Category, 'sortOrder'>[]): number;
export declare const STARTER_CATEGORIES: {
    name: string;
    emoji: string | null;
    children: {
        name: string;
        emoji: string | null;
    }[];
}[];
export declare function starterCategoryId(parentName: string, childName?: string): string;
export declare function starterCategorySeed(now: ISOTimestamp, by: Role): Category[];
export declare function findDocumentsCategoryId(categories: Category[]): string | null;
```

`src/domain/tasks.ts`
```ts
export declare function ownerOfList(list: ListId): Role | null;
export declare function assigneesForList(list: ListId, requested?: Role[]): Role[];
export declare function canEditTask(task: Task, me: Role): boolean;
export declare function canTick(task: Task, me: Role): boolean;
export declare function isOverdue(task: Task, today: ISODate, nowTime?: HHmm): boolean;
export declare function sortTasks(tasks: Task[], today: ISODate, nowTime?: HHmm): Task[];
export type SmartFilter = 'assignedToMe' | 'overdue' | 'upcoming' | 'noDate';
export declare const SMART_FILTER_LABELS: Record<SmartFilter, string>;
export declare function smartFilter(tasks: Task[], filter: SmartFilter, me: Role, today: ISODate, nowTime?: HHmm): Task[];
export declare function tasksForList(tasks: Task[], list: ListId, opts?: {
    showCompleted?: boolean;
}): Task[];
export interface TodayGroups {
    overdue: Task[];
    dueToday: Task[];
    next7: Task[];
    partnerOverdue: Task[];
}
export declare function groupForToday(tasks: Task[], me: Role, today: ISODate, nowTime?: HHmm): TodayGroups;
export interface ListChangeEffect {
    assignees: Role[];
    removed: Role[];
    added: Role[];
    needsConfirm: boolean;
}
export declare function listChangeEffect(task: Pick<Task, 'list' | 'assignees'>, newList: ListId, newAssignees?: Role[]): ListChangeEffect;
export declare function doneByLabel(task: Task, profiles: Partial<Record<Role, UserProfile>>, now: Date): string | null;
export declare function tickPatch(done: boolean, me: Role, now: Date): Pick<Task, 'status' | 'completedAt' | 'completedBy'>;
```

`src/domain/alerts.ts`
```ts
export { alertEventId, MAX_DELETIONS_PER_RUN };
export interface AlertSpec {
    taskId: string;
    recipient: Role;
    calendarId: string;
    version: number;
    eventId: string;
    summary: string;
    description: string;
    start: {
        dateTime: string;
        timeZone: string;
    };
    end: {
        dateTime: string;
        timeZone: string;
    };
}
export type AlertBlockReason = 
'not-set-up';
export interface DesiredAlerts {
    specs: AlertSpec[];
    blocked: {
        recipient: Role;
        reason: AlertBlockReason;
    }[];
}
export declare function alertDeepLink(appUrl: string, taskId: string): string;
export declare function alertSummary(task: Pick<Task, 'title' | 'sourceDocId'>): string;
export declare function desiredAlerts(task: Task, profiles: Partial<Record<Role, UserProfile>>, household: Household | null, opts: {
    appUrl: string;
}): DesiredAlerts;
export declare function buildAlertEventBody(spec: AlertSpec): GoogleEventBody;
export declare function buildAlertPatch(spec: AlertSpec): GoogleEventBody;
export declare function alertMatchesSpec(event: CalEvent, spec: AlertSpec): boolean;
export type OrphanReason = 'task-done' | 'task-deleted' | 'task-missing' | 'unassigned' | 'no-due-date' | 'superseded';
export type ReconcileAction = 
{
    type: 'insert';
    spec: AlertSpec;
}
 | {
    type: 'patch';
    spec: AlertSpec;
    event: CalEvent;
}
 | {
    type: 'markOk';
    taskId: string;
    recipient: Role;
    alert: TaskAlert;
}
 | {
    type: 'markPending';
    taskId: string;
    recipient: Role;
    reason: AlertBlockReason;
}
 | {
    type: 'delete';
    event: CalEvent;
    taskId: string | null;
    recipient: Role | null;
    reason: OrphanReason;
};
export interface ReconcileInput {
    tasks: Task[];
    profiles: Partial<Record<Role, UserProfile>>;
    household: Household | null;
    existing: CalEvent[];
    appUrl: string;
    now: ISOTimestamp;
}
export declare function planReconcile(input: ReconcileInput): ReconcileAction[];
export declare function alertNeedsAttention(task: Task, role: Role): boolean;
```

`src/domain/calendarMerge.ts`
```ts
export type CalendarView = 'ours' | 'A' | 'B' | 'everything';
export type ShowOnSharedFlag = '1' | '0' | null;
export type ParentFlagLookup = ReadonlyMap<string, ShowOnSharedFlag>;
export declare function parentFlagKey(calendarId: string, recurringEventId: string): string;
export declare function normaliseGoogleEvent(raw: unknown, source: CalendarSource, calendarId: string): CalEvent | null;
export declare function needsParentFlag(event: CalEvent): boolean;
export declare function effectiveShowOnShared(event: CalEvent, parentFlag: ShowOnSharedFlag | undefined): boolean;
export declare function dedupeKey(event: CalEvent): string;
export interface MergeOptions {
    parentFlags: ParentFlagLookup;
    timeZone: string;
}
export declare function mergeEvents(eventsBySource: Partial<Record<CalendarSource, CalEvent[]>>, opts: MergeOptions): MergedEvent[];
export declare function filterView(merged: MergedEvent[], view: CalendarView): MergedEvent[];
export declare function groupByDay(merged: MergedEvent[], zone: string): {
    date: ISODate;
    events: MergedEvent[];
}[];
export declare function canEditEvent(merged: MergedEvent, me: Role): boolean;
export type MoveCheck = {
    ok: true;
} | {
    ok: false;
    reason: string;
};
export declare function canMoveToOurs(event: CalEvent): MoveCheck;
```

`src/domain/documents.ts`
```ts
export declare const IDENTITY_DOC_TYPES: readonly DocType[];
export declare const DOC_TYPE_LABELS: Record<DocType, string>;
export declare function isIdentityType(t: DocType): boolean;
export declare function leadDaysFor(doc: Pick<DocumentRecord, 'docType' | 'renewalLeadDays'>, household: Household | null): number;
export type ExpiryBadgeState = 'none' | 'ok' | 'soon' | 'expired';
export interface ExpiryBadge {
    state: ExpiryBadgeState;
    label: string;
    daysLeft: number | null;
}
export declare function expiryBadge(doc: Pick<DocumentRecord, 'docType' | 'expiryDate' | 'renewalLeadDays'>, today: ISODate, household: Household | null): ExpiryBadge;
export interface LinkCheck {
    ok: boolean;
    severity: 'ok' | 'warn' | 'error';
    reason: string | null;
}
export declare function validateVaultLink(url: string, opts?: {
    isIdentity?: boolean;
}): LinkCheck;
export declare function renewalTaskTitle(doc: Pick<DocumentRecord, 'docType' | 'holder' | 'title'>, profiles: Partial<Record<Role, UserProfile>>): string;
export declare function renewalTaskFor(doc: DocumentRecord, household: Household | null, profiles: Partial<Record<Role, UserProfile>>, categories: Category[]): NewTaskInput | null;
export type RenewalSync = {
    kind: 'none';
} | {
    kind: 'create';
    input: NewTaskInput;
} | {
    kind: 'update';
    taskId: string;
    patch: Partial<Task>;
}
 | {
    kind: 'remove';
    taskId: string;
};
export declare function renewalSync(doc: DocumentRecord, existing: Task | null, household: Household | null, profiles: Partial<Record<Role, UserProfile>>, categories: Category[]): RenewalSync;
export declare function driveFileName(doc: Pick<DocumentRecord, 'docType' | 'holder'>, holderName: string, year: number): string;
export declare function driveAppProperties(doc: Pick<DocumentRecord, 'id' | 'docType' | 'holder'>): Record<string, string>;
export declare function ownFolderName(displayName: string): string;
```

### Services

`src/config.ts`
```ts
export interface FirebaseWebConfig {
    apiKey: string;
    authDomain: string;
    projectId: string;
    appId: string;
}
export interface AppConfig {
    isDemo: boolean;
    demoReason: 'flag' | 'missing-config' | null;
    firebase: FirebaseWebConfig | null;
    googleClientId: string | null;
    allowedEmails: string[];
    appUrl: string;
}
export type EnvLike = Record<string, string | boolean | undefined>;
export declare function parseEmailList(raw: string): string[];
export declare function parseConfig(env: EnvLike, fallbackOrigin?: string): AppConfig;
export declare function roleForEmail(email: string | null | undefined, allowedEmails: string[]): Role | null;
export declare const config: AppConfig;
```

`src/services/google/errors.ts`
```ts
export type GoogleErrorKind = 'auth' | 'scope' | 'forbidden' | 'notFound' | 'gone' | 'conflict' | 'rateLimit' | 'storageFull' | 'server' | 'network' | 'popupClosed' | 'other';
export declare class GoogleApiError extends Error {
    readonly status: number;
    readonly reason: string | null;
    readonly kind: GoogleErrorKind;
    constructor(status: number, message: string, reason?: string | null, kind?: GoogleErrorKind);
}
export declare function classifyGoogleError(e: unknown): GoogleErrorKind;
export declare function isAuthProblem(e: unknown): boolean;
export declare function isRetryable(e: unknown): boolean;
export declare function googleErrorFromResponse(res: Response): Promise<GoogleApiError>;
export declare function userMessageFor(e: unknown): string;
```

`src/services/google/scopes.ts`
```ts
export declare const SCOPES: Record<GoogleScopeSet, readonly string[]>;
export declare function missingScopes(set: GoogleScopeSet, granted: readonly string[]): string[];
export declare function scopeLabel(scope: string): string;
```

`src/services/google/tokenBroker.ts`
```ts
export interface TokenBrokerOptions {
    clientId: string;
    loginHint: () => string | null;
    loadGis?: () => Promise<void>;
    now?: () => number;
}
export declare function createTokenBroker(opts: TokenBrokerOptions): TokenBroker;
export declare function loadGisScript(): Promise<void>;
export type { GoogleScopeSet };
```

`src/services/google/calendarClient.ts`
```ts
export interface GoogleClientOptions {
    tokens: TokenBroker;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
}
export declare function createCalendarClient(opts: GoogleClientOptions): CalendarClient;
```

`src/services/google/driveClient.ts`
```ts
export declare function createDriveClient(opts: GoogleClientOptions): DriveClient;
```

`src/services/reconciler.ts`
```ts
export interface ReconcileError {
    taskId: string | null;
    recipient: Role | null;
    message: string;
}
export interface ReconcileReport {
    startedAt: ISOTimestamp;
    finishedAt: ISOTimestamp;
    skipped: 'no-token' | 'no-session' | null;
    inserted: number;
    patched: number;
    deleted: number;
    recreated: number;
    markedOk: number;
    pending: number;
    errors: ReconcileError[];
    paused: {
        orphanCount: number;
    } | null;
}
export interface ReconcilerDeps {
    store: DataStore;
    calendar: CalendarClient;
    tokens: TokenBroker;
    me: () => Role | null;
    getProfiles: () => Partial<Record<Role, UserProfile>>;
    getHousehold: () => Household | null;
    appUrl: string;
    now?: () => Date;
}
export interface Reconciler {
    run(tasks: Task[]): Promise<ReconcileReport>;
    isRunning(): boolean;
    lastReport(): ReconcileReport | null;
    onReport(cb: (r: ReconcileReport) => void): Unsub;
}
export declare function createReconciler(deps: ReconcilerDeps): Reconciler;
```

`src/services/exportBackup.ts`
```ts
export interface BackupData {
    exportedAt: ISOTimestamp;
    schemaVersion: 1;
    household: Household | null;
    profiles: Partial<Record<Role, UserProfile>>;
    categories: Category[];
    tasks: Task[];
    documents: DocumentRecord[];
}
export declare function buildBackup(input: Omit<BackupData, 'exportedAt' | 'schemaVersion'>, now: Date): BackupData;
export declare function backupToJson(data: BackupData): string;
export declare function tasksToCsv(tasks: Task[], categories: Category[], profiles: Partial<Record<Role, UserProfile>>): string;
export declare function categoriesToCsv(categories: Category[]): string;
export declare function backupFileName(now: Date, ext: 'json' | 'csv', kind?: string): string;
export declare function downloadText(content: string, filename: string, mime: string): void;
export declare function uploadCsvToDrive(drive: DriveClient, csv: string, opts: {
    folderId: string;
    name: string;
}): Promise<DriveFileInfo>;
```

`src/services/firebase/firebaseApp.ts`
```ts
export interface FirebaseHandles {
    app: FirebaseApp;
    auth: Auth;
    db: Firestore;
}
export declare function initFirebase(cfg: FirebaseWebConfig): FirebaseHandles;
```

`src/services/firebase/authService.ts`
```ts
export declare function createAuthService(h: FirebaseHandles, opts: {
    allowedEmails: string[];
}): AuthService;
```

`src/services/firebase/firestoreStore.ts`
```ts
export declare function createFirestoreStore(h: FirebaseHandles, auth: AuthService): DataStore;
```

`src/services/firebase/liveBackend.ts`
```ts
export declare function createLiveBackend(cfg: AppConfig): Backend;
```

`src/services/demo/demoBackend.ts`
```ts
export declare const DEMO_STORAGE_KEY = "duo-demo-v1";
export interface DemoBackendOptions {
    storage?: Storage | null;
    now?: () => Date;
    latencyMs?: number;
}
export declare function createDemoBackend(opts?: DemoBackendOptions): Backend;
```

`src/services/createBackend.ts`
```ts
export declare function createBackend(cfg?: AppConfig): Promise<Backend>;
```

### State (import from src/state or the individual files)

`src/state/contexts.ts`
```ts
export interface Live<T> {
    data: T;
    loading: boolean;
    error: Error | null;
}
export interface DataState {
    profiles: Live<Partial<Record<Role, UserProfile>>>;
    household: Live<Household | null>;
    categories: Live<Category[]>;
    tasks: Live<Task[]> & {
        meta: SnapshotMeta;
    };
    documents: Live<DocumentRecord[]>;
}
export interface SessionState {
    session: Session | null;
    ready: boolean;
}
export interface ReconcilerState {
    lastReport: ReconcileReport | null;
    running: boolean;
    runNow: () => void;
}
export declare const BackendContext: Context<Backend | null>;
export declare const SessionContext: Context<SessionState>;
export declare const DataContext: Context<DataState | null>;
export declare const ReconcilerContext: Context<ReconcilerState>;
```

`src/state/signals.ts`
```ts
export type GoogleProblem = {
    kind: 'auth';
    set: GoogleScopeSet | null;
} | {
    kind: 'scope';
    set: GoogleScopeSet;
    missing: string[];
} | {
    kind: 'wrong-account';
    expectedEmail: string;
    gotEmail: string;
};
export declare const googleSignals: {
    get: () => GoogleProblem | null;
    subscribe: (l: () => void) => () => void;
    setProblem: (p: GoogleProblem | null) => void;
    clear: () => void;
    report(e: unknown, set?: GoogleScopeSet | null): boolean;
};
export declare const healthSignals: {
    get: () => number;
    subscribe: (l: () => void) => () => void;
    setRedCount: (n: number) => void;
};
export declare function useGoogleProblem(): GoogleProblem | null;
export declare function useHealthRedCount(): number;
```

`src/state/BackendProvider.tsx`
```ts
export interface BackendProviderProps {
    backend?: Backend;
    create?: () => Promise<Backend>;
    children: ReactNode;
}
export declare function BackendProvider({ backend, create, children }: BackendProviderProps): JSX.Element;
```

`src/state/useBackend.ts`
```ts
export declare function useBackend(): Backend;
```

`src/state/useSession.ts`
```ts
export interface UseSession {
    session: Session | null;
    ready: boolean;
    role: Role | null;
    isMember: boolean;
    signIn: () => Promise<void>;
    signOut: () => Promise<void>;
}
export declare function useSession(): UseSession;
```

`src/state/useProfiles.ts`
```ts
export interface UseProfiles {
    me: UserProfile | null;
    partner: UserProfile | null;
    byRole: Partial<Record<Role, UserProfile>>;
    myRole: Role | null;
    partnerRole: Role | null;
    nameOf: (role: Role) => string;
    initialsOf: (role: Role) => string;
    loading: boolean;
    error: Error | null;
    updateMine: (patch: Partial<UserProfile>) => Promise<void>;
}
export declare function useProfiles(): UseProfiles;
```

`src/state/useHousehold.ts`
```ts
export interface UseHousehold {
    household: Household | null;
    effective: Household;
    loading: boolean;
    error: Error | null;
    update: (patch: Partial<Household>) => Promise<void>;
}
export declare function useHousehold(): UseHousehold;
```

`src/state/useCategories.ts`
```ts
export interface UseCategories {
    categories: Category[];
    tree: CategoryNode[];
    byId: ReadonlyMap<string, Category>;
    loading: boolean;
    error: Error | null;
    breadcrumbFor: (id: string | null) => string;
    partsFor: (id: string | null) => Category[];
    create: (input: {
        name: string;
        emoji: string | null;
        parentId: string | null;
    }) => Promise<string>;
    update: (id: string, patch: Partial<Pick<Category, 'name' | 'emoji' | 'sortOrder' | 'archivedAt'>>) => Promise<void>;
    move: (id: string, newParentId: string | null) => Promise<void>;
    remove: (id: string, opts: {
        moveTasksTo: string | null;
        promoteChildren: boolean;
    }) => Promise<void>;
}
export declare function useCategories(): UseCategories;
```

`src/state/useTasks.ts`
```ts
export interface SaveResult<T> {
    value: T;
    grant: ConnectResult | null;
}
export interface UseTasks {
    tasks: Task[];
    meta: SnapshotMeta;
    loading: boolean;
    error: Error | null;
    byId: (id: string) => Task | undefined;
    create: (input: NewTaskInput) => Promise<SaveResult<Task>>;
    update: (id: string, patch: Partial<Task>) => Promise<SaveResult<void>>;
    setDone: (task: Task, done: boolean, opts?: {
        undo?: boolean;
    }) => Promise<void>;
    remove: (task: Task, opts?: {
        undo?: boolean;
    }) => Promise<void>;
    restore: (id: string) => Promise<void>;
}
export declare function useTasks(): UseTasks;
export declare function useRecentlyDeleted(): {
    tasks: Task[];
    loading: boolean;
};
```

`src/state/useDocuments.ts`
```ts
export interface UseDocuments {
    documents: DocumentRecord[];
    loading: boolean;
    error: Error | null;
    create: (input: NewDocumentInput) => Promise<DocumentRecord>;
    update: (id: string, patch: Partial<DocumentRecord>) => Promise<void>;
    remove: (doc: DocumentRecord) => Promise<void>;
    markRenewed: (doc: DocumentRecord, newExpiry: ISODate | null) => Promise<void>;
}
export declare function useDocuments(): UseDocuments;
```

`src/state/useCalendar.tsx`
```ts
export type { CalendarView };
export interface CalendarSourceRef {
    calendarId: string;
    source: CalendarSource;
}
export interface CalendarFailure {
    calendarId: string;
    source: CalendarSource;
    error: Error;
}
export type CalendarStatus = 'idle' | 'needs-token' | 'loading' | 'ready' | 'error';
export declare function calendarSources(profiles: Partial<Record<Role, UserProfile>>, household: Household | null): CalendarSourceRef[];
export declare function CalendarProvider({ children }: {
    children: ReactNode;
}): JSX.Element;
export interface UseCalendar {
    status: CalendarStatus;
    needsToken: boolean;
    merged: MergedEvent[];
    events: MergedEvent[];
    view: CalendarView;
    failures: CalendarFailure[];
    error: Error | null;
    lastLoadedAt: Date | null;
    refreshing: boolean;
    sources: CalendarSourceRef[];
    window: {
        timeMin: string;
        timeMax: string;
    };
    timeZone: string;
    refetch: () => Promise<void>;
    connect: () => Promise<ConnectResult>;
    invalidateParentFlag: (calendarId: string, recurringEventId: string) => void;
}
export declare function useCalendar(view?: CalendarView): UseCalendar;
```

`src/state/useStatus.ts`
```ts
export type StatusKind = 'reconnect-google' | 'wrong-account' | 'alert-not-set' | 'cleanup-paused' | 'health-red';
export interface StatusItem {
    kind: StatusKind;
    tone: 'danger' | 'warning';
    message: string;
    actionLabel: string;
    action: {
        type: 'connect-calendar';
    } | {
        type: 'navigate';
        to: string;
    } | {
        type: 'run-reconciler';
    };
    count?: number;
}
export interface UseStatus {
    top: StatusItem | null;
    others: StatusItem[];
    otherCount: number;
}
export declare function countAlertsNotSet(tasks: Task[], profiles: Partial<Record<Role, UserProfile>>): number;
export declare function useStatus(): UseStatus;
```

`src/state/googleGrant.ts`
```ts
export type ConnectError = {
    kind: 'wrong-account';
    expectedEmail: string;
    gotEmail: string;
    message: string;
} | {
    kind: 'scope-missing';
    missing: string[];
    message: string;
} | {
    kind: 'popup-closed';
    message: string;
} | {
    kind: 'failed';
    message: string;
};
export type ConnectResult = {
    ok: true;
} | {
    ok: false;
    error: ConnectError;
};
export interface GrantContext {
    sessionEmail: string | null;
    myProfile: UserProfile | null;
}
export declare function requestGrant(backend: Backend, ctx: GrantContext, set: GoogleScopeSet): Promise<ConnectResult>;
export declare function startCalendarGestureIfNeeded(backend: Backend, ctx: GrantContext): Promise<ConnectResult> | null;
```

`src/state/useGoogleConnect.ts`
```ts
export type { ConnectError, ConnectResult };
export interface UseGoogleConnect {
    connected: Record<GoogleScopeSet, boolean>;
    grantedScopes: string[];
    connect: (set: GoogleScopeSet) => Promise<ConnectResult>;
    disconnect: () => Promise<void>;
    pending: GoogleScopeSet | null;
    lastError: ConnectError | null;
}
export declare function useGoogleConnect(): UseGoogleConnect;
```

`src/state/useOnline.ts`
```ts
export declare function useOnline(): boolean;
```

`src/state/useToast.ts`
```ts
export interface UseToast {
    show: (o: ToastOptions) => string;
    undo: (o: UndoToastOptions) => string;
    error: (message: string, title?: string) => string;
}
export declare function useToast(): UseToast;
```

`src/state/useReconciler.ts`
```ts
export declare function useReconciler(): ReconcilerState;
```

`src/state/editors.tsx`
```ts
export interface TaskEditorDefaults {
    title: string;
    list: ListId;
    assignees: Role[];
    categoryId: string | null;
    dueDate: ISODate | null;
    dueTime: HHmm | null;
}
export interface TaskEditorRequest {
    taskId?: string;
    defaults?: Partial<TaskEditorDefaults>;
}
export type EventSheetRequest = 
{
    mode: 'view';
    merged: MergedEvent;
}
 | {
    mode: 'create';
    defaults?: {
        date?: ISODate;
        time?: HHmm;
        allDay?: boolean;
        target?: 'mine' | 'ours';
    };
}
 | {
    mode: 'share';
    event: CalEvent;
};
export type QuickAddKind = 'task' | 'event';
export interface EditorsApi {
    taskEditor: TaskEditorRequest | null;
    eventSheet: EventSheetRequest | null;
    openTaskEditor: (req?: TaskEditorRequest) => void;
    closeTaskEditor: () => void;
    openEventSheet: (req: EventSheetRequest) => void;
    closeEventSheet: () => void;
    quickAdd: (kind: QuickAddKind) => void;
    registerQuickAdd: (kind: QuickAddKind, handler: () => void) => () => void;
}
export declare function EditorsProvider({ children }: {
    children: ReactNode;
}): JSX.Element;
export declare function useEditors(): EditorsApi;
export declare function useQuickAddHandler(kind: QuickAddKind, handler: (() => void) | null): void;
```

### UI shared + cross-builder components

`src/ui/theme.ts`
```ts
export type TokenName = 'surface' | 'surface-muted' | 'border' | 'text' | 'text-muted' | 'accent' | 'person-a' | 'person-b' | 'shared' | 'warning' | 'danger' | 'focus' | 'on-person';
export declare const tokens: Record<'light' | 'dark', Record<TokenName, string>>;
export declare const v: (name: TokenName) => string;
export declare function personColorVar(who: Role | 'ours'): string;
export declare const FONT_STACK = "Inter, ui-sans-serif, system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif";
export declare const theme: MantineThemeOverride;
export declare const DESKTOP_QUERY = "(min-width: 900px)";
export declare const cssVariablesResolver: CSSVariablesResolver;
```

`src/ui/components/PersonBadge.tsx`
```ts
export interface PersonBadgeProps {
    who: Role | 'ours';
    size?: 'xs' | 'sm' | 'md';
    withName?: boolean;
    decorative?: boolean;
}
export declare function PersonBadge({ who, size, withName, decorative }: PersonBadgeProps): JSX.Element;
export declare function PeopleBadges({ roles, size }: {
    roles: Role[];
    size?: PersonBadgeProps['size'];
}): JSX.Element;
```

`src/ui/components/Breadcrumb.tsx`
```ts
export interface BreadcrumbProps extends Omit<TextProps, 'children'> {
    categoryId: string | null;
    withEmoji?: boolean;
}
export declare function Breadcrumb({ categoryId, withEmoji, ...textProps }: BreadcrumbProps): JSX.Element;
```

`src/ui/components/EmptyState.tsx`
```ts
export interface EmptyStateProps {
    title: string;
    description?: string;
    icon?: ReactNode;
    action?: {
        label: string;
        onClick: () => void;
    } | ReactNode;
}
export declare function EmptyState({ title, description, icon, action }: EmptyStateProps): JSX.Element;
```

`src/ui/components/ListSkeleton.tsx`
```ts
export declare function ListSkeleton({ rows, label }: {
    rows?: number;
    label?: string;
}): JSX.Element;
```

`src/ui/components/OfflineCard.tsx`
```ts
export declare function OfflineCard({ detail }: {
    detail?: string;
}): JSX.Element;
```

`src/ui/components/WaitingForPartnerCard.tsx`
```ts
export interface WaitingForPartnerCardProps {
    partnerName: string;
    what?: string;
    children?: ReactNode;
}
export declare function WaitingForPartnerCard({ partnerName, what, children }: WaitingForPartnerCardProps): JSX.Element;
```

`src/ui/components/ErrorCard.tsx`
```ts
export interface ErrorCardProps {
    title?: string;
    message: string;
    onRetry?: () => void;
    retryLabel?: string;
}
export declare function ErrorCard({ title, message, onRetry, retryLabel }: ErrorCardProps): JSX.Element;
```

`src/ui/components/PlainText.tsx`
```ts
export declare function safeHttpUrl(raw: string): string | null;
export declare function splitLinks(text: string): (string | {
    href: string;
    text: string;
})[];
export interface PlainTextProps extends Omit<TextProps, 'children'> {
    text: string | null | undefined;
    linkify?: boolean;
    fallback?: ReactNode;
    lineClamp?: number;
}
export declare function PlainText({ text, linkify, fallback, ...rest }: PlainTextProps): JSX.Element;
```

`src/ui/components/ResponsiveSheet.tsx`
```ts
export interface ResponsiveSheetProps {
    opened: boolean;
    onClose: () => void;
    title: ReactNode;
    children: ReactNode;
    size?: string | number;
}
export declare function useIsDesktop(): boolean;
export declare function ResponsiveSheet({ opened, onClose, title, children, size }: ResponsiveSheetProps): JSX.Element;
```

`src/ui/components/ConfirmSheet.tsx`
```ts
export interface ConfirmSheetProps {
    opened: boolean;
    onClose: () => void;
    title: string;
    message?: ReactNode;
    confirmLabel: string;
    cancelLabel?: string;
    tone?: 'default' | 'danger';
    onConfirm: () => void | Promise<void>;
    loading?: boolean;
    children?: ReactNode;
}
export declare function ConfirmSheet({ opened, onClose, title, message, confirmLabel, cancelLabel, tone, onConfirm, loading, children, }: ConfirmSheetProps): JSX.Element;
```

`src/ui/components/UndoToast.tsx`
```ts
export type ToastTone = 'info' | 'success' | 'warning' | 'danger';
export interface UndoToastOptions {
    message: string;
    onUndo: () => void | Promise<void>;
    undoLabel?: string;
    durationMs?: number;
}
export declare function showUndoToast({ message, onUndo, undoLabel, durationMs }: UndoToastOptions): string;
export interface ToastOptions {
    message: string;
    title?: string;
    tone?: ToastTone;
    durationMs?: number | false;
}
export declare function showToast({ message, title, tone, durationMs }: ToastOptions): string;
```

`src/ui/components/PwaUpdatePrompt.tsx`
```ts
export declare function PwaUpdatePrompt(): null;
```

`src/ui/todos/TaskRow.tsx`
```ts
export interface TaskRowProps {
    task: Task;
    onOpen?: (task: Task) => void;
    showBreadcrumb?: boolean;
    showList?: boolean;
    pendingSync?: boolean;
}
export declare function TaskRow({ task, onOpen }: TaskRowProps): JSX.Element;
```

`src/ui/todos/TaskEditor.tsx`
```ts
export interface TaskEditorProps {
    opened: boolean;
    request: TaskEditorRequest | null;
    onClose: () => void;
}
export declare function TaskEditor({ opened, request, onClose }: TaskEditorProps): JSX.Element;
```

`src/ui/calendar/EventSheet.tsx`
```ts
export interface EventSheetProps {
    opened: boolean;
    request: EventSheetRequest | null;
    onClose: () => void;
}
export declare function EventSheet({ opened, request, onClose }: EventSheetProps): JSX.Element;
```

`src/ui/layout/AppLayout.tsx`
```ts
export declare function AppLayout(): JSX.Element;
```

`src/ui/layout/StatusSlot.tsx`
```ts
export declare function StatusSlot(): JSX.Element | null;
```

`src/ui/layout/DemoPill.tsx`
```ts
export declare function DemoPill(): JSX.Element | null;
```

`src/ui/layout/Fab.tsx`
```ts
export declare function Fab({ bottomOffset }: {
    bottomOffset: string;
}): JSX.Element;
```

`src/ui/layout/AvatarMenu.tsx`
```ts
export declare function AvatarMenu(): JSX.Element | null;
```

`src/ui/layout/EditorHost.tsx`
```ts
export declare function EditorHost(): JSX.Element;
```

`src/ui/layout/navItems.ts`
```ts
export interface NavItem {
    to: string;
    label: string;
    icon: ComponentType<{
        size?: number;
        stroke?: number;
    }>;
}
export declare const NAV_ITEMS: NavItem[];
```

`src/App.tsx`
```ts
export declare const ROUTES: {
    readonly today: '/';
    readonly calendar: '/calendar';
    readonly todos: '/todos';
    readonly docs: '/docs';
    readonly setup: '/setup';
    readonly settings: '/settings';
    readonly signIn: '/signin';
    readonly private: '/private';
};
export declare function App(): JSX.Element;
```

### Test utilities (shared)

`src/test/fakeBackend.ts`
```ts
export interface FakeSeed {
    session?: Session | null;
    profiles?: Partial<Record<Role, UserProfile>>;
    household?: Household | null;
    categories?: Category[];
    tasks?: Task[];
    documents?: DocumentRecord[];
}
export declare function fakeProfile(role: Role, patch?: Partial<UserProfile>): UserProfile;
export declare function fakeTask(patch?: Partial<Task>): Task;
export declare function createFakeBackend(seed?: FakeSeed): Backend & {
    emit: () => void;
};
```

`src/test/render.tsx`
```ts
export declare function renderWithProviders(ui: ReactElement, opts?: {
    backend?: Backend;
    route?: string;
}): RenderResult & {
    backend: Backend;
};
```

Pages: `TodayPage`, `CalendarPage`, `TodosPage`, `DocumentsPage`, `SetupHealthPage`, `SettingsPage`, `SignInPage`, `PrivatePage`, `NotFound` — `export function <Name>(): JSX.Element` in `src/ui/pages/<Name>.tsx`, no props. SignInPage and PrivatePage render outside AppLayout (full screen).

## Changes from the review fixes (28 Nov 2026)

- `TokenBroker`: interactive grants are held **unverified** until `confirm(token)`; new `reject(token, {revoke?})`, `scopesOf(token)`; `getToken(set, { interactive, alsoFor? })` asks for several scope sets in one popup. `requestGrant` runs `calendar.whoAmI(token)` on the just-granted token, then confirms it. Tokens are dropped when the Firebase session ends or changes (BackendProvider, live mode).
- `CalendarClient.whoAmI(token?)`: checks that exact bearer.
- `DriveClient.findSubfolder(parentId, name)` (find-only) and `deleteFile(id, { permanent? })` (ID scans are deleted, not trashed).
- `SnapshotMeta.pendingIds?`: exact per-row "Not synced yet" (Firestore `doc.metadata.hasPendingWrites`).
- `MergedEvent.copies?` / `flaggedBy?`; `mergeEvents(..., { viewer })` makes the viewer's own copy the representative.
- `ReconcileReport.paused.candidates`, `ReconcilerState.recentLog`, `calendarAccessMessage`, `safeDeadlineIds`.
- `services/driveHealth.ts` + `state/useDriveHealth.tsx`: app-wide Drive sharing scan (feeds the health badge).
- Firestore rules: `sourceDocId` immutable; renewal tasks on the partner's list need the canonical title, no notes, and (on create) the document linked to the task in the same batch (`firestoreStore.createTask` batches it); `completedBy` must be the writer; document link/file/type changes only by creator, holder or Drive owner; every `extraCalendarIds` element type-checked.
- `@mantine/schedule` removed (it bundled `rrule`, which the brief bans); the desktop week/month grid is a plain CSS grid (`ui/calendar/MonthWeekGrid.tsx`).
- Build: only SHA-256 hashes of the allowlisted emails reach the bundle (`VITE_ALLOWED_EMAIL_HASHES`, computed in vite.config); live builds drop the demo chunk; a partial Firebase config fails the build.
