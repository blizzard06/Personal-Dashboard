/**
 * Settings — route /settings. OWNER: ui-docs-setup-builder.
 * Profile (name, initials, time zone, default alert time, phone calendar app), theme, Google
 * connection (granted scopes, Connect, Disconnect), Sign out other devices, Export backup (JSON
 * download + CSV / Google Sheet; records lastExportAt), Recently deleted (restore within 30 days),
 * runbook, About, and demo-only View as / Reset demo data.
 */
import {
  Accordion, Alert, Anchor, Box, Button, Code, Group, List, SegmentedControl, Select, Stack, Text, TextInput, Title, useMantineColorScheme,
  type MantineColorScheme,
} from '@mantine/core';
import { TimePicker } from '@mantine/dates';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Role, UserProfile } from '../../domain/types';
import { browserTimeZone, formatRelative, isValidHHmm, isValidTimeZone } from '../../domain/time';
import { initialsFor } from '../../domain/defaults';
import { useBackend } from '../../state/useBackend';
import { useSession } from '../../state/useSession';
import { useProfiles } from '../../state/useProfiles';
import { useHousehold } from '../../state/useHousehold';
import { useCategories } from '../../state/useCategories';
import { useTasks, useRecentlyDeleted } from '../../state/useTasks';
import { useDocuments } from '../../state/useDocuments';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useToast } from '../../state/useToast';
import { googleSignals } from '../../state/signals';
import { scopeLabel } from '../../services/google/scopes';
import { userMessageFor } from '../../services/google/errors';
import { backupFileName, backupToJson, buildBackup, categoriesToCsv, downloadText, tasksToCsv, uploadCsvToDrive } from '../../services/exportBackup';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { EmptyState } from '../components/EmptyState';
import { ListSkeleton } from '../components/ListSkeleton';
import { ensureMyFolders, partnerEmailFor } from '../documents/driveFolders';
import { LINKS } from '../setup/healthChecks';
import { v } from '../theme';

const RECENTLY_DELETED_DAYS = 30;

function Section({ id, title, children, description }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <Box component="section" aria-labelledby={`settings-${id}`} id={id} pb="lg" style={{ borderBottom: `1px solid ${v('border')}` }}>
      <Title order={2} fz={20} id={`settings-${id}`} mb={description ? 2 : 'sm'}>{title}</Title>
      {description ? <Text size="sm" c="dimmed" mb="sm">{description}</Text> : null}
      {children}
    </Box>
  );
}

function timeZoneOptions(current: string): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [];
  }
  if (!zones.includes('UTC')) zones = ['UTC', ...zones];
  if (current && !zones.includes(current)) zones = [current, ...zones];
  return zones;
}

function ProfileSection({ me }: { me: UserProfile }) {
  const { updateMine } = useProfiles();
  const { session } = useSession();
  const toast = useToast();
  const [name, setName] = useState(me.displayName);
  const [initials, setInitials] = useState(me.initials);
  const [zone, setZone] = useState(me.timeZone);
  const [alertTime, setAlertTime] = useState(me.defaultAlertTime);
  const [app, setApp] = useState<UserProfile['phoneCalendarApp']>(me.phoneCalendarApp);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<'name' | 'initials' | 'zone' | 'time', string>>>({});
  useEffect(() => {
    setName(me.displayName); setInitials(me.initials); setZone(me.timeZone); setAlertTime(me.defaultAlertTime); setApp(me.phoneCalendarApp);
  }, [me.displayName, me.initials, me.timeZone, me.defaultAlertTime, me.phoneCalendarApp]);
  const zones = useMemo(() => timeZoneOptions(me.timeZone), [me.timeZone]);
  const deviceZone = browserTimeZone();

  const dirty = name !== me.displayName || initials !== me.initials || zone !== me.timeZone || alertTime !== me.defaultAlertTime || app !== me.phoneCalendarApp;

  async function save() {
    const e: typeof errors = {};
    if (!name.trim()) e.name = 'Enter your first name.';
    const ini = initials.trim().toUpperCase();
    if (!ini || ini.length > 3) e.initials = 'One to three letters.';
    if (!isValidTimeZone(zone)) e.zone = 'Pick a time zone from the list.';
    if (!isValidHHmm(alertTime)) e.time = 'Use a time like 09:00.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    try {
      await updateMine({ displayName: name.trim(), initials: ini, timeZone: zone, defaultAlertTime: alertTime, phoneCalendarApp: app });
      toast.show({ message: 'Profile saved.', tone: 'success' });
    } catch (err) {
      toast.error(`Couldn't save: ${err instanceof Error ? err.message : ''}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Stack gap="md">
      <Group grow align="flex-start" wrap="wrap">
        <TextInput label="First name" value={name} onChange={(e) => {
          const val = e.currentTarget.value;
          if (initials === initialsFor(name) || !initials) setInitials(initialsFor(val));
          setName(val);
        }} error={errors.name} maxLength={40} miw={180} />
        <TextInput label="Initials" value={initials} onChange={(e) => setInitials(e.currentTarget.value.toUpperCase())} error={errors.initials} maxLength={3} miw={100} description="Shown on badges." />
      </Group>
      <Select
        label="Time zone"
        data={zones}
        value={zone}
        onChange={(val) => { if (val) setZone(val); }}
        searchable
        allowDeselect={false}
        error={errors.zone}
        description={deviceZone !== zone ? `This device is set to ${deviceZone}.` : undefined}
        comboboxProps={{ withinPortal: true }}
        limit={60}
      />
      <TimePicker
        label="Default alert time"
        format="24h"
        hoursInputLabel="Hours"
        minutesInputLabel="Minutes"
        value={alertTime}
        onChange={(val) => setAlertTime(val.slice(0, 5))}
        error={errors.time}
        description="To-dos with a date but no time remind you at this time."
        maw={220}
      />
      <div>
        <Text size="sm" fw={500} mb={4} id="phone-app-label">Calendar app on your phone</Text>
        <SegmentedControl
          aria-labelledby="phone-app-label"
          data={[{ value: 'google', label: 'Google' }, { value: 'apple', label: 'Apple' }, { value: 'other', label: 'Other' }]}
          value={app ?? ''}
          onChange={(val) => setApp(val as UserProfile['phoneCalendarApp'])}
          fullWidth
        />
        {app && app !== 'google' ? (
          <Text size="xs" c={v('warning')} mt={4}>Deadline pop-ups come from the Google Calendar app. Install it and allow notifications, even if you use another app day to day.</Text>
        ) : null}
      </div>
      <Group>
        <Button mih={44} onClick={() => void save()} loading={saving} disabled={!dirty}>Save profile</Button>
      </Group>
      <Text size="xs" c="dimmed">{`Signed in as ${session?.email ?? me.email}.`}</Text>
    </Stack>
  );
}

function ThemeSection() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  return (
    <SegmentedControl
      aria-label="Colour theme"
      data={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'auto', label: 'Same as device' }]}
      value={colorScheme}
      onChange={(val) => setColorScheme(val as MantineColorScheme)}
      fullWidth
    />
  );
}

function GoogleSection() {
  const google = useGoogleConnect();
  const toast = useToast();
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const scopes = google.grantedScopes.filter((s) => s.startsWith('https://'));
  return (
    <Stack gap="sm">
      <List size="sm" spacing={4}>
        <List.Item>{`Google Calendar: ${google.connected.calendar ? 'connected on this device' : 'not connected on this device'}`}</List.Item>
        <List.Item>{`Google Drive: ${google.connected.drive ? 'connected on this device' : 'not connected on this device'}`}</List.Item>
      </List>
      {scopes.length ? (
        <Stack gap={2}>
          <Text size="sm" fw={500}>Permissions granted</Text>
          {scopes.map((s) => <Text key={s} size="sm" c="dimmed">{scopeLabel(s)}</Text>)}
        </Stack>
      ) : null}
      {google.lastError ? <Alert color="red" variant="light" role="alert">{google.lastError.message}</Alert> : null}
      <Group gap="xs">
        {!google.connected.calendar ? (
          <Button mih={44} variant="light" loading={google.pending === 'calendar'} onClick={() => { void google.connect('calendar'); }}>Connect Google Calendar</Button>
        ) : null}
        {!google.connected.drive ? (
          <Button mih={44} variant="light" loading={google.pending === 'drive'} onClick={() => { void google.connect('drive'); }}>Connect Google Drive</Button>
        ) : null}
        {google.connected.calendar || google.connected.drive ? (
          <Button mih={44} variant="default" onClick={() => setConfirmDisconnect(true)}>Disconnect Google</Button>
        ) : null}
      </Group>
      <Text size="xs" c="dimmed">
        The connection is kept in memory only, so you tap to reconnect after the app has been closed. To remove the app's access completely, use your Google account's permissions page:
      </Text>
      <Anchor href={LINKS.permissions} target="_blank" rel="noopener noreferrer" size="sm" underline="always" className="duo-tap-link" style={{ alignSelf: 'flex-start' }}>
        Google account permissions
      </Anchor>
      <ConfirmSheet
        opened={confirmDisconnect}
        onClose={() => setConfirmDisconnect(false)}
        title="Disconnect Google?"
        message="The calendar and Drive stop loading on this device until you connect again. Nothing is deleted."
        confirmLabel="Disconnect Google"
        onConfirm={async () => {
          try { await google.disconnect(); toast.show({ message: 'Google disconnected on this device.' }); } catch (e) { toast.error(userMessageFor(e)); }
          setConfirmDisconnect(false);
        }}
      />
    </Stack>
  );
}

function SecuritySection() {
  const backend = useBackend();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Stack gap="sm">
      <Text size="sm">Lost a phone or signed in somewhere you shouldn't have? This signs out every other device. This one stays signed in.</Text>
      <Group><Button mih={44} variant="default" onClick={() => setOpen(true)}>Sign out other devices</Button></Group>
      <ConfirmSheet
        opened={open}
        onClose={() => setOpen(false)}
        title="Sign out other devices?"
        message="Every other phone or computer signed in as you will be signed out the next time it talks to the dashboard."
        confirmLabel="Sign out other devices"
        tone="danger"
        loading={busy}
        onConfirm={async () => {
          setBusy(true);
          try {
            await backend.store.signOutOtherDevices();
            toast.show({ message: 'Other devices are signed out.', tone: 'success' });
            setOpen(false);
          } catch (e) {
            toast.error(`Couldn't sign out other devices: ${e instanceof Error ? e.message : ''}`);
          } finally {
            setBusy(false);
          }
        }}
      />
    </Stack>
  );
}

function BackupSection() {
  const backend = useBackend();
  const { byRole, me, myRole, partner, partnerRole, nameOf, updateMine } = useProfiles();
  const { household, update } = useHousehold();
  const { categories } = useCategories();
  const { tasks } = useTasks();
  const deleted = useRecentlyDeleted();
  const { documents } = useDocuments();
  const google = useGoogleConnect();
  const toast = useToast();
  const [busy, setBusy] = useState<'json' | 'csv' | 'sheet' | null>(null);
  const last = household?.lastExportAt ?? null;

  const record = async () => {
    try { await update({ lastExportAt: new Date().toISOString() }); } catch { /* export itself succeeded */ }
  };
  const allTasks = () => [...tasks, ...deleted.tasks.filter((t) => !tasks.some((x) => x.id === t.id))];

  function downloadJson() {
    setBusy('json');
    try {
      const now = new Date();
      const data = buildBackup({ household, profiles: byRole, categories, tasks: allTasks(), documents }, now);
      downloadText(backupToJson(data), backupFileName(now, 'json'), 'application/json');
      void record();
      toast.show({ message: 'Backup downloaded. Keep it somewhere safe, away from this phone.', tone: 'success' });
    } catch (e) {
      toast.error(`Couldn't make the backup: ${e instanceof Error ? e.message : ''}`);
    } finally {
      setBusy(null);
    }
  }

  function downloadCsv() {
    setBusy('csv');
    try {
      const now = new Date();
      downloadText(tasksToCsv(allTasks(), categories, byRole), backupFileName(now, 'csv', 'todos'), 'text/csv');
      downloadText(categoriesToCsv(categories), backupFileName(now, 'csv', 'categories'), 'text/csv');
      void record();
    } catch (e) {
      toast.error(`Couldn't make the CSV: ${e instanceof Error ? e.message : ''}`);
    } finally {
      setBusy(null);
    }
  }

  // Drive token first, inside the tap.
  function saveSheet() {
    const grant = backend.tokens.hasToken('drive') ? null : google.connect('drive');
    setBusy('sheet');
    void (async () => {
      try {
        if (grant) {
          const r = await grant;
          if (!r.ok) { toast.error(r.error.message, "Couldn't connect Google Drive"); return; }
        }
        if (!me || !myRole) throw new Error('Your profile is still loading.');
        const folder = await ensureMyFolders({
          drive: backend.drive, me, myName: nameOf(myRole), partnerEmail: partnerEmailFor(partnerRole, partner), identity: false,
          saveFolderId: (id) => updateMine({ docsFolderId: id }),
        });
        const now = new Date();
        const file = await uploadCsvToDrive(backend.drive, tasksToCsv(allTasks(), categories, byRole), {
          folderId: folder.folderId, name: backupFileName(now, 'csv', 'todos'),
        });
        await record();
        toast.show({ message: `Saved "${file.name}" to your documents folder in Drive.`, tone: 'success' });
      } catch (e) {
        googleSignals.report(e, 'drive');
        toast.error(userMessageFor(e), "Couldn't save to Drive");
      } finally {
        setBusy(null);
      }
    })();
  }

  return (
    <Stack gap="sm">
      <Text size="sm">{last ? `Last export ${formatRelative(last, new Date())}.` : 'No backup exported yet.'}</Text>
      <Group gap="xs">
        <Button mih={44} onClick={downloadJson} loading={busy === 'json'}>Download backup (JSON)</Button>
        <Button mih={44} variant="default" onClick={downloadCsv} loading={busy === 'csv'}>Download to-dos as CSV</Button>
        <Button mih={44} variant="default" onClick={saveSheet} loading={busy === 'sheet'}>Save to-dos as a Google Sheet</Button>
      </Group>
      <Text size="xs" c="dimmed">The JSON file holds everything (including recently deleted to-dos) and is what you'd restore from. Export once a month.</Text>
    </Stack>
  );
}

function RecentlyDeletedSection() {
  const { tasks, loading } = useRecentlyDeleted();
  const { restore } = useTasks();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const now = new Date();
  const cutoff = now.getTime() - RECENTLY_DELETED_DAYS * 86_400_000;
  const recent = tasks
    .filter((t) => t.deletedAt && new Date(t.deletedAt).getTime() >= cutoff)
    .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));
  if (loading) return <ListSkeleton rows={2} label="Loading recently deleted" />;
  if (recent.length === 0) return <EmptyState title="Nothing deleted recently" description={`Deleted to-dos stay here for ${RECENTLY_DELETED_DAYS} days.`} />;
  return (
    <Stack gap={0}>
      {recent.map((t) => (
        <Group key={t.id} justify="space-between" wrap="nowrap" py="xs" style={{ borderBottom: `1px solid ${v('border')}` }}>
          <Stack gap={0} style={{ minWidth: 0 }}>
            <Text size="sm" style={{ overflowWrap: 'anywhere' }}>{t.title}</Text>
            <Text size="xs" c="dimmed">{`Deleted ${formatRelative(t.deletedAt ?? now.toISOString(), now)}`}</Text>
          </Stack>
          <Button
            size="xs"
            mih={44}
            variant="light"
            loading={busy === t.id}
            onClick={() => {
              setBusy(t.id);
              void restore(t.id)
                .then(() => toast.show({ message: `Restored "${t.title}".`, tone: 'success' }))
                .catch((e: unknown) => toast.error(`Couldn't restore: ${e instanceof Error ? e.message : ''}`))
                .finally(() => setBusy(null));
            }}
            aria-label={`Restore ${t.title}`}
          >
            Restore
          </Button>
        </Group>
      ))}
    </Stack>
  );
}

function RunbookSection({ partnerName }: { partnerName: string }) {
  return (
    <Stack gap="sm">
      <Accordion variant="separated" radius="md">
        <Accordion.Item value="lost">
          <Accordion.Control>Lost or stolen phone</Accordion.Control>
          <Accordion.Panel>
            <List size="sm" spacing={4} type="ordered">
              <List.Item>On another device, open your Google Account → Security → Your devices, and sign out the lost phone.</List.Item>
              <List.Item>Revoke the dashboard at <Anchor href={LINKS.permissions} target="_blank" rel="noopener noreferrer" underline="always">Google account permissions</Anchor>.</List.Item>
              <List.Item>Here, in Settings, tap "Sign out other devices".</List.Item>
              <List.Item>Nothing sensitive is stored in the app on the phone; Google tokens live in memory only.</List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="ids">
          <Accordion.Control>ID documents</Accordion.Control>
          <Accordion.Panel>
            <List size="sm" spacing={4}>
              <List.Item>Never turn on "Make available offline" for ID files, and delete downloads after use.</List.Item>
              <List.Item>Keep an encrypted USB copy of your IDs and a printed copy of this runbook, away from the paper IDs.</List.Item>
              <List.Item>{`Keep your documents folder shared only with ${partnerName}. Setup & Health checks this.`}</List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="separation">
          <Accordion.Control>If you separate</Accordion.Control>
          <Accordion.Panel>
            <List size="sm" spacing={4}>
              <List.Item>Each of you revokes the dashboard in Google account permissions and unshares your own calendars and documents folder.</List.Item>
              <List.Item>Export a backup first to keep your to-dos.</List.Item>
              <List.Item>The project owner removes the other person from the security rules and redeploys.</List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="emergency">
          <Accordion.Control>If something happens to one of you</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">Inactive Account Manager (Setup step 1) hands the right data to the other person. The full runbook is docs/RUNBOOK.md in the project.</Text>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
      <Text size="xs" c="dimmed">You can move IDs to an encrypted vault later.</Text>
    </Stack>
  );
}

function DemoSection() {
  const backend = useBackend();
  const { role } = useSession();
  const { nameOf } = useProfiles();
  const toast = useToast();
  const [confirmReset, setConfirmReset] = useState(false);
  const demo = backend.demo;
  if (backend.mode !== 'demo' || !demo) return null;
  return (
    <Section id="demo" title="Demo" description="Only in demo mode. Nothing here is saved to Google.">
      <Stack gap="sm">
        <div>
          <Text size="sm" fw={500} mb={4} id="view-as-label">Viewing as</Text>
          <SegmentedControl
            aria-labelledby="view-as-label"
            data={(['A', 'B'] as Role[]).map((r) => ({ value: r, label: nameOf(r) }))}
            value={role ?? 'A'}
            onChange={(val) => { demo.viewAs(val as Role); toast.show({ message: `Now viewing as ${nameOf(val as Role)}.` }); }}
          />
        </div>
        <Group><Button mih={44} variant="default" color="red" onClick={() => setConfirmReset(true)}>Reset demo data</Button></Group>
        <ConfirmSheet
          opened={confirmReset}
          onClose={() => setConfirmReset(false)}
          title="Reset demo data?"
          message="Everything you changed in the demo is replaced with the example data."
          confirmLabel="Reset demo data"
          tone="danger"
          onConfirm={() => { demo.reset(); setConfirmReset(false); toast.show({ message: 'Demo data reset.' }); }}
        />
      </Stack>
    </Section>
  );
}

export function SettingsPage() {
  const { me, partnerRole, nameOf, loading } = useProfiles();
  const { signOut } = useSession();
  const backend = useBackend();
  const partnerName = nameOf(partnerRole ?? 'B');

  useEffect(() => {
    if (window.location.hash === '#backup') document.getElementById('backup')?.scrollIntoView({ block: 'start' });
  }, []);

  return (
    <Stack gap="lg">
      <Title order={1}>Settings</Title>
      <Section id="profile" title="Your profile">
        {loading || !me ? <ListSkeleton rows={3} label="Loading your profile" /> : <ProfileSection me={me} />}
      </Section>
      <Section id="appearance" title="Appearance"><ThemeSection /></Section>
      <Section id="google" title="Google connection"><GoogleSection /></Section>
      <Section id="security" title="Security"><SecuritySection /></Section>
      <Section id="backup" title="Export backup" description="There are no automatic backups, so export one each month."><BackupSection /></Section>
      <Section id="deleted" title="Recently deleted"><RecentlyDeletedSection /></Section>
      <Section id="runbook" title="Runbook" description="What to do when something goes wrong."><RunbookSection partnerName={partnerName} /></Section>
      <DemoSection />
      <Section id="about" title="About">
        <Stack gap="xs">
          <Text size="sm" fw={600}>This app is intentionally unverified.</Text>
          <Text size="sm" c="dimmed">
            {`It's private to ${nameOf('A')} and ${nameOf('B')}, so Google's "unverified app" screen is expected. Don't submit it for verification, don't add a logo, and never switch the sign-in screen back to "Testing".`}
          </Text>
          <Text size="xs" c="dimmed">{backend.mode === 'demo' ? 'Running in demo mode with example data.' : 'Connected to your Firebase project.'}</Text>
        </Stack>
      </Section>
      <Group><Button mih={44} variant="default" onClick={() => void signOut()}>Sign out</Button></Group>
    </Stack>
  );
}
