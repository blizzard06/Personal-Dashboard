/**
 * Google Calendar v3 REST client (fetch). OWNER: alerts-builder.
 * - Uses tokens.getToken('calendar', {interactive:false}); 401 → GoogleApiError kind 'auth'.
 * - listEvents: singleEvents=true, showDeleted=false, maxResults 2500, follows nextPageToken;
 *   results normalised with calendarMerge.normaliseGoogleEvent.
 * - getEvent returns cancelled events too (status 'cancelled'); 404/410 → null.
 * - insert/patch/delete/move always with sendUpdates=none. insert 409 → GoogleApiError(409).
 * - Exponential backoff on 429 / 403 rateLimit / 5xx (max 3 tries).
 * - whoAmI: https://www.googleapis.com/oauth2/v3/userinfo (email, sub).
 */
import type { CalendarClient, TokenBroker } from '../backend';

export interface GoogleClientOptions {
  tokens: TokenBroker;
  fetchImpl?: typeof fetch;
  /** Sleep used between retries (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
}

export function createCalendarClient(opts: GoogleClientOptions): CalendarClient {
  throw new Error('not implemented: createCalendarClient');
}
