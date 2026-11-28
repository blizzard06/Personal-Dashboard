# Duo Dashboard

A private, phone-first web app (installable PWA) for exactly two people on personal Gmail
accounts. It puts four things in one calm place:

- **Calendar**: a shared calendar ("Ours"), both people's own calendars (each fully visible to the
  other), and a way to share a personal event into Ours.
- **To-dos**: a personal list for each person plus a shared list, "Ours". Categories go one level
  deep (for example "Money › Insurance"). A to-do can be assigned to one person or to both.
- **Deadline reminders**: Google Calendar delivers them as a pop-up and an email. The app writes one
  15-minute "Due: …" event per assignee on that person's own "Deadlines" calendar.
- **Documents**: an index of household documents and ID scans kept in each person's own Google
  Drive. Every document with an expiry date gets exactly one renewal to-do.

There is no server. Firestore (Firebase Spark plan, no billing account) holds the to-dos,
categories, document index and settings. Calendar events and files stay in Google. Each phone
talks to Google directly with its owner's own token, and the token is kept in memory only.

The full design is in `docs/BUILD_BRIEF.md` (the contract), `docs/design-final.json` and
`docs/design-critiques.json`. File-by-file signatures are in `docs/CONTRACT.md`.

## Try it in demo mode (no accounts needed)

```bash
npm ci
VITE_DEMO=1 npm run dev        # http://localhost:5173
```

Demo mode starts on its own whenever `VITE_DEMO=1` is set **or** any Firebase setting is missing,
so a fresh clone with no `.env` is always in demo mode. Demo mode:

- shows a "Demo mode — example data" pill in the header and never contacts Google or Firebase;
- seeds two people, **Asha** and **Ben**, with to-dos, documents and about 20 calendar events. The
  seed includes a joint invitation on both calendars, a weekly series with one instance shown in
  Ours, a Private event on Ben's calendar, Asha's "Work" and Ben's "Gym" calendars, and a declined
  invitation;
- runs the **real** alert reconciler against an in-memory Google Calendar, so creating a dated
  to-do really creates alert events on the demo Deadlines calendars;
- keeps its data in `localStorage`, so a reload keeps your changes. Settings → **Reset demo data**
  starts over, and Settings → **View as** switches between Asha and Ben.

"Load calendar" and the Google prompts are simulated: tapping them grants a demo token at once.

A production build of the demo, served the way Firebase Hosting would serve it:

```bash
VITE_DEMO=1 npm run build && npx vite preview --port 4173
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on port 5173 |
| `npm run build` | Type-checks, then builds the app and the service worker into `dist/` |
| `npm run preview` | Serves `dist/` on port 4173 |
| `npm run typecheck` | `tsc --noEmit` (TypeScript 7, strict, `noUncheckedIndexedAccess`) |
| `npm test` | Vitest (jsdom): domain logic, reconciler, Google clients, demo backend and UI |
| `npm run test:rules` | Starts the Firestore emulator and runs the security-rules tests (needs Java 21) |
| `npm run rules:render` | Writes `firestore.rules` from the template and `.env` (`-- --bootstrap`, `-- --test`) |
| `npm run icons` | Regenerates the PWA icons in `public/icons/` |

Setting up the real Firebase project and Google accounts is covered step by step in
[`docs/SETUP.md`](docs/SETUP.md). What to do when things go wrong (lost phone, separation, death,
suspected compromise, monthly backup) is in [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

## Architecture

```
UI (React 19 + Mantine 9)  ──hooks──▶  state/ (BackendProvider, useTasks, useCalendar, …)
                                            │  only through useBackend()
                                            ▼
                         services/backend.ts  — the Backend interface
                 ┌──────────────────────────┴───────────────────────────┐
         services/demo/ (in memory)                      services/firebase/ + services/google/
         demoStore · demoCalendar · demoDrive            Firestore · Firebase Auth · GIS tokens ·
                                                         Calendar REST · Drive REST
                                            ▲
                    services/reconciler.ts  — turns the alert plan into Calendar writes
                                            ▲
                    domain/  — pure TypeScript, no I/O: tasks, categories, alerts plan,
                               calendar merge, documents, time zones
```

- **One interface, two backends.** `services/backend.ts` defines `AuthService`, `DataStore`,
  `TokenBroker`, `CalendarClient` and `DriveClient`. `createBackend()` picks the demo backend or the
  live one. Each is loaded with a dynamic `import()`, so a demo build never downloads Firebase.
  UI code never imports `firebase/*` and never calls Google URLs.
- **Domain is pure.** Everything that decides something (who may edit a to-do, how the calendars
  merge and de-duplicate, which alert events should exist, when a renewal is due) is a pure
  function in `src/domain/` with unit tests. "Now" is always passed in.
- **Alerts.** `domain/alerts.ts` works out the alert events each to-do should have. The
  reconciler compares that with both Deadlines calendars and inserts, patches or deletes events.
  Each event has a deterministic id, so two phones never make duplicates. A 409 is read back
  before an alert is marked "ok". Before deleting anything it re-reads the to-do from the server,
  deletes at most 10 per run, and logs every write.
- **Tokens.** Google Identity Services token model, memory only. A Save tap that needs Google asks
  for the token synchronously inside the tap. After every grant the app checks the scopes and the
  account (`whoAmI()`) and rejects the wrong Google account.
- **Security rules** (`firestore.rules.template`) allow only the two allowlisted UIDs and emails,
  signed in with Google with a verified email and a recent enough `auth_time`. They also check
  field types, category depth, personal-list ownership and soft deletes. The emulator tests in
  `tests/rules/` run the real store against the real rules.
- **PWA.** `vite-plugin-pwa` precaches the app shell only, with no runtime caching of Google or
  Firestore responses. An "Update available" toast appears when a new version is deployed.

## Where things live

| Path | Contents |
|---|---|
| `src/domain/` | Types (`types.ts`), defaults, ids, tasks, categories, alerts, calendarMerge, documents, time |
| `src/services/backend.ts` | The Backend interfaces |
| `src/services/demo/` | Demo backend, seed data, in-memory Calendar and Drive |
| `src/services/firebase/` | Firebase app, auth (popup with redirect fallback), Firestore store, shared store logic |
| `src/services/google/` | Token broker (GIS), Calendar and Drive REST clients, error classification, retry helper |
| `src/services/reconciler.ts` | Alert reconciler (409 read-back, safe deletion, loop breakers) |
| `src/services/exportBackup.ts` | JSON and CSV backup, "Save as a Google Sheet" |
| `src/state/` | `BackendProvider` and the hooks the UI uses |
| `src/ui/layout/` | App shell: header, sidebar, bottom tabs, status slot, "+" button |
| `src/ui/pages/` | Today, Calendar, To-dos, Docs, Setup & Health, Settings, Sign-in, Private, Not found |
| `src/ui/{calendar,todos,documents,setup,components}/` | Page parts and shared components |
| `src/ui/theme.ts`, `src/ui/global.css` | Design tokens (CSS variables), light and dark |
| `firestore.rules.template`, `scripts/render-rules.mjs` | Security rules and the renderer that fills in the allowlist |
| `tests/rules/` | Firestore emulator tests |
| `firebase.json` | Hosting (headers, CSP Report-Only, SPA rewrite) and emulator config |
| `docs/screenshots/` | Phone and desktop screenshots of every page, light and dark (demo data) |
