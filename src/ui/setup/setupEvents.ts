/**
 * Google event bodies the Setup page writes (pure). OWNER: ui-docs-setup-builder.
 * - Test pop-up: 3 minutes ahead on MY Deadlines calendar with explicit overrides popup 1 min +
 *   email 1 min (so it never falls into the past-offset trap of the defaults). Deleted once the
 *   person confirms it arrived (or gives up).
 * - Write test on the partner's Deadlines calendar: an event in the PAST (yesterday), with no
 *   reminders, deleted straight away, so it can never notify the partner.
 * - Monthly reminder: one recurring Google event on MY Deadlines calendar ("back up and test").
 * None of these is hdKind 'deadline', so the alert reconciler never touches them.
 */
import type { GoogleEventBody } from '../../services/backend';
import type { HHmm, ISODate } from '../../domain/types';
import { addDays, addMinutesLocal, dayjs, localDateTime, safeTimeZone } from '../../domain/time';

export const SETUP_KIND_KEY = 'hdKind';
export const TEST_POPUP_KIND = 'testPopup';
export const WRITE_TEST_KIND = 'writeTest';
export const MONTHLY_REMINDER_KIND = 'monthlyCheck';

export const TEST_POPUP_LEAD_MINUTES = 3;

export function testPopupBody(now: Date, zone: string): { body: GoogleEventBody; startsAt: Date } {
  const tz = safeTimeZone(zone);
  const startsAt = new Date(now.getTime() + TEST_POPUP_LEAD_MINUTES * 60_000);
  const endsAt = new Date(startsAt.getTime() + 15 * 60_000);
  return {
    startsAt,
    body: {
      summary: 'Duo Dashboard test pop-up',
      description: 'A test from Setup & Health. If you can read this on your phone, alerts work. You can delete it.',
      start: { dateTime: startsAt.toISOString(), timeZone: tz },
      end: { dateTime: endsAt.toISOString(), timeZone: tz },
      transparency: 'transparent',
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 1 }, { method: 'email', minutes: 1 }] },
      extendedProperties: { private: { [SETUP_KIND_KEY]: TEST_POPUP_KIND } },
    },
  };
}

export function writeTestBody(today: ISODate, zone: string): GoogleEventBody {
  const tz = safeTimeZone(zone);
  const day = addDays(today, -1);
  return {
    summary: 'Duo Dashboard write test (deleted straight away)',
    start: { dateTime: localDateTime(day, '03:00'), timeZone: tz },
    end: { dateTime: localDateTime(day, '03:15'), timeZone: tz },
    transparency: 'transparent',
    reminders: { useDefault: false, overrides: [] },
    extendedProperties: { private: { [SETUP_KIND_KEY]: WRITE_TEST_KIND } },
  };
}

/** First day of next month, as a wall-clock date. */
export function nextMonthStart(today: ISODate): ISODate {
  return dayjs.utc(today).add(1, 'month').startOf('month').format('YYYY-MM-DD');
}

export function monthlyReminderBody(today: ISODate, time: HHmm, zone: string, appUrl: string): GoogleEventBody {
  const tz = safeTimeZone(zone);
  const day = nextMonthStart(today);
  const end = addMinutesLocal(day, time, 15);
  return {
    summary: 'Duo Dashboard: export a backup and send a test pop-up',
    description: `Monthly check: open ${appUrl}/settings and tap Export backup, then open ${appUrl}/setup and send yourself a test pop-up.`,
    start: { dateTime: localDateTime(day, time), timeZone: tz },
    end: { dateTime: localDateTime(end.date, end.time), timeZone: tz },
    recurrence: ['RRULE:FREQ=MONTHLY'],
    transparency: 'transparent',
    reminders: { useDefault: true },
    extendedProperties: { private: { [SETUP_KIND_KEY]: MONTHLY_REMINDER_KIND } },
  };
}
