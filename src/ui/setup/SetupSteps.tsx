/**
 * Simple Setup steps: account hardening (self-attested ticks), the manual Google Calendar
 * checklist with deep links, Connect Google Calendar (inside the tap), and the install hint.
 * OWNER: ui-docs-setup-builder.
 */
import { Alert, Anchor, Button, Checkbox, Group, List, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { UserProfile } from '../../domain/types';
import { DEFAULT_SETUP_CHECKS } from '../../domain/defaults';
import { missingScopes, scopeLabel } from '../../services/google/scopes';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useProfiles } from '../../state/useProfiles';
import { useToast } from '../../state/useToast';
import { LINKS } from './healthChecks';

export function CheckItem({ checked, onChange, label, description, link }: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  link?: { href: string; label: string };
}) {
  return (
    <Stack gap={2}>
      <Checkbox
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
        label={label}
        description={description}
        styles={{ body: { alignItems: 'flex-start' }, label: { cursor: 'pointer' } }}
        size="md"
      />
      {link ? (
        <Anchor href={link.href} target="_blank" rel="noopener noreferrer" size="sm" ml={34} className="duo-tap-link">{link.label}</Anchor>
      ) : null}
    </Stack>
  );
}

type CheckKey = keyof UserProfile['setupChecks'];

export function useSetupCheck() {
  const { me, updateMine } = useProfiles();
  const toast = useToast();
  return (key: CheckKey, on: boolean) => {
    const current = { ...DEFAULT_SETUP_CHECKS, ...(me?.setupChecks ?? {}) };
    void updateMine({ setupChecks: { ...current, [key]: on } }).catch((e: unknown) => toast.error(`Couldn't save the tick: ${e instanceof Error ? e.message : ''}`));
  };
}

export function hardeningDone(me: UserProfile | null): boolean {
  const c = me?.setupChecks;
  return !!c && c.passkey && c.inactiveAccountManager && c.consentInProduction && c.phoneNotifications;
}

export function HardeningStep({ ticks, setTick }: { ticks: Record<string, boolean>; setTick: (id: string, on: boolean) => void }) {
  const { me, partnerRole, nameOf } = useProfiles();
  const setCheck = useSetupCheck();
  const partnerName = nameOf(partnerRole ?? 'B');
  const c = { ...DEFAULT_SETUP_CHECKS, ...(me?.setupChecks ?? {}) };
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">These protect both of you. Tick each one once it's done; {partnerName} sees your progress.</Text>
      <CheckItem
        checked={c.passkey}
        onChange={(on) => setCheck('passkey', on)}
        label="2-Step Verification and a passkey on my Google account"
        description="ID scans are in Drive, so both accounts need one."
        link={{ href: LINKS.passkeys, label: 'Open Google passkeys' }}
      />
      <CheckItem
        checked={c.inactiveAccountManager}
        onChange={(on) => setCheck('inactiveAccountManager', on)}
        label={`Inactive Account Manager names ${partnerName}`}
        description="So the other one can reach what's needed if something happens."
        link={{ href: LINKS.inactive, label: 'Open Inactive Account Manager' }}
      />
      <CheckItem
        checked={c.consentInProduction}
        onChange={(on) => setCheck('consentInProduction', on)}
        label={'The Google sign-in screen is "In production"'}
        description={'Whoever set up the project checks this. In "Testing" Google ends the connection every 7 days.'}
        link={{ href: LINKS.consent, label: 'Open Google Cloud console' }}
      />
      <CheckItem
        checked={c.phoneNotifications}
        onChange={(on) => setCheck('phoneNotifications', on)}
        label="Google Calendar app on my phone, with notifications allowed"
        description="Reminders arrive through it. Your Deadlines calendar must be visible and synced there."
      />
      <CheckItem
        checked={!!ticks['owner-2fa']}
        onChange={(on) => setTick('owner-2fa', on)}
        label="Passkey or 2-Step Verification on GitHub and the Firebase owner account"
        description="Anyone who can deploy the app could read both of your calendars."
      />
    </Stack>
  );
}

export const CALENDAR_CHECKLIST_IDS = ['create-ours', 'share-ours', 'create-deadlines', 'share-deadlines', 'share-primary', 'share-extras', 'notif-deadlines', 'notif-ours', 'notif-partner'] as const;

export function calendarChecklistDone(me: UserProfile | null, ticks: Record<string, boolean>): boolean {
  return !!me?.setupChecks.sharesAccepted && CALENDAR_CHECKLIST_IDS.every((id) => ticks[id]);
}

export function CalendarChecklistStep({ ticks, setTick }: { ticks: Record<string, boolean>; setTick: (id: string, on: boolean) => void }) {
  const { me, myRole, partnerRole, nameOf } = useProfiles();
  const setCheck = useSetupCheck();
  const myName = nameOf(myRole ?? 'A');
  const partnerName = nameOf(partnerRole ?? 'B');
  const settings = { href: LINKS.calendarSettings, label: 'Open Google Calendar settings' };
  const create = { href: LINKS.calendarCreate, label: 'Create a calendar' };
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        Do these in Google Calendar on a computer (calendar.google.com). It takes about 20 minutes. Under a calendar's settings, "Share with specific people" sets who can see it.
      </Text>
      <CheckItem checked={!!ticks['create-ours']} onChange={(on) => setTick('create-ours', on)} label={'One of you creates a calendar called "Ours"'} description="Only one of you does this. Tick it once it exists." link={create} />
      <CheckItem checked={!!ticks['share-ours']} onChange={(on) => setTick('share-ours', on)} label={'"Ours" is shared with the other person as "Make changes to events"'} link={settings} />
      <CheckItem checked={!!ticks['create-deadlines']} onChange={(on) => setTick('create-deadlines', on)} label={`Create a calendar called "Deadlines · ${myName}"`} description="The dashboard puts your reminders here." link={create} />
      <CheckItem checked={!!ticks['share-deadlines']} onChange={(on) => setTick('share-deadlines', on)} label={`Share "Deadlines · ${myName}" with ${partnerName} as "Make changes to events"`} description={`So ${partnerName}'s phone can set reminders for you too.`} link={settings} />
      <CheckItem checked={!!ticks['share-primary']} onChange={(on) => setTick('share-primary', on)} label={`Share your main calendar with ${partnerName} as "See all event details"`} description={'Don\'t mark events "Private": the other person then sees only "busy".'} link={settings} />
      <CheckItem checked={!!ticks['share-extras']} onChange={(on) => setTick('share-extras', on)} label={`Share any other calendars of yours (work, gym…) with ${partnerName} as "See all event details"`} description="Tick it even if you have none." link={settings} />
      <CheckItem checked={!!me?.setupChecks.sharesAccepted} onChange={(on) => setCheck('sharesAccepted', on)} label={`Accept ${partnerName}'s share emails`} description={'Open each "has shared a calendar with you" email and tap the link. New shares can take a few hours to work.'} />
      <CheckItem
        checked={!!ticks['notif-deadlines']}
        onChange={(on) => setTick('notif-deadlines', on)}
        label={`Notifications on "Deadlines · ${myName}": pop-up 1 day, pop-up 1 hour, pop-up 0 minutes, email 1 day`}
        description="Settings → your Deadlines calendar → Event notifications."
        link={settings}
      />
      <CheckItem checked={!!ticks['notif-ours']} onChange={(on) => setTick('notif-ours', on)} label={'Notifications on "Ours": your choice (for example pop-up 30 minutes)'} description="Each of you sets your own. It must not be empty." link={settings} />
      <CheckItem checked={!!ticks['notif-partner']} onChange={(on) => setTick('notif-partner', on)} label={`"Deadlines · ${partnerName}": no notifications, and hide it from your list`} description={`Otherwise you'd get ${partnerName}'s reminders too.`} link={settings} />
    </Stack>
  );
}

export function ConnectStep({ onConnected }: { onConnected: () => void }) {
  const google = useGoogleConnect();
  const missing = missingScopes('calendar', google.grantedScopes);
  const connected = google.connected.calendar && missing.length === 0;
  const onConnect = () => {
    // Directly in the tap: opens the Google window.
    void google.connect('calendar').then((r) => { if (r.ok) onConnected(); });
  };
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        Google shows a "Google hasn't verified this app" screen the first time. That's expected: this app is private to the two of you and intentionally unverified. Tap "Advanced", then "Go to" the dashboard, then tick every box.
      </Text>
      {connected ? (
        <Alert color="green" variant="light" title="Google Calendar is connected">
          <List size="sm">{google.grantedScopes.filter((s) => s.startsWith('https://')).map((s) => <List.Item key={s}>{scopeLabel(s)}</List.Item>)}</List>
        </Alert>
      ) : null}
      {google.lastError ? <Alert color="red" variant="light" title="Not connected" role="alert">{google.lastError.message}</Alert> : null}
      {google.connected.calendar && missing.length > 0 ? (
        <Alert color="red" variant="light" title="Some permissions are missing">
          {`Missing: ${missing.map(scopeLabel).join(', ')}. Connect again and tick every box.`}
        </Alert>
      ) : null}
      <Group>
        <Button mih={44} onClick={onConnect} loading={google.pending === 'calendar'} variant={connected ? 'default' : 'filled'}>
          {connected ? 'Connect again' : 'Connect Google Calendar'}
        </Button>
      </Group>
    </Stack>
  );
}

export function isStandalone(): boolean {
  try {
    const nav = navigator as Navigator & { standalone?: boolean };
    return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
  } catch {
    return false;
  }
}

function isIos(): boolean {
  try {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  } catch {
    return false;
  }
}

export function InstallStep({ done, onDone }: { done: boolean; onDone: (on: boolean) => void }) {
  const standalone = isStandalone();
  const ios = isIos();
  return (
    <Stack gap="md">
      {standalone ? (
        <Alert color="green" variant="light" title="You're using the installed app">Nothing to do here.</Alert>
      ) : (
        <>
          <Text size="sm">{ios
            ? 'In Safari, tap the Share button, then "Add to Home Screen".'
            : 'In Chrome, open the ⋮ menu, then "Install app" (or "Add to Home screen").'}</Text>
          <Text size="sm" c="dimmed">
            Then open the dashboard from the home-screen icon and sign in again{ios ? ' (iPhone keeps the installed app separate from Safari)' : ''}. Don't open it from links in chat apps: Google blocks sign-in inside them.
          </Text>
        </>
      )}
      <CheckItem checked={done || standalone} onChange={onDone} label="Installed on my phone's home screen" />
    </Stack>
  );
}
