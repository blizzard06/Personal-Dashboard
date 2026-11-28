# Runbook

What to do when something goes wrong, and the small amount of regular care the dashboard needs.
Keep a printed copy with your important papers, away from the paper IDs. Aim to spend less than
one hour a month on maintenance.

## Where everything lives

| What | Where | Owned by |
|---|---|---|
| To-dos, categories, document index, settings | Firestore in the Firebase project | Project owner (A, with B as second Owner) |
| Ours calendar | Google Calendar, A's account | A |
| Each person's own calendars and Deadlines calendar | Google Calendar, that person's account | Each person |
| Documents and ID scans | Google Drive, "Documents · Name" (IDs in its "IDs" subfolder) | The person who uploaded them |
| Alert events | Each person's Deadlines calendar | Rebuilt by the app from the to-dos, safe to lose |
| Google Calendar / Drive access tokens | Phone memory only, never stored | — |
| Firebase sign-in (refresh token) | The browser's IndexedDB on each signed-in device, until Sign out | Each person |
| Offline copy of to-dos, categories, document index, profiles | The browser's IndexedDB (Firestore cache) on each signed-in device; wiped when the session ends (Sign out in any tab, or "Sign out other devices" once that device next reaches Firestore) | Each person |
| Code | GitHub repository | A (B as collaborator) |

The app keeps no ID numbers, no file contents and no calendar events in Firestore. Exports
contain no tokens.

## Lost or stolen phone

A lost phone that is still signed in holds the Firestore offline copy (to-do and document
titles, notes, "If it's lost or stolen" notes, links, both profiles) and the Firebase sign-in, so
someone who unlocks it can read them. Signing out on the phone would wipe that copy, but you can't
reach it, so steps 1–3 are what protect you:

Do this from another device as soon as you can:

1. **myaccount.google.com → Security → Your devices**: find the phone and **Sign out**.
2. **myaccount.google.com/permissions**: find "Duo Dashboard" and **Remove access**. Any Google
   token the lost phone held stops working.
3. Open the dashboard on another device → **Settings → Sign out other devices**. Firestore then
   refuses every sign-in older than this one.
4. If the phone was unlocked and had Drive files downloaded or "available offline", treat those
   files as exposed. Consider replacing the affected ID documents.
5. Change your Google password if the phone's passcode might be known, then check
   **Security → Recent security activity**.
6. On the new phone: sign in, connect Google Calendar again, and run **Setup & Health → Send me a
   test pop-up**.

## Suspected compromise

Signs: an unknown device in Google's device list, alert events or documents you didn't make, a
"Wrong Google account" message you can't explain, or Health showing a file shared with someone
else.

1. **Both** people: change the Google password, check that 2-Step Verification and passkeys are
   still yours, then sign out unknown devices (myaccount.google.com → Security).
2. **Both** people: myaccount.google.com/permissions → remove "Duo Dashboard" (and anything else
   you don't recognise).
3. In the dashboard: **Settings → Sign out other devices**, on each person's account.
4. **Setup & Health → Check again**. For any red Drive row, open the file in Drive → Share. Set
   General access to **Restricted** and remove everyone except the partner.
5. Owner: in the **Firebase console → Authentication → Users**, delete any user who isn't one of
   you. In **Google Cloud → IAM**, remove any principal you don't recognise. Check the GitHub
   repository's recent commits and Settings → Collaborators, deploy keys and tokens.
6. If the code itself may have been changed: check out a known-good commit, `npm ci`, build and
   `firebase deploy --only hosting` from your own machine. Then check **Hosting → Release history**.
7. Export a backup once things are clean.

## Separation

Full access to each other's calendars and documents is the design, so separating takes a few
deliberate steps. Do them in this order:

1. **Export a backup first** (Settings → Export backup) and give the other person a copy of the
   JSON or the Google Sheet.
2. **Documents**: each person keeps the Drive files they uploaded. Each person opens their
   "Documents · Name" folder → Share → removes the other person. To find files that lost their
   folder, search Drive for `is:unorganized owner:me`.
3. **Calendars**: each person unshares their primary, any extra calendars and their Deadlines
   calendar from the other person.
4. **Ours** lives in A's account. A exports it (calendar.google.com → Settings → Import & export →
   Export) and sends the `.ics` file to B, then removes B from Ours.
5. Each person removes "Duo Dashboard" at myaccount.google.com/permissions.
6. **Owner**: remove the leaving person's UID and email from `.env` (`ALLOWED_UIDS`,
   `ALLOWED_EMAILS`, `VITE_ALLOWED_EMAILS`), run `npm run rules:render`, then
   `firebase deploy --only firestore:rules,hosting`. Remove them as Owner in Google Cloud IAM and as
   a GitHub collaborator, and update Inactive Account Manager.

## Death or serious illness

1. **Inactive Account Manager** (set up in Setup step 1) hands the chosen data to the partner after
   the waiting period. Google's "Submit a request regarding a deceased user's account" form is the
   other route.
2. The partner can already see everything shared: both primaries, Ours, the documents folder (read
   only) and every to-do. Nothing the dashboard depends on lives only on the other person's phone.
3. The **encrypted USB copy** of the ID scans and the printed runbook are kept with the important
   papers. The partner should know where, and the USB password should be in their password
   manager or emergency kit.
4. If B is left alone and A's account will close, Ours and the Firebase project live with A:
   - B exports Ours (if they can still see it) and imports it into a calendar of their own;
   - B (as second Owner on Google Cloud, Setup step 11) keeps the Firebase project running, or
     exports a backup and retires the dashboard.

## Monthly backup and test day

Pick a fixed day (for example the first Saturday) and allow 20 minutes:

1. **Settings → Export backup**: download the JSON and tap **Save as a Google Sheet**. Health shows
   "Backup exported this month" in green afterwards.
2. **Setup & Health → Send me a test pop-up** on each phone, and tap "It arrived" when it does.
3. **Setup & Health → Check again**: every row should be green on both phones. Fix any red row
   first, using its "How to fix".
4. Refresh the **encrypted USB copy** if any ID scan changed. Also take a **Google Takeout** of
   Calendar and Drive every few months (takeout.google.com).
5. Skim **Settings → Recently deleted**. To-dos deleted more than 30 days ago are gone for good.
6. Owner, once a year: update dependencies on a branch (`npm outdated`, pin exact versions at
   least two weeks old), run `npm run typecheck && npm test && npm run test:rules`, deploy, and
   reread this runbook.

## Never do

- **Never** submit the OAuth app for Google verification, add a logo to the consent screen, or
  switch the publishing status back to **Testing**. Unverified is intentional. In Testing every
  consent expires after 7 days.
- **Never** link a billing account or upgrade the Firebase project from Spark.
- **Never** turn on "Make available offline" for ID files, and never keep ID scans in Downloads,
  email, or chat apps.
- **Never** type a document number into the dashboard. Names like "Asha's passport" only.
- **Never** share a documents folder or ID file with "Anyone with the link" or with anyone but the
  partner.
- **Never** mark everyday events Private. The partner then sees only "busy".
- **Never** turn on notifications for the partner's Deadlines calendar. You would get their alerts.
- **Never** commit `.env` or the rendered `firestore.rules` (they hold your real emails and UIDs),
  and never deploy from CI with a stored deploy token. Deploy from your own machine.
- **Never** sign in to the project with throwaway test accounts. The unverified-app cap of 100
  users counts every account that has ever used it.
- **Never** delete Deadlines events by hand to "clean up". Tick the to-do done instead, and the app
  removes the alert. If an alert looks wrong, use **Fix alerts**.
