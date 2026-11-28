# Owner setup: from nothing to the live dashboard

This guide is for the owner (person A). It takes about two hours, plus the Phase 0 tests on real
phones. Nothing here needs a credit card: the Firebase project stays on the free **Spark** plan
with **no billing account**.

Throughout, `<domain>` means your Firebase Hosting domain, for example
`duo-dashboard-1234.web.app`. Person A is the first email in the allowlist and person B the second.

Until steps 1–8 are done the app runs in demo mode. That is expected.

---

## 0. Before you start: harden both Google accounts

Both people do this on their own account. Go-live waits until it is done:

1. Turn on **2-Step Verification** and add a **passkey** (myaccount.google.com → Security).
2. Check the recovery phone and email.
3. Set up **Inactive Account Manager** with the partner as trusted contact
   (myaccount.google.com → Data & privacy → "Make a plan for your digital legacy").
4. Install the **Google Calendar** app on your phone and allow its notifications.
5. Owner only: passkey or 2FA on the **GitHub** account and the Google account that owns the
   Firebase/GCP project. Either one can deploy code that runs with both people's Google tokens.

The Setup & Health page asks you to tick these, and "Passkeys on both Google accounts" stays red
until **both** of you have ticked it.

## 1. Create the Firebase project (Spark, no billing)

1. Go to console.firebase.google.com → **Add project**. Turn Google Analytics **off**.
2. Leave it on the **Spark** plan. Never click "Upgrade", and never link a billing account.
3. **Build → Firestore Database → Create database**, production mode, in a region near you
   (for example `eur3` or `nam5`). The region can't be changed later.
4. **Build → Authentication → Get started → Sign-in method → Google → Enable**. Set the public
   name to "Duo Dashboard" and the support email to your own address.
5. **Build → Hosting → Get started**. You only need the site name it gives you: that is `<domain>`.
6. **Project settings → General → Your apps → Web app (`</>`)**. Register "Duo Dashboard" and copy
   `apiKey`, `projectId` and `appId`. Do not tick "Also set up Firebase Hosting" here.

## 2. OAuth consent screen: External, In production, unverified, no logo

Firebase created a Google Cloud project with the same name. Open console.cloud.google.com and
select it.

1. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding / Audience).
2. **User type: External.** Internal is impossible for personal Gmail accounts.
3. App name "Duo Dashboard", your email as the support and developer contact.
   **Do not upload a logo.** A logo starts Google's brand verification.
4. **Audience → Publishing status → Publish app → In production.** Do this **before** either of you
   grants anything for real. In "Testing", every consent expires after 7 days.
   If either of you consented while it was in Testing, remove the app at
   myaccount.google.com/permissions and connect again.
5. **Leave the app unverified on purpose.** Personal-use apps with fewer than 100 users may stay
   unverified. Each of you will see "Google hasn't verified this app" once, the first time you
   connect Google Calendar (not at sign-in). Tap **Advanced → Go to `<domain>` (unsafe)**.
6. Never submit the app for verification, never add a logo, and never switch back to Testing.
   Don't sign in with throwaway test accounts either: the 100-user cap counts every account that
   has ever used the project.
7. **Data Access**: you don't need to add scopes here. The app asks for them at run time. They are:
   `openid`, `email`, `profile` (sign-in), `calendar.events`, `calendar.calendarlist.readonly`
   (Calendar), and `drive.file` (Documents, asked for only the first time). Check on this page
   that `calendar.events` is listed as *sensitive* and `drive.file` as *non-sensitive*.

## 3. OAuth client: origins and the `/__/auth/handler` redirect

1. **APIs & Services → Credentials.** Firebase already made a "Web client (auto created by Google
   Service)". Use that one, so Firebase Auth and the Calendar/Drive tokens share one client and one
   consent screen.
2. **Authorised JavaScript origins:**
   - `https://<domain>`
   - `http://localhost:5173` (development only; remove it once you're live)
3. **Authorised redirect URIs:**
   - `https://<domain>/__/auth/handler`
4. Copy the **Client ID** (`….apps.googleusercontent.com`). There is no client secret in the
   browser, and the app never uses one.

## 4. Restrict the API key

**APIs & Services → Credentials → API keys → "Browser key (auto created by Firebase)"**:

1. **Application restrictions → Websites:** `https://<domain>/*` (add `http://localhost:5173/*`
   while developing).
2. **API restrictions → Restrict key**, and allow only: Identity Toolkit API, Token Service API,
   Cloud Firestore API, Firebase Installations API.
   The key is public by design (it ships in the web app). These restrictions stop other sites
   from using it.

## 5. Enable the Calendar and Drive APIs

**APIs & Services → Library**: enable **Google Calendar API** and **Google Drive API**. Don't
enable anything else. Firebase has already enabled what it needs.

## 6. Put `authDomain` on the hosting domain

Use **`<domain>`** (for example `duo-dashboard-1234.web.app`) as `authDomain`, **not**
`<project>.firebaseapp.com`. The sign-in helper page then runs on the same site as the app. That
is what makes sign-in work in iPhone Safari and in the installed app, where third-party storage is
blocked. Firebase Hosting serves `/__/auth/handler` on your domain automatically. That is why
step 3 lists that redirect URI.

## 7. Fill in `.env`

```bash
cp .env.example .env
```

| Variable | Value |
|---|---|
| `VITE_DEMO` | `0` (or delete the line) |
| `VITE_FIREBASE_API_KEY` | from step 1.6 |
| `VITE_FIREBASE_AUTH_DOMAIN` | `<domain>` (step 6) |
| `VITE_FIREBASE_PROJECT_ID` | from step 1.6 |
| `VITE_FIREBASE_APP_ID` | from step 1.6 |
| `VITE_GOOGLE_CLIENT_ID` | from step 3.4 |
| `VITE_ALLOWED_EMAILS` | `a@gmail.com,b@gmail.com`: person A first. The build ships only SHA-256 hashes of these (never the addresses); the rules are the real allowlist |
| `ALLOWED_EMAILS` | the same two addresses, same order (used only by the rules renderer) |
| `ALLOWED_UIDS` | leave empty for now (step 8) |
| `VITE_APP_URL` | `https://<domain>` (no trailing slash; alert events link back here) |

`.env` and the rendered `firestore.rules` are git-ignored. Never commit them.

## 8. Rules: deploy in bootstrap mode, collect the UIDs, then lock to UIDs

The rules allow only two Firebase user ids (UIDs), and you don't know them until each person has
signed in once.

```bash
npm ci
npm install -g firebase-tools@15.36.0   # or use: npx firebase …
firebase login
firebase use --add                       # pick your project, alias "default"

# 8a. Bootstrap rules: each person may create only their own profile, matched by email.
npm run rules:render -- --bootstrap
npm run build
ALLOW_CSP_REPORT_ONLY=1 firebase deploy --only hosting,firestore:rules,firestore:indexes   # Phase 0: CSP still Report-Only
```

8b. Both of you open `https://<domain>` and tap **Sign in with Google**. The app has no shared
data yet. In bootstrap mode it is only waiting for your profiles.

8c. Copy both UIDs from **Firebase console → Authentication → Users** (the "User UID" column).
Settings → "Account ID" in the app shows the same value. Put them in `.env` in the same order as
the emails:

```
ALLOWED_UIDS=<uid of A>,<uid of B>
```

8d. Render the real rules and deploy them:

```bash
npm run rules:render
firebase deploy --only firestore:rules
```

Reload the app on both phones. Shared data (household, categories, to-dos) now loads. While
you're in the Authentication console, delete any user who isn't one of you two. Strangers can
create a sign-in record but can't read anything.

## 9. Deploy

From your own machine (no CI deploy token, on purpose):

```bash
npm run typecheck && npm test && npm run test:rules
npm run build
ALLOW_CSP_REPORT_ONLY=1 firebase deploy --only hosting,firestore:rules,firestore:indexes   # until T3 below is done
```

`firebase.json` sends the security headers. The CSP is sent as **Report-Only** at first, and
Report-Only **protects nothing** (there is no report endpoint either), so switching it on is a
required step, not an option:

1. Run the Phase 0 sign-in tests (T3), both popup and redirect sign-in, with the browser console
   open. The `**` header also covers Firebase's own `/__/auth/handler` and `/__/auth/iframe`
   pages, so redirect sign-in is the test that matters.
2. When there are no violations, rename the header key to `Content-Security-Policy` and deploy
   again. Repeat T3 once with the enforcing header.

A hosting deploy checks this (`scripts/check-csp.mjs`, run by `predeploy` in `firebase.json`): while
the header is still Report-Only it **fails**, unless you deploy with `ALLOW_CSP_REPORT_ONLY=1`
(e.g. `ALLOW_CSP_REPORT_ONLY=1 firebase deploy --only hosting`), which is meant for the Phase 0
test deploys only.

`frame-src` allows only `'self'` and `accounts.google.com`: `authDomain` is the hosting domain
(step 3), so no `*.firebaseapp.com` frame is needed. If you kept `authDomain` on
`<project-id>.firebaseapp.com`, add exactly `https://<project-id>.firebaseapp.com` (never the
wildcard). `index.html` and the app routes are `no-store`, and
`/assets/**` is cached as immutable. After each deploy, open phones see **Update available ·
Reload**.

On each phone: open `https://<domain>` in Safari or Chrome → Share → **Add to Home Screen**.

## 10. The five calendars

Create and share these in the Google Calendar **web** UI (calendar.google.com → Settings). It
takes about 20 minutes. The app finds them by name in Setup → "Match your calendars".

| # | Calendar | Owner | Share with the partner as | Notes |
|---|---|---|---|---|
| 1 | **Ours** (new calendar, name it "Ours") | A | **Make changes and manage sharing** | The shared calendar. Its data lives in A's account. |
| 2 | A's primary (A's email) | A | **See all event details** | Don't mark events Private: the partner would see "busy" only. |
| 3 | B's primary (B's email) | B | **See all event details** | Same. |
| 4 | **Deadlines · A** (new calendar) | A | **Make changes to events** | Alert events for A. Either phone may write them. |
| 5 | **Deadlines · B** (new calendar) | B | **Make changes to events** | Alert events for B. |

Extra personal calendars (Work, Gym and so on): share each one with the partner as **See all event
details**, then tick it in Setup → "Match your calendars". Health then checks that each one is
really shared.

Both of you **accept the share emails**. A new share can take a few hours to show up through the
API.

**Notification defaults.** Each person sets these for themselves (calendar → Settings → "Event
notifications"), because notification settings are per person. A calendar someone has just
shared with you may start with notifications off.

| Calendar | Your notifications |
|---|---|
| Your own Deadlines | Notification **1 day** before, **1 hour** before, **0 minutes** (at the start), plus **Email 1 day** before |
| Ours | Your choice, but set at least one (suggested: notification 30 minutes before) |
| The partner's Deadlines | **None.** Also untick it in the calendar list so it stays hidden. |
| The partner's primary and extras | None |

The 0-minute notification matters. Google never fires a reminder whose time had already passed
when the event was created, so a to-do added 30 minutes before it's due still gets the 0-minute
pop-up. The editor warns you when the due time is less than an hour away.

Then, in the app on each phone: **Setup & Health → Connect Google Calendar → Match your calendars →
Send me a test pop-up**. Health checks your Deadlines defaults, that the partner's Deadlines
calendar is silent for you, and (on demand) a test write to the partner's Deadlines calendar.

## 11. A second owner on Google Cloud and GitHub

So the project doesn't depend on one person:

1. **Google Cloud console → IAM & Admin → IAM → Grant access**: add person B's Gmail with the role
   **Owner**. (Firebase console → Project settings → Users and permissions shows the same.)
2. **GitHub**: repository → Settings → Collaborators → add person B (or transfer the repository to
   an organisation where both of you are owners). B turns on 2FA or a passkey first.
3. Write down in your password manager where the project lives: the Firebase project id, the
   hosting domain and the GitHub repository.

## 12. Phase 0 go/no-go tests (T1–T8)

Run these with the two real accounts and both phones before you rely on the app. Record the date,
the result and, for a failure, which fallback you chose.

| Test | What to do | Pass when | If it fails |
|---|---|---|---|
| **T1** Cross-writer alerts | On B's phone, create a to-do assigned to A, due **at least 2 hours** from now | A gets the 1-hour and 0-minute pop-ups and the email; B gets nothing | Fallback: the assignee's own device writes reminder overrides on their own alert events (weaker; needs code) |
| **T2** Cold open | Use the installed app on both phones for 3 days; count taps from a cold open until Today's events show | At most one tap, the Google popup works inside the installed app, and neither of you finds it annoying | Build the Calendar-only token Worker contingency (design-final.json, Cloudflare free plan) |
| **T3** Sign-in in iOS standalone | Sign in from the installed app on iPhone (popup, then redirect), with `authDomain` = `<domain>` and CSP Report-Only | Sign-in completes both ways; **zero** CSP violations in the console | Fix `authDomain` and the redirect URI (steps 3 and 6), or the CSP |
| **T4** Flags and move | B's phone reads A's "Show it in Ours here" flag on an event; A uses "Move it to Ours" on a one-off event | B's Ours view shows the flagged event; the moved event appears on Ours in Google Calendar | Switch the flag to a shared extended property |
| **T5** Drive (`drive.file`) | Each person adds a document: the app creates "Documents · Name", shares it, uploads from mobile Safari and Chrome; the partner taps **Open in Drive** | Folder created, sharing works, the upload finishes, and the partner can open it | Add by link instead of uploading; check the Drive API is enabled |
| **T6** Private events | A marks one event Private; B looks at it | B sees "Private (details hidden)" and no details | Household rule: don't use Private |
| **T7** Deleted id re-use | Tick an alerted to-do done, untick it, then check Deadlines in Google Calendar | Exactly one alert event again (the app moves on to a new version id when Google refuses to re-use a deleted one) | Report it; the reconciler's version bump should cover it |
| **T8** Test pop-up | Setup → "Send me a test pop-up" on each phone | The pop-up and email arrive about 2 minutes after you tap (the event is 3 minutes ahead, with 1-minute reminders); "It arrived" deletes the event | Check the phone's notification settings for Google Calendar |

When every Health row is green on both phones, you're live. Do the monthly checks in
[`RUNBOOK.md`](RUNBOOK.md).
