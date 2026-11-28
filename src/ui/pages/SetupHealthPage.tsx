/**
 * Setup & Health — route /setup. OWNER: ui-docs-setup-builder.
 * - Setup: step-by-step wizard (SetupWizard).
 * - Health: permanent green / amber / red rows with "How to fix" (HealthRows), live reads only
 *   once a token exists ("last checked HH:MM"), write test on demand, partner status visible.
 * - Reports the red count to the status slot (healthSignals, inside useHealthChecks).
 */
import { Accordion, Box, Button, Code, Collapse, Group, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { v } from '../theme';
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
import { AlertCleanupSection } from '../setup/AlertCleanupSection';
import { SetupWizard } from '../setup/SetupWizard';
import { useHealthChecks } from '../setup/useHealthChecks';
import { problemOf, type HealthRow } from '../setup/healthChecks';

export function SetupHealthPage() {
  const { me, partner, partnerRole, nameOf, loading } = useProfiles();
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

  // Every check that only waits for a Google token on this device (Calendar or Drive) folds into
  // ONE row with its Connect buttons, instead of repeating "Connect … to check" on each.
  const waits = (r: HealthRow) => r.state === 'unknown' && (r.action === 'connect-calendar' || r.action === 'connect-drive');
  const waitingRows = health.rows.filter(waits);
  const waitingForCalendar = waitingRows.some((r) => r.action === 'connect-calendar');
  const waitingForDrive = waitingRows.some((r) => r.action === 'connect-drive');
  const rows = health.rows.filter((r) => !waits(r));
  const [waitingOpen, setWaitingOpen] = useState(false);
  const needs = [waitingForCalendar ? 'Google Calendar' : null, waitingForDrive ? 'Google Drive' : null].filter(Boolean).join(' and ');

  // The summary comes from the worst row and names the problem, so it never says "Nothing needs
  // fixing" above a warning (and never reads like a pass, e.g. "backup exported this month").
  const amberRows = rows.filter((r) => r.state === 'amber');
  const summary = health.redCount > 0
    ? `${health.redCount} ${health.redCount === 1 ? 'thing needs' : 'things need'} fixing.`
    : amberRows.length === 1 ? `1 thing to look at: ${problemOf(amberRows[0]!, partnerName)}.`
      : amberRows.length > 1 ? `${amberRows.length} things to look at.`
        : waitingRows.length > 0 ? 'Nothing needs fixing so far.' : 'Everything looks good.';

  const last = health.lastCheckedAt;
  // No "Live checks need Google Calendar" here: the folded row below already says so.
  const lastLabel = last
    ? `Last checked ${String(last.getHours()).padStart(2, '0')}:${String(last.getMinutes()).padStart(2, '0')}`
    : google.connected.calendar ? 'Checking…' : null;

  return (
    <Stack gap="xl">
      <Title order={1}>Setup &amp; Health</Title>
      {!online ? <OfflineCard detail="Health checks need a connection to Google." /> : null}

      <section aria-labelledby="health-title">
        <Group justify="space-between" align="center" mb="xs" wrap="wrap">
          <Title order={2} fz={20} id="health-title">Health</Title>
          <Group gap="xs">
            {lastLabel ? <Text size="sm" c="dimmed">{lastLabel}</Text> : null}
            <Button size="sm" mih={44} variant="default" onClick={() => {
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
            <Text size="sm" c="dimmed" mb="xs">{summary}</Text>
            {waitingRows.length > 0 ? (
              <Box mb="xs" p="sm" style={{ border: `1px solid ${v('border')}`, borderRadius: 8 }}>
                <Group justify="space-between" wrap="wrap" gap="sm">
                  <Text size="sm" fw={500}>{`${waitingRows.length} ${waitingRows.length === 1 ? 'check needs' : 'checks need'} ${needs} on this device`}</Text>
                  <Group gap="xs">
                    {waitingForCalendar ? (
                      <Button size="sm" mih={44} variant="light" loading={google.pending === 'calendar'} onClick={() => onAction({ ...waitingRows[0]!, action: 'connect-calendar' })}>
                        Connect Google Calendar
                      </Button>
                    ) : null}
                    {waitingForDrive ? (
                      <Button size="sm" mih={44} variant="light" loading={google.pending === 'drive'} onClick={() => onAction({ ...waitingRows[0]!, action: 'connect-drive' })}>
                        Connect Google Drive
                      </Button>
                    ) : null}
                  </Group>
                </Group>
                <UnstyledButton
                  onClick={() => setWaitingOpen((o) => !o)}
                  aria-expanded={waitingOpen}
                  aria-controls="waiting-checks"
                  mih={44}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: v('accent'), fontSize: 14 }}
                >
                  {waitingOpen ? <IconChevronDown size={16} aria-hidden="true" /> : <IconChevronRight size={16} aria-hidden="true" />}
                  {waitingOpen ? 'Hide the list' : 'Show which checks'}
                </UnstyledButton>
                <Collapse expanded={waitingOpen} id="waiting-checks">
                  <Box component="ul" m={0} pl="md">
                    {waitingRows.map((r) => <li key={r.id}><Text size="sm">{r.title}</Text></li>)}
                  </Box>
                </Collapse>
              </Box>
            ) : null}
            <HealthRows rows={rows} onAction={onAction} busyRowId={busyRow ?? (health.writeTestRunning ? 'partner-write-test' : null)} />
          </>
        )}
      </section>

      <AlertCleanupSection />

      <section aria-labelledby="setup-title" id="setup-wizard">
        <Title order={2} fz={20} id="setup-title" mb="xs">Setup</Title>
        {loading ? <ListSkeleton rows={3} label="Loading setup" /> : (
          <SetupWizard calendarList={health.calendarList} calendarStatus={health.calendarStatus} onChanged={health.recheck} requestedStep={requestedStep} />
        )}
      </section>

      {me ? (
        <Accordion variant="default" chevronPosition="left">
          <Accordion.Item value="details">
            <Accordion.Control>Details for setup</Accordion.Control>
            <Accordion.Panel>
              <Text size="sm">
                {'Account ID (for the security rules, docs/SETUP.md step 8): '}
                <Code>{me.uid}</Code>
              </Text>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      ) : null}
    </Stack>
  );
}
