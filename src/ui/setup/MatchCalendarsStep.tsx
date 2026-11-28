/**
 * Match calendars by name, with confirmation, plus ticks for extra personal calendars
 * (addendum: work, gym…). Saves my profile (deadlinesCalendarId, primaryCalendarId,
 * extraCalendarIds) and the household's oursCalendarId. OWNER: ui-docs-setup-builder.
 */
import { Alert, Button, Checkbox, Group, Select, Stack, Text } from '@mantine/core';
import { useEffect, useMemo, useState } from 'react';
import type { CalendarListEntry } from '../../services/backend';
import type { Role } from '../../domain/types';
import { useProfiles } from '../../state/useProfiles';
import { useHousehold } from '../../state/useHousehold';
import { useSession } from '../../state/useSession';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useToast } from '../../state/useToast';
import { WaitingForPartnerCard } from '../components/WaitingForPartnerCard';
import { canWrite, matchCalendars } from './calendarMatch';
import { partnerEmailFor } from '../documents/driveFolders';

export interface MatchCalendarsStepProps {
  calendarList: CalendarListEntry[];
  status: 'no-token' | 'loading' | 'ok' | 'error';
  onSaved: () => void;
}

export function matchDone(deadlinesCalendarId: string | null | undefined, oursCalendarId: string | null | undefined): boolean {
  return !!deadlinesCalendarId && !!oursCalendarId;
}

export function MatchCalendarsStep({ calendarList, status, onSaved }: MatchCalendarsStepProps) {
  const { session } = useSession();
  const { me, partner, myRole, partnerRole, nameOf, updateMine } = useProfiles();
  const { household, update: updateHousehold } = useHousehold();
  const google = useGoogleConnect();
  const toast = useToast();
  const partnerName = nameOf(partnerRole ?? 'B');
  const myName = nameOf(myRole ?? 'A');

  const match = useMemo(() => matchCalendars(calendarList, {
    me, partner, household, myEmail: session?.email ?? null, partnerEmail: partnerEmailFor(partnerRole, partner),
  }), [calendarList, me, partner, household, session?.email, partnerRole]);

  const [deadlinesId, setDeadlinesId] = useState<string | null>(null);
  const [oursId, setOursId] = useState<string | null>(null);
  const [extras, setExtras] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const matchKey = `${match.myDeadlines?.id ?? ''}|${match.ours?.id ?? ''}|${match.extraSelected.join(',')}|${calendarList.length}`;
  useEffect(() => {
    setDeadlinesId(match.myDeadlines?.id ?? null);
    setOursId(match.ours?.id ?? null);
    setExtras(match.extraSelected);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- matchKey summarises match
  }, [matchKey]);

  if (status === 'no-token') {
    return (
      <Stack gap="sm">
        <Text size="sm">Connect Google Calendar first (step 3), then the dashboard lists your calendars here.</Text>
        <Group><Button mih={44} onClick={() => { void google.connect('calendar'); }}>Connect Google Calendar</Button></Group>
      </Stack>
    );
  }
  if (status === 'loading') return <Text size="sm" c="dimmed">Reading your calendar list…</Text>;
  if (status === 'error') return <Alert color="red" variant="light" title="Couldn't read your calendars">Check your connection, then tap "Check again" under Health.</Alert>;

  const owned = calendarList.filter((c) => c.accessRole === 'owner' && !c.primary);
  const writable = calendarList.filter((c) => canWrite(c) && !c.primary);
  const opt = (c: CalendarListEntry) => ({ value: c.id, label: c.summary || c.id });
  const extraCandidates = match.extraCandidates.filter((c) => c.id !== deadlinesId && c.id !== oursId);

  async function save() {
    if (!deadlinesId) { toast.error(`Choose your Deadlines calendar. Create "Deadlines · ${myName}" in Google Calendar if it doesn't exist yet.`); return; }
    setSaving(true);
    try {
      await updateMine({
        deadlinesCalendarId: deadlinesId,
        primaryCalendarId: match.myPrimary?.id ?? me?.primaryCalendarId ?? session?.email ?? null,
        extraCalendarIds: extras.filter((id) => id !== deadlinesId && id !== oursId),
      });
      if (oursId && oursId !== household?.oursCalendarId) {
        const entry = calendarList.find((c) => c.id === oursId);
        const owner: Role = entry?.accessRole === 'owner' ? (myRole ?? 'A') : (partnerRole ?? 'B');
        await updateHousehold({ oursCalendarId: oursId, oursCalendarOwner: owner });
      }
      toast.show({ message: 'Calendars saved.', tone: 'success' });
      onSaved();
    } catch (e) {
      toast.error(`Couldn't save: ${e instanceof Error ? e.message : ''}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">These were matched by name. Check them, change any that are wrong, then save.</Text>
      <Select
        label={`Your Deadlines calendar (yours: "Deadlines · ${myName}")`}
        placeholder={owned.length ? 'Choose a calendar' : 'No calendars of yours found'}
        data={owned.map(opt)}
        value={deadlinesId}
        onChange={setDeadlinesId}
        comboboxProps={{ withinPortal: true }}
      />
      <Select
        label='Ours (the shared calendar)'
        placeholder={writable.length ? 'Choose a calendar' : 'Not shared with you yet'}
        data={writable.map(opt)}
        value={oursId}
        onChange={setOursId}
        clearable
        comboboxProps={{ withinPortal: true }}
      />
      <Stack gap={4}>
        <Text size="sm" fw={500}>{`${partnerName}'s calendars`}</Text>
        {!partner?.primaryCalendarId && !partner?.deadlinesCalendarId ? (
          <WaitingForPartnerCard partnerName={partnerName} what={`${partnerName}'s calendars`} />
        ) : (
          <>
            <Text size="sm">{`Main calendar: ${match.partnerPrimary ? `found (${match.partnerPrimary.accessRole})` : 'not shared with you yet'}`}</Text>
            <Text size="sm">{`Deadlines: ${match.partnerDeadlines ? `"${match.partnerDeadlines.summary}" (${match.partnerDeadlines.accessRole})` : 'not shared with you yet'}`}</Text>
          </>
        )}
      </Stack>
      <Stack gap={6}>
        <Text size="sm" fw={500}>Other calendars that count as yours</Text>
        <Text size="xs" c="dimmed">{`Ticked ones show in your view and ${partnerName}'s. Share each with ${partnerName} as "See all event details".`}</Text>
        {extraCandidates.length === 0 ? <Text size="sm" c="dimmed">No other calendars of yours found.</Text> : extraCandidates.map((c) => (
          <Checkbox
            key={c.id}
            label={c.summary || c.id}
            checked={extras.includes(c.id)}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              setExtras((cur) => (on ? [...cur, c.id] : cur.filter((x) => x !== c.id)));
            }}
          />
        ))}
      </Stack>
      <Group><Button mih={44} onClick={() => void save()} loading={saving}>Save these calendars</Button></Group>
    </Stack>
  );
}
