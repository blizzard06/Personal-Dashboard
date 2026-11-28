/**
 * Setup & Health — route /setup. OWNER: ui-docs-setup-builder.
 * - Setup: step-by-step wizard (SetupWizard).
 * - Health: permanent green / amber / red rows with "How to fix" (HealthRows), live reads only
 *   once a token exists ("last checked HH:MM"), write test on demand, partner status visible.
 * - Reports the red count to the status slot (healthSignals, inside useHealthChecks).
 */
import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useProfiles } from '../../state/useProfiles';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useOnline } from '../../state/useOnline';
import { useToast } from '../../state/useToast';
import { ListSkeleton } from '../components/ListSkeleton';
import { OfflineCard } from '../components/OfflineCard';
import { WaitingForPartnerCard } from '../components/WaitingForPartnerCard';
import { HealthRows } from '../setup/HealthRows';
import { SetupWizard } from '../setup/SetupWizard';
import { useHealthChecks } from '../setup/useHealthChecks';
import type { HealthRow } from '../setup/healthChecks';

export function SetupHealthPage() {
  const { partner, partnerRole, nameOf, loading } = useProfiles();
  const google = useGoogleConnect();
  const online = useOnline();
  const toast = useToast();
  const navigate = useNavigate();
  const health = useHealthChecks();
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const [requestedStep, setRequestedStep] = useState<{ id: string; nonce: number } | null>(null);
  const partnerName = nameOf(partnerRole ?? 'B');

  // Called directly from the row's button tap: token requests stay inside the gesture.
  function onAction(row: HealthRow) {
    switch (row.action) {
      case 'connect-calendar':
        void google.connect('calendar').then((r) => { if (r.ok) health.recheck(); });
        return;
      case 'connect-drive':
        void google.connect('drive').then((r) => { if (r.ok) health.recheck(); else toast.error(r.error.message); });
        return;
      case 'write-test': {
        const grant = google.connected.calendar ? null : google.connect('calendar');
        setBusyRow(row.id);
        void (async () => {
          if (grant) {
            const r = await grant;
            if (!r.ok) { setBusyRow(null); return; }
          }
          await health.runWriteTest();
          setBusyRow(null);
        })();
        return;
      }
      case 'test-popup':
        setRequestedStep((r) => ({ id: 'popup', nonce: (r?.nonce ?? 0) + 1 }));
        document.getElementById('setup-wizard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      case 'export':
        navigate('/settings#backup');
        return;
      case 'recheck':
      default:
        health.recheck();
    }
  }

  // One "Connect Google Calendar" for every check that only waits for a token, instead of a
  // button on each row.
  const waitingRows = health.rows.filter((r) => r.state === 'unknown' && r.action === 'connect-calendar');
  const waitingForCalendar = waitingRows.length;
  const rows = health.rows.map((r) => (r.state === 'unknown' && r.action === 'connect-calendar' ? { ...r, action: undefined } : r));

  const last = health.lastCheckedAt;
  const lastLabel = last ? `Last checked ${String(last.getHours()).padStart(2, '0')}:${String(last.getMinutes()).padStart(2, '0')}` : 'Not checked on this device yet';

  return (
    <Stack gap="xl">
      <Title order={1}>Setup &amp; Health</Title>
      {!online ? <OfflineCard detail="Health checks need a connection to Google." /> : null}

      <section aria-labelledby="health-title">
        <Group justify="space-between" align="center" mb="xs" wrap="wrap">
          <Title order={2} fz={20} id="health-title">Health</Title>
          <Group gap="xs">
            <Text size="sm" c="dimmed">{lastLabel}</Text>
            <Button size="xs" mih={36} variant="default" onClick={() => {
              if (!google.connected.calendar) void google.connect('calendar').then((r) => { if (r.ok) health.recheck(); });
              else health.recheck();
            }}>Check again</Button>
          </Group>
        </Group>
        {!loading && partner && !partner.deadlinesCalendarId ? (
          <WaitingForPartnerCard partnerName={partnerName} what={`${partnerName}'s reminders`} />
        ) : null}
        {loading ? <ListSkeleton rows={4} label="Loading health checks" /> : (
          <>
            <Text size="sm" c="dimmed" mb="xs">
              {health.redCount === 0 ? 'Nothing needs fixing.' : `${health.redCount} ${health.redCount === 1 ? 'thing needs' : 'things need'} fixing.`}
              {waitingForCalendar > 0 ? ` ${waitingForCalendar} ${waitingForCalendar === 1 ? 'check needs' : 'checks need'} Google Calendar on this device.` : ''}
            </Text>
            {waitingForCalendar > 0 ? (
              <Group mb="xs">
                <Button size="sm" mih={44} variant="light" loading={google.pending === 'calendar'} onClick={() => onAction({ ...waitingRows[0]!, action: 'connect-calendar' })}>
                  Connect Google Calendar to check
                </Button>
              </Group>
            ) : null}
            <HealthRows rows={rows} onAction={onAction} busyRowId={busyRow ?? (health.writeTestRunning ? 'partner-write-test' : null)} />
          </>
        )}
      </section>

      <section aria-labelledby="setup-title" id="setup-wizard">
        <Title order={2} fz={20} id="setup-title" mb="xs">Setup</Title>
        {loading ? <ListSkeleton rows={3} label="Loading setup" /> : (
          <SetupWizard calendarList={health.calendarList} calendarStatus={health.calendarStatus} onChanged={health.recheck} requestedStep={requestedStep} />
        )}
      </section>
    </Stack>
  );
}
