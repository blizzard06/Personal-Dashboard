/**
 * Setup & Health: alert clean-up. When the reconciler paused orphan deletion (more than the
 * per-run cap look orphaned), lists what a resumed run would remove so a person can check first,
 * with "Resume clean-up" (a manual run; connects Google inside the tap when needed). Also shows
 * this device's recent alert changes (the same entries as the reconciler log).
 */
import { Alert, Box, Button, Collapse, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { useState } from 'react';
import type { OrphanReason } from '../../domain/alerts';
import type { Role } from '../../domain/types';
import { useReconciler } from '../../state/useReconciler';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useProfiles } from '../../state/useProfiles';
import { v } from '../theme';

const REASON: Record<OrphanReason, string> = {
  'task-done': 'the to-do is done',
  'task-deleted': 'the to-do was deleted',
  'task-missing': 'the to-do no longer exists',
  unassigned: 'that person is no longer assigned',
  'no-due-date': 'the to-do has no due date any more',
  superseded: 'a newer alert replaced it',
};

const ACTION: Record<string, string> = {
  insert: 'Created', patch: 'Updated', delete: 'Removed', recreate: 'Re-created', paused: 'Paused',
};

function reasonText(r: string): string {
  return (REASON as Record<string, string>)[r] ?? r;
}

export function AlertCleanupSection() {
  const { lastReport, runNow, running, recentLog } = useReconciler();
  const google = useGoogleConnect();
  const { nameOf } = useProfiles();
  const [logOpen, setLogOpen] = useState(false);
  const paused = lastReport?.paused ?? null;
  const owner = (r: Role | null) => (r ? `${nameOf(r)}'s Deadlines calendar` : 'a Deadlines calendar');

  const resume = () => {
    if (!google.connected.calendar) {
      // First call in the tap (Google popup), then the manual run.
      void google.connect('calendar').then((r) => { if (r.ok) runNow({ manual: true }); });
      return;
    }
    runNow({ manual: true });
  };

  if (!paused && recentLog.length === 0) return null;
  return (
    <section aria-labelledby="cleanup-title">
      <Text component="h2" fz={16} fw={600} id="cleanup-title" mb="xs">Alerts</Text>
      {paused ? (
        <Alert color="yellow" variant="light" role="status" title={`Alert clean-up paused (${paused.orphanCount} look orphaned)`} styles={{ title: { color: v('text') } }}>
          <Stack gap="xs">
            <Text size="sm">
              More alerts than usual look out of date, so the dashboard stopped removing them in case something is wrong.
              Check the list; if it looks right, resume clean-up.
            </Text>
            {paused.candidates?.length ? (
              <Box component="ul" m={0} pl="md">
                {paused.candidates.slice(0, 20).map((c) => (
                  <li key={`${c.calendarId}|${c.eventId}`}>
                    <Text size="sm">{`${c.summary || '(No title)'} — on ${owner(c.recipient)}, ${reasonText(c.reason)}`}</Text>
                  </li>
                ))}
                {paused.candidates.length > 20 ? <li><Text size="sm" c="dimmed">{`and ${paused.candidates.length - 20} more`}</Text></li> : null}
              </Box>
            ) : null}
            <Button mih={44} variant="default" onClick={resume} loading={running || google.pending === 'calendar'} style={{ alignSelf: 'flex-start' }}>
              Resume clean-up
            </Button>
          </Stack>
        </Alert>
      ) : null}
      {recentLog.length > 0 ? (
        <Box mt="xs">
          <UnstyledButton
            onClick={() => setLogOpen((o) => !o)}
            aria-expanded={logOpen}
            aria-controls="reconciler-log"
            mih={44}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: v('accent'), fontSize: 14 }}
          >
            {logOpen ? <IconChevronDown size={16} aria-hidden="true" /> : <IconChevronRight size={16} aria-hidden="true" />}
            {`Recent alert changes on this device (${recentLog.length})`}
          </UnstyledButton>
          <Collapse expanded={logOpen} id="reconciler-log">
            <Box component="ul" m={0} pl="md">
              {recentLog.map((e, i) => (
                <li key={`${e.at}-${i}`}>
                  <Text size="sm">
                    {`${new Date(e.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${ACTION[e.action] ?? e.action}${e.recipient ? ` (${nameOf(e.recipient)})` : ''}: ${e.detail}`}
                  </Text>
                </li>
              ))}
            </Box>
          </Collapse>
        </Box>
      ) : null}
    </section>
  );
}
