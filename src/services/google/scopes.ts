/**
 * OAuth scopes per scope set (incremental authorisation). OWNER: alerts-builder.
 * Never request: calendar (full), calendar.acls, drive, drive.readonly, Gmail, Tasks.
 */
import type { GoogleScopeSet } from '../backend';

export const SCOPES: Record<GoogleScopeSet, readonly string[]> = {
  calendar: [
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  ],
  drive: ['https://www.googleapis.com/auth/drive.file'],
};

/** Scopes of `set` that are not in `granted`. */
export function missingScopes(set: GoogleScopeSet, granted: readonly string[]): string[] {
  return SCOPES[set].filter((s) => !granted.includes(s));
}

/** Human label for a scope, for Settings / Health rows. */
export function scopeLabel(scope: string): string {
  if (scope.endsWith('/calendar.events')) return 'Calendar events (read and write)';
  if (scope.endsWith('/calendar.calendarlist.readonly')) return 'Calendar list (read only)';
  if (scope.endsWith('/drive.file')) return 'Drive files created by this app';
  return scope;
}
