/**
 * Step-by-step Setup wizard (one step open at a time, each marked Done / To do from real data).
 * OWNER: ui-docs-setup-builder.
 *   1 Account hardening   2 Google Calendar checklist   3 Connect Google Calendar
 *   4 Match calendars     5 Test pop-up                  6 Monthly backup + test reminder
 *   7 Install on the home screen
 */
import { Accordion, Badge, Button, Group, Stack, Text } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CalendarListEntry } from '../../services/backend';
import { missingScopes } from '../../services/google/scopes';
import { useProfiles } from '../../state/useProfiles';
import { useHousehold } from '../../state/useHousehold';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { CalendarChecklistStep, ConnectStep, HardeningStep, InstallStep, calendarChecklistDone, hardeningDone, isStandalone } from './SetupSteps';
import { MatchCalendarsStep, matchDone } from './MatchCalendarsStep';
import { MonthlyReminderStep, TestPopupStep } from './TestPopupStep';
import { TEST_POPUP_AMBER_DAYS } from './healthChecks';
import { v } from '../theme';
import { useSetupTicks } from './setupPrefs';

export interface SetupWizardProps {
  calendarList: CalendarListEntry[];
  calendarStatus: 'no-token' | 'loading' | 'ok' | 'error';
  onChanged: () => void;
  /** Ask the wizard to open a step (e.g. from a Health row); nonce makes repeats work. */
  requestedStep?: { id: string; nonce: number } | null;
}

interface StepDef { id: string; title: string; done: boolean; body: ReactNode }

export function SetupWizard({ calendarList, calendarStatus, onChanged, requestedStep = null }: SetupWizardProps) {
  const { me, myRole } = useProfiles();
  const { household } = useHousehold();
  const google = useGoogleConnect();
  const { ticks, setTick } = useSetupTicks(myRole);
  const [reminderExists, setReminderExists] = useState(false);

  const popupRecent = !!me?.lastTestPopupConfirmedAt
    && Date.now() - new Date(me.lastTestPopupConfirmedAt).getTime() < TEST_POPUP_AMBER_DAYS * 86_400_000;
  const connectedOk = google.connected.calendar && missingScopes('calendar', google.grantedScopes).length === 0;

  const steps: StepDef[] = [
    { id: 'hardening', title: 'Protect your accounts', done: hardeningDone(me) && !!ticks['owner-2fa'], body: <HardeningStep ticks={ticks} setTick={setTick} /> },
    { id: 'calendars', title: 'Set up Google Calendar', done: calendarChecklistDone(me, ticks), body: <CalendarChecklistStep ticks={ticks} setTick={setTick} /> },
    { id: 'connect', title: 'Connect Google Calendar', done: connectedOk || (!!me?.googleSub && !!me?.deadlinesCalendarId), body: <ConnectStep onConnected={() => { onChanged(); open('match'); }} /> },
    { id: 'match', title: 'Match your calendars', done: matchDone(me?.deadlinesCalendarId, household?.oursCalendarId), body: <MatchCalendarsStep calendarList={calendarList} status={calendarStatus} onSaved={() => { onChanged(); open('popup'); }} /> },
    { id: 'popup', title: 'Send yourself a test pop-up', done: popupRecent, body: <TestPopupStep /> },
    { id: 'monthly', title: 'Monthly backup and test reminder', done: reminderExists || !!ticks['monthly'], body: <MonthlyReminderStep onState={(x) => { setReminderExists(x); if (x) setTick('monthly', true); }} /> },
    { id: 'install', title: 'Add to your home screen', done: isStandalone() || !!ticks['installed'], body: <InstallStep done={!!ticks['installed']} onDone={(on) => setTick('installed', on)} /> },
  ];

  const firstUnfinished = steps.find((s) => !s.done)?.id ?? null;
  const anyDone = steps.some((s) => s.done);
  // A fresh setup opens step 1; once any step is done, every step starts folded (a short page),
  // and the person opens the one they want.
  const initial = anyDone ? null : firstUnfinished;
  const [value, setValue] = useState<string | null>(initial);
  const touched = useRef(false);
  useEffect(() => { if (!touched.current) setValue(initial); }, [initial]);

  useEffect(() => { if (requestedStep) open(requestedStep.id); }, [requestedStep]);

  function open(id: string | null) {
    touched.current = true;
    setValue(id);
  }

  const doneCount = steps.filter((s) => s.done).length;

  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">{`${doneCount} of ${steps.length} steps done.`}</Text>
      <Accordion value={value} onChange={open} variant="separated" radius="md" chevronPosition="right">
        {steps.map((s, i) => {
          const next = steps[i + 1];
          return (
            <Accordion.Item key={s.id} value={s.id}>
              <Accordion.Control aria-label={`Step ${i + 1}: ${s.title}, ${s.done ? 'done' : 'to do'}`}>
                <Group gap="sm" wrap="nowrap" justify="space-between" pr="xs">
                  <Text fw={600} size="sm">{`${i + 1}. ${s.title}`}</Text>
                  <Badge
                    color={s.done ? 'green' : 'gray'}
                    variant="light"
                    tt="none"
                    radius="sm"
                    // Body text colour on the tint (≥4.5:1, light and dark); the tint carries the state.
                    styles={{ root: { flex: 'none', color: v('text') } }}
                  >
                    {s.done ? 'Done' : 'To do'}
                  </Badge>
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                <Stack gap="md">
                  {s.body}
                  {next ? (
                    <Group justify="flex-end">
                      <Button variant="subtle" mih={44} onClick={() => open(next.id)}>{`Next: ${next.title}`}</Button>
                    </Group>
                  ) : null}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          );
        })}
      </Accordion>
    </Stack>
  );
}
