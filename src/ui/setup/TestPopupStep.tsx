/**
 * Test pop-up (3 minutes ahead on MY Deadlines calendar, explicit overrides popup 1 + email 1,
 * "It arrived" deletes it and records the time) and the monthly backup + test reminder.
 * OWNER: ui-docs-setup-builder.
 */
import { Alert, Anchor, Button, Group, List, Stack, Text } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import type { CalendarSource } from '../../domain/types';
import { safeTimeZone, todayISO } from '../../domain/time';
import { useBackend } from '../../state/useBackend';
import { useProfiles } from '../../state/useProfiles';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useToast } from '../../state/useToast';
import { googleSignals } from '../../state/signals';
import { userMessageFor } from '../../services/google/errors';
import { config } from '../../config';
import { DEFAULT_SETUP_CHECKS } from '../../domain/defaults';
import { MONTHLY_REMINDER_KIND, SETUP_KIND_KEY, TEST_POPUP_KIND, monthlyReminderBody, nextMonthStart, testPopupBody } from './setupEvents';

type PopupState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'waiting'; eventId: string; calendarId: string; startsAt: Date }
  | { kind: 'confirming' }
  | { kind: 'done' }
  | { kind: 'missed'; eventId: string | null; calendarId: string }
  | { kind: 'error'; message: string };

function useSecondsUntil(target: Date | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!target) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [target]);
  return target ? Math.max(0, Math.round((target.getTime() - now) / 1000)) : null;
}

export function TestPopupStep() {
  const backend = useBackend();
  const { me, myRole, updateMine } = useProfiles();
  const google = useGoogleConnect();
  const toast = useToast();
  const [state, setState] = useState<PopupState>({ kind: 'idle' });
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const set = (s: PopupState) => { if (alive.current) setState(s); };
  const calendarId = me?.deadlinesCalendarId ?? null;
  const source: CalendarSource = myRole === 'B' ? 'deadlinesB' : 'deadlinesA';
  const zone = safeTimeZone(me?.timeZone);
  const seconds = useSecondsUntil(state.kind === 'waiting' ? state.startsAt : null);

  function send() {
    if (!calendarId) return;
    // Token request first, inside the tap.
    const grant = backend.tokens.hasToken('calendar') ? null : google.connect('calendar');
    set({ kind: 'sending' });
    void (async () => {
      try {
        if (grant) {
          const r = await grant;
          if (!r.ok) { set({ kind: 'error', message: r.error.message }); return; }
        }
        // Clean up earlier test pop-ups that were never confirmed.
        try {
          const old = await backend.calendar.listByPrivateProperty(calendarId, source, SETUP_KIND_KEY, TEST_POPUP_KIND);
          for (const e of old) await backend.calendar.deleteEvent(calendarId, e.id);
        } catch { /* best effort */ }
        const { body, startsAt } = testPopupBody(new Date(), zone);
        const { id } = await backend.calendar.insertEvent(calendarId, body);
        set({ kind: 'waiting', eventId: id, calendarId, startsAt });
      } catch (e) {
        googleSignals.report(e, 'calendar');
        set({ kind: 'error', message: userMessageFor(e) });
      }
    })();
  }

  async function arrived(eventId: string, calId: string) {
    set({ kind: 'confirming' });
    try {
      await backend.calendar.deleteEvent(calId, eventId);
    } catch { /* the event is harmless if it stays; it was a test */ }
    try {
      await updateMine({ lastTestPopupConfirmedAt: new Date().toISOString(), setupChecks: { ...DEFAULT_SETUP_CHECKS, ...(me?.setupChecks ?? {}), phoneNotifications: true } });
      toast.show({ message: 'Great: pop-ups reach your phone.', tone: 'success' });
      set({ kind: 'done' });
    } catch (e) {
      set({ kind: 'error', message: `Couldn't save: ${e instanceof Error ? e.message : ''}` });
    }
  }

  async function notArrived(eventId: string, calId: string) {
    set({ kind: 'missed', eventId: null, calendarId: calId });
    try { await backend.calendar.deleteEvent(calId, eventId); } catch { /* ignore */ }
  }

  if (!calendarId) {
    return <Text size="sm">Choose your Deadlines calendar first (step 4).</Text>;
  }

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        The dashboard puts a test event on your Deadlines calendar 3 minutes from now, with a pop-up and an email 1 minute before. Keep your phone nearby.
      </Text>
      {me?.lastTestPopupConfirmedAt ? (
        <Text size="sm">{`Last confirmed ${new Date(me.lastTestPopupConfirmedAt).toLocaleDateString()}.`}</Text>
      ) : null}
      {state.kind === 'waiting' ? (
        <Alert color="blue" variant="light" title={seconds && seconds > 60 ? `The pop-up is due in about ${Math.ceil((seconds - 60) / 60)} min` : 'The pop-up should arrive any moment'}>
          <Stack gap="xs">
            <Text size="sm">Did a "Duo Dashboard test pop-up" notification appear on your phone?</Text>
            <Group gap="xs">
              <Button mih={44} onClick={() => void arrived(state.eventId, state.calendarId)}>It arrived</Button>
              <Button mih={44} variant="default" onClick={() => void notArrived(state.eventId, state.calendarId)}>It didn't arrive</Button>
            </Group>
          </Stack>
        </Alert>
      ) : null}
      {state.kind === 'missed' ? (
        <Alert color="yellow" variant="light" title="No pop-up? Check these">
          <List size="sm" spacing={4}>
            <List.Item>The Google Calendar app is installed and signed in to your account.</List.Item>
            <List.Item>Notifications for Google Calendar are allowed in your phone's settings.</List.Item>
            <List.Item>Your Deadlines calendar is ticked (visible) and synced in the app.</List.Item>
            <List.Item>Alerts come from the Google Calendar app, not Apple Calendar.</List.Item>
          </List>
          <Text size="sm" mt="xs">The test event was deleted. Fix what you can, then send another.</Text>
        </Alert>
      ) : null}
      {state.kind === 'error' ? <Alert color="red" variant="light" title="Couldn't send the test" role="alert">{state.message}</Alert> : null}
      {state.kind === 'done' ? <Alert color="green" variant="light" title="Pop-ups work">The test event was deleted.</Alert> : null}
      {state.kind !== 'waiting' ? (
        <Group>
          <Button mih={44} onClick={send} loading={state.kind === 'sending' || state.kind === 'confirming'}>
            {state.kind === 'idle' && !me?.lastTestPopupConfirmedAt ? 'Send me a test pop-up' : 'Send another test pop-up'}
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}

export function MonthlyReminderStep({ onState }: { onState?: (exists: boolean) => void }) {
  const backend = useBackend();
  const { me, myRole } = useProfiles();
  const google = useGoogleConnect();
  const toast = useToast();
  const [exists, setExists] = useState<boolean | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const calendarId = me?.deadlinesCalendarId ?? null;
  const source: CalendarSource = myRole === 'B' ? 'deadlinesB' : 'deadlinesA';
  const connected = google.connected.calendar;
  const zone = safeTimeZone(me?.timeZone);
  const time = me?.defaultAlertTime ?? '09:00';

  useEffect(() => {
    if (!calendarId || !connected) return;
    let cancelled = false;
    void backend.calendar.listByPrivateProperty(calendarId, source, SETUP_KIND_KEY, MONTHLY_REMINDER_KIND)
      .then((events) => {
        if (cancelled) return;
        setExists(events.length > 0);
        setLink(events[0]?.htmlLink ?? null);
        onState?.(events.length > 0);
      })
      .catch(() => { if (!cancelled) setExists(null); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onState is a callback prop
  }, [backend, calendarId, connected, source]);

  function create() {
    if (!calendarId) return;
    const grant = backend.tokens.hasToken('calendar') ? null : google.connect('calendar');
    setBusy(true);
    void (async () => {
      try {
        if (grant) {
          const r = await grant;
          if (!r.ok) { toast.error(r.error.message, "Couldn't connect Google Calendar"); return; }
        }
        const existing = await backend.calendar.listByPrivateProperty(calendarId, source, SETUP_KIND_KEY, MONTHLY_REMINDER_KIND);
        if (existing.length === 0) {
          await backend.calendar.insertEvent(calendarId, monthlyReminderBody(todayISO(zone), time, zone, config.appUrl));
        }
        setExists(true);
        onState?.(true);
        toast.show({ message: existing.length ? 'The monthly reminder was already there.' : 'Monthly reminder created.', tone: 'success' });
      } catch (e) {
        googleSignals.report(e, 'calendar');
        toast.error(userMessageFor(e), "Couldn't create the reminder");
      } finally {
        setBusy(false);
      }
    })();
  }

  if (!calendarId) return <Text size="sm">Choose your Deadlines calendar first (step 4).</Text>;
  const first = nextMonthStart(todayISO(zone));
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {`A repeating event on your Deadlines calendar, on the 1st of every month at ${time}, reminds you to export a backup and send a test pop-up. Firestore has no automatic backups, so this matters.`}
      </Text>
      {exists ? (
        <Alert color="green" variant="light" title="Monthly reminder is set">
          {link ? <Anchor href={link} target="_blank" rel="noopener noreferrer" size="sm">Open it in Google Calendar</Anchor> : 'It repeats on the 1st of each month.'}
        </Alert>
      ) : (
        <Group>
          <Button mih={44} onClick={create} loading={busy}>Create monthly reminder</Button>
          <Text size="sm" c="dimmed">{`First one: ${first}`}</Text>
        </Group>
      )}
    </Stack>
  );
}
