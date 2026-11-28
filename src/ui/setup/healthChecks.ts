/**
 * Health rows for the Setup & Health page (pure: data in, rows out). OWNER: ui-docs-setup-builder.
 * Every row is green / amber / red with "How to fix", or 'unknown' when it can't be checked yet
 * (no Google token, partner not set up). Only red rows count towards the status slot.
 * Live reads (calendar list, partner-calendar probe, Drive permissions) are gathered by
 * useHealthChecks; the write test runs only on demand (critique: no churn on every open).
 */
import type { CalendarListEntry } from '../../services/backend';
import type { DriveHealthInput } from '../../services/driveHealth';
import type { Household, Role, UserProfile } from '../../domain/types';
import { missingScopes, scopeLabel } from '../../services/google/scopes';
import { formatRelative } from '../../domain/time';

export type HealthState = 'green' | 'amber' | 'red' | 'unknown';

export interface HealthFix {
  text: string;
  link?: { href: string; label: string };
}

export interface HealthRow {
  id: string;
  title: string;
  state: HealthState;
  detail: string;
  fix: HealthFix | null;
  /** Whose setup this row is about. */
  who: Role | 'both';
  /** An in-page action the row offers (handled by the page). */
  action?: 'connect-calendar' | 'connect-drive' | 'write-test' | 'test-popup' | 'export' | 'recheck';
}

export type ProbeState = { state: 'ok'; at: Date } | { state: 'failed'; at: Date; message: string } | { state: 'unknown' };

export interface CalendarHealthInput {
  /** 'no-token' until Google Calendar is connected on this device. */
  status: 'no-token' | 'loading' | 'ok' | 'error';
  list: CalendarListEntry[];
  error: string | null;
}

export type { DriveFinding, DriveHealthInput } from '../../services/driveHealth';
export { permissionProblems } from '../../services/driveHealth';

export interface HealthInput {
  myRole: Role;
  me: UserProfile | null;
  partner: UserProfile | null;
  myName: string;
  partnerName: string;
  household: Household;
  now: Date;
  calendarConnected: boolean;
  grantedScopes: string[];
  calendar: CalendarHealthInput;
  /** listEvents on the partner's primary (and extras) from this device. */
  partnerRead: Record<string, ProbeState>;
  writeTest: ProbeState;
  drive: DriveHealthInput;
}

export const EXPORT_AMBER_DAYS = 35;
export const TEST_POPUP_AMBER_DAYS = 35;

export const LINKS = {
  calendarSettings: 'https://calendar.google.com/calendar/r/settings',
  calendarCreate: 'https://calendar.google.com/calendar/r/settings/createcalendar',
  calendarNotifications: 'https://calendar.google.com/calendar/r/settings/general',
  passkeys: 'https://myaccount.google.com/signinoptions/passkeys',
  twoStep: 'https://myaccount.google.com/signinoptions/two-step-verification',
  inactive: 'https://myaccount.google.com/inactive',
  consent: 'https://console.cloud.google.com/auth/audience',
  permissions: 'https://myaccount.google.com/permissions',
  drive: 'https://drive.google.com/drive/my-drive',
} as const;

const daysSince = (iso: string, now: Date) => Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const entry = (list: CalendarListEntry[], id: string | null | undefined) => (id ? list.find((c) => c.id === id) ?? null : null);
/** "pop-up 1 day", "email 1 hour", "pop-up at the start". */
export function formatReminder(r: { method: string; minutes: number }): string {
  const m = r.minutes;
  const when = m === 0 ? 'at the start'
    : m % 10080 === 0 ? `${m / 10080} week${m === 10080 ? '' : 's'}`
    : m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? '' : 's'}`
    : m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}`
    : `${m} min`;
  return `${r.method === 'popup' ? 'pop-up' : r.method} ${when}`;
}
const reminderList = (c: CalendarListEntry) => [...c.defaultReminders].sort((a, b) => b.minutes - a.minutes).map(formatReminder).join(', ');
const readable = (c: CalendarListEntry) => ['owner', 'writer', 'reader'].includes(c.accessRole);

/** Problems with one file's/folder's permissions: anything beyond me (owner) and the partner as reader. */
function calendarUnknown(input: HealthInput): { state: HealthState; detail: string; action?: HealthRow['action'] } | null {
  const c = input.calendar;
  if (!input.calendarConnected || c.status === 'no-token') return { state: 'unknown', detail: 'Connect Google Calendar on this device to check.', action: 'connect-calendar' };
  if (c.status === 'loading') return { state: 'unknown', detail: 'Checking…' };
  if (c.status === 'error') return { state: 'unknown', detail: c.error ?? "Couldn't read your calendar list.", action: 'recheck' };
  return null;
}

export function buildHealthRows(input: HealthInput): HealthRow[] {
  const { me, partner, myName, partnerName, household, now } = input;
  const myRole = input.myRole;
  const partnerRole: Role = myRole === 'A' ? 'B' : 'A';
  const list = input.calendar.list;
  const unknown = calendarUnknown(input);
  const rows: HealthRow[] = [];

  // 1. Own Deadlines has a popup default.
  {
    const id = 'my-deadlines-popup';
    const title = `Your Deadlines calendar has pop-up reminders`;
    const fix: HealthFix = {
      text: 'In Google Calendar settings, open your Deadlines calendar → "Event notifications" and add: pop-up 1 day, pop-up 1 hour, pop-up 0 minutes, email 1 day.',
      link: { href: LINKS.calendarSettings, label: 'Open Google Calendar settings' },
    };
    if (!me?.deadlinesCalendarId) rows.push({ id, title, who: myRole, state: 'red', detail: "Your Deadlines calendar isn't chosen yet, so nobody can set alerts for you.", fix: { text: 'Finish the Setup steps above: create the calendar, connect, then match your calendars.' }, action: 'connect-calendar' });
    else if (unknown) rows.push({ id, title, who: myRole, fix, ...unknown });
    else {
      const e = entry(list, me.deadlinesCalendarId);
      const popup = e?.defaultReminders.some((r) => r.method === 'popup') ?? false;
      const email = e?.defaultReminders.some((r) => r.method === 'email') ?? false;
      if (!e) rows.push({ id, title, who: myRole, state: 'red', detail: "Your Deadlines calendar isn't in your Google calendar list any more.", fix: { text: 'Check it still exists in Google Calendar, then match your calendars again in Setup.', link: { href: LINKS.calendarSettings, label: 'Open Google Calendar settings' } } });
      else if (!popup) rows.push({ id, title, who: myRole, state: 'red', detail: `"${e.summary}" has no pop-up reminders, so deadlines won't alert you.`, fix });
      else if (!email) rows.push({ id, title, who: myRole, state: 'amber', detail: `"${e.summary}" has pop-ups but no email reminder.`, fix });
      else rows.push({ id, title, who: myRole, state: 'green', detail: `"${e.summary}": ${reminderList(e)}.`, fix: null });
    }
  }

  // 2. Ours has defaults.
  {
    const id = 'ours-defaults';
    const title = 'Ours calendar has reminders for you';
    const fix: HealthFix = { text: 'In Google Calendar settings, open Ours → "Event notifications" and add at least one (for example pop-up 30 minutes).', link: { href: LINKS.calendarSettings, label: 'Open Google Calendar settings' } };
    if (!household.oursCalendarId) rows.push({ id, title, who: 'both', state: 'red', detail: "The Ours calendar isn't chosen yet.", fix: { text: 'Create a calendar called "Ours", share it with each other ("Make changes to events"), then match your calendars in Setup.', link: { href: LINKS.calendarCreate, label: 'Create a calendar' } } });
    else if (unknown) rows.push({ id, title, who: myRole, fix, ...unknown });
    else {
      const e = entry(list, household.oursCalendarId);
      if (!e) rows.push({ id, title, who: myRole, state: 'red', detail: "Ours isn't in your Google calendar list. The share may not be accepted yet.", fix: { text: 'Open the share email for Ours and accept it, then check again.' } });
      else if (e.defaultReminders.length === 0) rows.push({ id, title, who: myRole, state: 'red', detail: `"${e.summary}" has no reminders for you.`, fix });
      else rows.push({ id, title, who: myRole, state: 'green', detail: `"${e.summary}": ${reminderList(e)}.`, fix: null });
    }
  }

  // 3. Partner's Deadlines is silent for me.
  {
    const id = 'partner-deadlines-silent';
    const title = `${partnerName}'s Deadlines calendar is silent for you`;
    if (!partner?.deadlinesCalendarId) rows.push({ id, title, who: partnerRole, state: 'unknown', detail: `Waiting for ${partnerName} to finish setup.`, fix: null });
    else if (unknown) rows.push({ id, title, who: myRole, fix: null, ...unknown });
    else {
      const e = entry(list, partner.deadlinesCalendarId);
      if (!e) rows.push({ id, title, who: myRole, state: 'red', detail: `${partnerName}'s Deadlines calendar isn't shared with you, so you can't set alerts for ${partnerName}.`, fix: { text: `Ask ${partnerName} to share "Deadlines" with you as "Make changes to events", then accept the share email.` } });
      else if (e.defaultReminders.length > 0) rows.push({ id, title, who: myRole, state: 'red', detail: `You'd also get ${partnerName}'s reminders (${e.defaultReminders.length} set).`, fix: { text: `In Google Calendar settings, open "${e.summary}" → "Event notifications", remove every notification, and hide it from your list.`, link: { href: LINKS.calendarSettings, label: 'Open Google Calendar settings' } } });
      else rows.push({ id, title, who: myRole, state: 'green', detail: `"${e.summary}" has no reminders for you.`, fix: null });
    }
  }

  // 4. Partner primary readable (+ partner's extra calendars).
  {
    const calendars: { id: string; label: string; primary: boolean }[] = [];
    if (partner?.primaryCalendarId) calendars.push({ id: partner.primaryCalendarId, label: `${partnerName}'s calendar`, primary: true });
    for (const x of partner?.extraCalendarIds ?? []) calendars.push({ id: x, label: entry(list, x)?.summary ?? `${partnerName}'s other calendar`, primary: false });
    if (calendars.length === 0) {
      rows.push({ id: 'partner-primary-readable', title: `You can read ${partnerName}'s calendar`, who: partnerRole, state: 'unknown', detail: `Waiting for ${partnerName} to connect Google Calendar.`, fix: null });
    }
    for (const cal of calendars) {
      const id = cal.primary ? 'partner-primary-readable' : `partner-extra-${cal.id}`;
      const title = cal.primary ? `You can read ${partnerName}'s calendar` : `"${cal.label}" is shared with you at "See all event details"`;
      const fix: HealthFix = { text: `Ask ${partnerName} to share it with you as "See all event details" in Google Calendar settings, then accept the share email.`, link: { href: LINKS.calendarSettings, label: 'Open Google Calendar settings' } };
      if (unknown) { rows.push({ id, title, who: partnerRole, fix, ...unknown }); continue; }
      const e = entry(list, cal.id);
      const probe = input.partnerRead[cal.id] ?? { state: 'unknown' as const };
      if (!e || !readable(e)) rows.push({ id, title, who: partnerRole, state: 'red', detail: `${cal.label} isn't shared with you${e ? ` (access: ${e.accessRole})` : ''}.`, fix });
      else if (probe.state === 'failed') rows.push({ id, title, who: partnerRole, state: 'red', detail: probe.message, fix });
      else if (probe.state === 'unknown') rows.push({ id, title, who: partnerRole, state: 'unknown', detail: 'Checking…', fix: null });
      else rows.push({ id, title, who: partnerRole, state: 'green', detail: `Readable (${e.accessRole}).`, fix: null });
    }
  }

  // 5. Write + delete test on the partner's Deadlines.
  {
    const id = 'partner-write-test';
    const title = `You can set alerts on ${partnerName}'s Deadlines calendar`;
    const wt = input.writeTest;
    if (!partner?.deadlinesCalendarId) rows.push({ id, title, who: partnerRole, state: 'unknown', detail: `Waiting for ${partnerName} to finish setup.`, fix: null });
    else if (wt.state === 'ok') rows.push({ id, title, who: myRole, state: 'green', detail: `Write and delete worked at ${hhmm(wt.at)}.`, fix: null, action: 'write-test' });
    else if (wt.state === 'failed') rows.push({ id, title, who: myRole, state: 'red', detail: wt.message, fix: { text: `Ask ${partnerName} to share "Deadlines" with you as "Make changes to events", accept the share email, then run the test again.` }, action: 'write-test' });
    else rows.push({ id, title, who: myRole, state: 'unknown', detail: 'Not tested on this device yet. The test writes an event dated yesterday and deletes it at once.', fix: null, action: input.calendarConnected ? 'write-test' : 'connect-calendar' });
  }

  // 6. Scopes granted.
  {
    const id = 'scopes';
    const title = 'Google permissions granted';
    if (!input.calendarConnected) rows.push({ id, title, who: myRole, state: 'unknown', detail: 'Google Calendar is not connected on this device yet.', fix: null, action: 'connect-calendar' });
    else {
      const missing = missingScopes('calendar', input.grantedScopes);
      if (missing.length > 0) rows.push({ id, title, who: myRole, state: 'red', detail: `Missing: ${missing.map(scopeLabel).join(', ')}.`, fix: { text: 'Tap Connect Google Calendar and tick every box on the Google screen.' }, action: 'connect-calendar' });
      else rows.push({ id, title, who: myRole, state: 'green', detail: input.grantedScopes.filter((s) => s.startsWith('https://')).map(scopeLabel).join(', ') + '.', fix: null });
    }
  }

  // 7. Test pop-up (mine and partner's — visible to both).
  for (const [who, p, name] of [[myRole, me, myName], [partnerRole, partner, partnerName]] as const) {
    const mine = who === myRole;
    const id = mine ? 'test-popup-me' : 'test-popup-partner';
    const title = mine ? 'Your phone shows deadline pop-ups' : `${partnerName}'s phone shows deadline pop-ups`;
    const at = p?.lastTestPopupConfirmedAt ?? null;
    const fix: HealthFix = mine
      ? { text: 'Send yourself a test pop-up (step 5). Check that the Google Calendar app is installed, notifications are allowed and your Deadlines calendar is visible and synced on the phone.' }
      : { text: `${partnerName} sends a test pop-up from their own Setup & Health page.` };
    if (!p) rows.push({ id, title, who, state: 'unknown', detail: `${name} hasn't signed in yet.`, fix: null });
    else if (!at) rows.push({ id, title, who, state: mine ? 'red' : 'amber', detail: 'Never confirmed.', fix, ...(mine ? { action: 'test-popup' as const } : {}) });
    else if (daysSince(at, now) > TEST_POPUP_AMBER_DAYS) rows.push({ id, title, who, state: 'amber', detail: `Last confirmed ${formatRelative(at, now)}.`, fix, ...(mine ? { action: 'test-popup' as const } : {}) });
    else rows.push({ id, title, who, state: 'green', detail: `Last confirmed ${formatRelative(at, now)}.`, fix: null });
  }

  // 8. Last export.
  {
    const id = 'last-export';
    const title = 'Backup exported this month';
    const at = household.lastExportAt;
    const fix: HealthFix = { text: 'Settings → Export backup. Keep the file somewhere safe, away from this phone.' };
    if (!at) rows.push({ id, title, who: 'both', state: 'amber', detail: 'No backup exported yet.', fix, action: 'export' });
    else if (daysSince(at, now) > EXPORT_AMBER_DAYS) rows.push({ id, title, who: 'both', state: 'amber', detail: `Last export ${formatRelative(at, now)}.`, fix, action: 'export' });
    else rows.push({ id, title, who: 'both', state: 'green', detail: `Last export ${formatRelative(at, now)}.`, fix: null });
  }

  // 9. Drive folder + file permissions.
  {
    const id = 'drive-permissions';
    const title = 'Your Drive documents are shared only with ' + partnerName;
    const d = input.drive;
    if (d.status === 'not-used' && (d.linkOnly?.length ?? 0) === 0) rows.push({ id, title, who: myRole, state: 'unknown', detail: "You haven't stored any documents in Drive yet.", fix: null });
    else if (d.status === 'no-token') rows.push({ id, title, who: myRole, state: 'unknown', detail: 'Connect Google Drive on this device to check who can open your files.', fix: null, action: 'connect-drive' });
    else if (d.status === 'loading') rows.push({ id, title, who: myRole, state: 'unknown', detail: 'Checking…', fix: null });
    else if (d.status === 'error') rows.push({ id, title, who: myRole, state: 'unknown', detail: d.error ?? "Couldn't read the Drive permissions.", fix: null, action: 'recheck' });
    else if (d.findings.length > 0) {
      const lines = d.findings.map((f) => `${f.label}: ${f.problems.join('; ')}`).join('. ');
      rows.push({ id, title, who: myRole, state: 'red', detail: lines, fix: { text: `In Google Drive, open each item → Share. Set "General access" to "Restricted" and remove everyone except ${partnerName} (Viewer).`, link: { href: LINKS.drive, label: 'Open Google Drive' } }, action: 'recheck' });
    } else if ((d.notShared?.length ?? 0) > 0) {
      const ns = d.notShared ?? [];
      rows.push({
        id, title, who: myRole, state: 'amber',
        detail: `${ns.join(' and ')} ${ns.length === 1 ? "isn't" : "aren't"} shared with ${partnerName} yet, so ${partnerName} can't open what's in ${ns.length === 1 ? 'it' : 'them'}.`,
        fix: { text: `Tap Check again to share ${ns.length === 1 ? 'it' : 'them'} with ${partnerName} (Viewer). Or in Google Drive, open it → Share → add ${partnerName} as Viewer.`, link: { href: LINKS.drive, label: 'Open Google Drive' } },
        action: 'recheck',
      });
    } else if ((d.unchecked?.length ?? 0) > 0 || (d.linkOnly?.length ?? 0) > 0) {
      // Never green for what couldn't be checked.
      const parts: string[] = [];
      const lo = d.linkOnly ?? [];
      const un = d.unchecked ?? [];
      if (lo.length) parts.push(`${lo.length} ID file${lo.length === 1 ? ' was' : 's were'} added by link, so the dashboard can't check ${lo.length === 1 ? 'its' : 'their'} sharing: ${lo.join(', ')}.`);
      if (un.length) parts.push(`Couldn't check ${un.join(', ')}.`);
      if (d.checkedCount > 0) parts.push(`The other ${d.checkedCount} item${d.checkedCount === 1 ? ' is' : 's are'} shared only with ${partnerName}.`);
      rows.push({
        id, title, who: myRole, state: 'amber', detail: parts.join(' '),
        fix: { text: `Open each one in Google Drive → Share and check "General access" is "Restricted" and only ${partnerName} is listed (Viewer). Or upload the scan through the dashboard so it goes into your IDs folder and is checked automatically.`, link: { href: LINKS.drive, label: 'Open Google Drive' } },
        action: 'recheck',
      });
    } else rows.push({ id, title, who: myRole, state: 'green', detail: `Checked your folder and ${d.checkedCount} item${d.checkedCount === 1 ? '' : 's'}: only you and ${partnerName}.`, fix: null });
  }

  // 10. Passkeys on both accounts (self-attested, red until BOTH ticked).
  {
    const missing = ([[myRole, me, myName], [partnerRole, partner, partnerName]] as const).filter(([, p]) => !p?.setupChecks.passkey).map(([, , n]) => n);
    rows.push(missing.length === 0
      ? { id: 'passkeys', title: 'Passkeys on both Google accounts', who: 'both', state: 'green', detail: `${myName} and ${partnerName} both have a passkey.`, fix: null }
      : { id: 'passkeys', title: 'Passkeys on both Google accounts', who: 'both', state: 'red', detail: `Not ticked yet: ${missing.join(' and ')}. ID documents are in Drive, so both accounts need a passkey.`, fix: { text: 'Add a passkey and 2-Step Verification in your Google Account, then tick it in step 1.', link: { href: LINKS.passkeys, label: 'Open Google passkeys' } } });
  }

  // 11. Self-attested hardening (mine).
  const checks = me?.setupChecks;
  rows.push(checks?.consentInProduction
    ? { id: 'consent', title: 'Google sign-in screen is "In production"', who: 'both', state: 'green', detail: 'Ticked in Setup.', fix: null }
    : { id: 'consent', title: 'Google sign-in screen is "In production"', who: 'both', state: 'red', detail: 'In "Testing", Google ends the connection every 7 days.', fix: { text: 'In Google Cloud console → Audience, set the publishing status to "In production" (whoever set up the project does this), then tick it in step 1.', link: { href: LINKS.consent, label: 'Open Google Cloud console' } } });
  rows.push(checks?.inactiveAccountManager
    ? { id: 'inactive', title: 'Inactive Account Manager names your partner', who: myRole, state: 'green', detail: 'Ticked in Setup.', fix: null }
    : { id: 'inactive', title: 'Inactive Account Manager names your partner', who: myRole, state: 'amber', detail: 'Not ticked yet.', fix: { text: `Set up Inactive Account Manager in your Google Account and add ${partnerName}.`, link: { href: LINKS.inactive, label: 'Open Inactive Account Manager' } } });
  rows.push(checks?.sharesAccepted
    ? { id: 'shares', title: 'Calendar shares accepted', who: myRole, state: 'green', detail: 'Ticked in Setup.', fix: null }
    : { id: 'shares', title: 'Calendar shares accepted', who: myRole, state: 'amber', detail: 'Not ticked yet.', fix: { text: 'Open each "has shared a calendar with you" email from Google and tap the link, then tick it in step 2.' } });

  // 12. Partner setup status (visible to both).
  {
    const id = 'partner-setup';
    const title = `${partnerName}'s setup`;
    if (!partner) rows.push({ id, title, who: partnerRole, state: 'amber', detail: `${partnerName} hasn't signed in yet.`, fix: { text: `Ask ${partnerName} to open the dashboard and sign in.` } });
    else {
      const missing: string[] = [];
      if (!partner.deadlinesCalendarId) missing.push('calendars not matched');
      if (!partner.lastTestPopupConfirmedAt) missing.push('test pop-up not confirmed');
      if (!partner.setupChecks.passkey) missing.push('passkey not ticked');
      if (!partner.setupChecks.consentInProduction) missing.push('"In production" not ticked');
      rows.push(missing.length === 0
        ? { id, title, who: partnerRole, state: 'green', detail: `${partnerName} has finished setup.`, fix: null }
        : { id, title, who: partnerRole, state: 'amber', detail: `Still to do: ${missing.join(', ')}.`, fix: { text: `${partnerName} opens Setup & Health on their phone and finishes the steps.` } });
    }
  }

  return rows;
}

/** A row's problem as a short phrase for the summary line ("no backup this month"), never its pass-title. */
export function problemOf(row: HealthRow, partnerName: string): string {
  switch (row.id) {
    case 'last-export': return 'no backup this month';
    case 'test-popup-me': return "your phone's pop-ups haven't been confirmed recently";
    case 'test-popup-partner': return `${partnerName}'s phone pop-ups haven't been confirmed recently`;
    case 'inactive': return "Inactive Account Manager isn't set up yet";
    case 'shares': return "the calendar shares aren't accepted yet";
    case 'partner-setup': return `${partnerName}'s setup isn't finished`;
    case 'drive-permissions': return "some Drive sharing needs a look";
    default: return `check “${row.title}”`;
  }
}

export function countRed(rows: HealthRow[]): number {
  return rows.filter((r) => r.state === 'red').length;
}
