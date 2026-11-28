/**
 * Shared constants and defaults (shared file; implemented by the scaffold).
 */
import type { DocType, Household, ISODate, Role, TaskAlert, UserProfile } from './types';

export const ROLES: readonly Role[] = ['A', 'B'];

/** The other person. */
export function otherRole(role: Role): Role {
  return role === 'A' ? 'B' : 'A';
}

/** Demo-mode display names (never shown as "A"/"B" in UI text). */
export const DEMO_NAMES: Record<Role, string> = { A: 'Asha', B: 'Ben' };

export const DEFAULT_RENEWAL_LEAD_DAYS: Record<DocType, number> = {
  passport: 270, nationalId: 180, drivingLicence: 60,
  insurance: 30, lease: 30, warranty: 30, medical: 30, vehicle: 30, tax: 30, other: 30,
};

export const DEFAULT_POLL_SECONDS = 180;
export const DEFAULT_ALERT_TIME = '09:00';
/** Calendar fetch window relative to now. */
export const CALENDAR_WINDOW = { backDays: 30, aheadDays: 120 } as const;
/** How long Undo toasts stay up. */
export const UNDO_MS = 6000;
/** Debounce before the reconciler runs after task changes. */
export const RECONCILE_DEBOUNCE_MS = 2000;
/** Max alert-event deletions per reconciler run before pausing. */
export const MAX_DELETIONS_PER_RUN = 10;
/** Name of the Admin › Documents category that renewal tasks go into. */
export const DOCUMENTS_CATEGORY = { parent: 'Admin', child: 'Documents' } as const;

export const DEFAULT_HOUSEHOLD: Household = {
  oursCalendarId: null,
  oursCalendarOwner: 'A',
  idStorageMode: 'drive', // ADDENDUM 2: no vault by default; ID scans live in Drive
  vaultName: null,
  vaultUrl: null,
  renewalLeadDays: { ...DEFAULT_RENEWAL_LEAD_DAYS },
  lastExportAt: null,
  pollSeconds: DEFAULT_POLL_SECONDS,
  schemaVersion: 1,
};

export const DEFAULT_SETUP_CHECKS: UserProfile['setupChecks'] = {
  consentInProduction: false, sharesAccepted: false, phoneNotifications: false, passkey: false, inactiveAccountManager: false,
};

/** Initials from a display name: "Asha Patel" → "AP", "Ben" → "B". */
export function initialsFor(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : '';
  return (first + last).toUpperCase();
}

/** A fresh profile for a newly signed-in allowlisted user. */
export function defaultProfile(input: { uid: string; role: Role; email: string; displayName: string; timeZone: string; now: string }): UserProfile {
  return {
    uid: input.uid, role: input.role, email: input.email, displayName: input.displayName,
    initials: initialsFor(input.displayName), timeZone: input.timeZone, defaultAlertTime: DEFAULT_ALERT_TIME,
    googleSub: null, primaryCalendarId: null, extraCalendarIds: [], deadlinesCalendarId: null, docsFolderId: null,
    sessionsValidAfter: 0, lastTestPopupConfirmedAt: null, phoneCalendarApp: null,
    setupChecks: { ...DEFAULT_SETUP_CHECKS }, updatedAt: input.now,
  };
}

/** A fresh 'pending' alert state (version 1 unless given). */
export function pendingAlert(version = 1): TaskAlert {
  return { calendarId: null, eventId: null, version, state: 'pending', lastError: null, syncedAt: null };
}

/**
 * Initial Task.alerts for a new task: one pending alert per assignee when it has a due date, else {}.
 * DataStore.createTask implementations (live + demo) MUST use this.
 */
export function initialAlerts(assignees: Role[], dueDate: ISODate | null): Partial<Record<Role, TaskAlert>> {
  if (!dueDate) return {};
  const out: Partial<Record<Role, TaskAlert>> = {};
  for (const r of assignees) out[r] = pendingAlert();
  return out;
}
