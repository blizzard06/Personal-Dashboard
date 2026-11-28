/**
 * Event sheet: view / create / share. OWNER: ui-calendar-builder (props are a cross-builder contract).
 * Hosted ONCE by layout/EditorHost; open with useEditors().openEventSheet(request).
 * - view: details as plain text. My own and Ours events: Edit, Show in Ours… (own personal
 *   events), Delete (with Undo). The partner's personal events are read-only with
 *   "Open in Google Calendar". Private events show "Private (details hidden)".
 * - create: title, calendar (<my name> / Ours), date, time or all-day, location, notes.
 * - share: the "Show in Ours" options (ShareSheet).
 * The panels mount only while the sheet is open, so the calendar is not fetched in the background.
 */
import { Alert, Button, Divider, Group, Stack, Text } from '@mantine/core';
import { IconExternalLink, IconPencil, IconShare, IconTrash } from '@tabler/icons-react';
import { useState } from 'react';
import type { CalEvent, MergedEvent, Role } from '../../domain/types';
import type { EventSheetRequest } from '../../state/editors';
import { canEditEvent, effectiveShowOnShared } from '../../domain/calendarMerge';
import { useProfiles } from '../../state/useProfiles';
import { useCalendar } from '../../state/useCalendar';
import { browserTimeZone, dayjs, nowHHmm, todayISO } from '../../domain/time';
import { ResponsiveSheet } from '../components/ResponsiveSheet';
import { PlainText, safeHttpUrl } from '../components/PlainText';
import { PersonBadge, PeopleBadges } from '../components/PersonBadge';
import {
  calendarLabel, defaultEventForm, eventOwner, eventTimeLabel, eventTitle, formFromEvent, isDeclined, isLongTimedEvent,
} from './calendarUi';
import { EventFormPanel } from './EventFormPanel';
import { ShareSheet } from './ShareSheet';
import { useEventActions } from './useEventActions';

export interface EventSheetProps {
  opened: boolean;
  request: EventSheetRequest | null;
  onClose: () => void;
}

type Stage = 'details' | 'edit' | 'share' | 'create';

function initialStage(req: EventSheetRequest | null): Stage {
  if (!req) return 'details';
  return req.mode === 'create' ? 'create' : req.mode === 'share' ? 'share' : 'details';
}

/** True when `me` may edit this event in the dashboard (own or Ours, readable, and not an invitation from someone else). */
export function isEditableBy(m: MergedEvent, me: Role | null): boolean {
  if (!me || !canEditEvent(m, me)) return false;
  return m.event.source === 'ours' || m.event.organizerSelf;
}

export function EventSheet({ opened, request, onClose }: EventSheetProps) {
  // Stage is tied to the request it was chosen for, so a new request starts fresh.
  const [stageFor, setStageFor] = useState<{ req: EventSheetRequest | null; stage: Stage }>({ req: null, stage: 'details' });
  const stage = stageFor.req === request ? stageFor.stage : initialStage(request);
  const setStage = (s: Stage) => setStageFor({ req: request, stage: s });
  const [dirty, setDirty] = useState(false);

  let title: string;
  if (stage === 'create') title = 'New event';
  else if (stage === 'share') title = request?.mode === 'view' ? `Show “${eventTitle(request.merged.event)}” in Ours` : 'Show in Ours';
  else if (stage === 'edit') title = 'Edit event';
  else title = request?.mode === 'view' ? eventTitle(request.merged.event) : 'Event';

  return (
    <ResponsiveSheet
      opened={opened}
      onClose={() => { setDirty(false); onClose(); }}
      title={<Text fw={600} lineClamp={2} className="duo-plain-text">{title}</Text>}
      dirty={opened && dirty && (stage === 'create' || stage === 'edit')}
      discardTitle={stage === 'create' ? 'Discard this event?' : 'Discard your changes to this event?'}
    >
      {opened && request ? <SheetBody request={request} stage={stage} setStage={setStage} onClose={onClose} onDirtyChange={setDirty} /> : null}
    </ResponsiveSheet>
  );
}

/** The copy on my own calendar when there is a readable one (share / edit / delete act on it). */
export function myCopyOf(m: MergedEvent, me: Role | null): CalEvent {
  if (!me || m.event.source === 'ours' || m.event.source === me) return m.event;
  return m.copies?.find((c) => c.source === me && !c.isPrivateHidden) ?? m.event;
}

function SheetBody({ request, stage, setStage, onClose, onDirtyChange }: { request: EventSheetRequest; stage: Stage; setStage: (s: Stage) => void; onClose: () => void; onDirtyChange: (d: boolean) => void }) {
  const { timeZone, merged: allMerged } = useCalendar();
  const { myRole } = useProfiles();
  if (request.mode === 'create') {
    const zone = timeZone || browserTimeZone();
    const d = request.defaults ?? {};
    const initial = defaultEventForm({ date: d.date ?? todayISO(zone), time: d.time, allDay: d.allDay, target: d.target, nowTime: d.date ? undefined : nowHHmm(zone) });
    return <EventFormPanel initial={initial} onDone={onClose} onCancel={onClose} onDirtyChange={onDirtyChange} />;
  }
  const event: CalEvent = request.mode === 'view' ? myCopyOf(request.merged, myRole) : request.event;
  // Shown-in-Ours: MY copy's effective flag (the merged row knows the series flag), else the
  // instance flag. A flag on the partner's copy is theirs to undo, not mine.
  const merged = request.mode === 'view' ? request.merged : allMerged.find((m) => (m.copies ?? [m.event]).some((c) => c.calendarId === event.calendarId && c.id === event.id));
  const shownInOurs = merged
    ? merged.event.source !== 'ours' && (merged.flaggedBy ? myRole != null && merged.flaggedBy.includes(myRole) : merged.inOurs)
    : effectiveShowOnShared(event, undefined);

  if (stage === 'share') {
    return (
      <ShareSheet
        event={event}
        shownInOurs={shownInOurs}
        onDone={onClose}
        onCancel={() => (request.mode === 'view' ? setStage('details') : onClose())}
      />
    );
  }
  if (stage === 'edit' && request.mode === 'view') {
    return <EventFormPanel initial={formFromEvent(event, timeZone)} editing={event} onDone={onClose} onCancel={() => setStage('details')} onDirtyChange={onDirtyChange} />;
  }
  if (request.mode !== 'view') return null;
  const mineMerged = event === request.merged.event ? request.merged : { ...request.merged, event };
  return <EventDetails merged={mineMerged} timeZone={timeZone} shownInOurs={shownInOurs} onEdit={() => setStage('edit')} onShare={() => setStage('share')} onClose={onClose} />;
}

interface EventDetailsProps {
  merged: MergedEvent;
  timeZone: string;
  shownInOurs: boolean;
  onEdit: () => void;
  onShare: () => void;
  onClose: () => void;
}

function EventDetails({ merged, timeZone, shownInOurs, onEdit, onShare, onClose }: EventDetailsProps) {
  const { nameOf, myRole, partnerRole } = useProfiles();
  const actions = useEventActions();
  const e = merged.event;
  const owner = eventOwner(e);
  const editable = isEditableBy(merged, myRole);
  const longTimed = isLongTimedEvent(e, timeZone);
  const mineToShare = owner != null && owner === myRole && !e.isPrivateHidden;
  const partner = partnerRole ? nameOf(partnerRole) : 'your partner';
  const link = e.htmlLink ? safeHttpUrl(e.htmlLink) : null;
  const dateLabel = e.allDay && e.start.date
    ? dayjs.utc(e.start.date).format('dddd D MMMM YYYY')
    : e.start.dateTime ? dayjs(e.start.dateTime).tz(timeZone).format('dddd D MMMM YYYY') : '';

  const onDelete = () => {
    // Called in the tap: the delete runs when the Undo window closes (token gesture started now if needed).
    void actions.remove(merged, eventTitle(e));
    onClose();
  };

  return (
    <Stack gap="md">
      <Stack gap={4}>
        <Text size="sm">{dateLabel}</Text>
        <Text size="sm" c="dimmed">{eventTimeLabel(e, timeZone)}</Text>
      </Stack>

      <Group gap="xs" wrap="wrap">
        {e.source === 'ours' ? <PersonBadge who="ours" size="sm" decorative /> : null}
        {merged.people.length > 0 ? <PeopleBadges roles={merged.people} size="sm" /> : null}
        <Text size="sm" c="dimmed">
          {calendarLabel(e.source, nameOf)}
          {merged.people.length > 1 ? ` · on both of your calendars` : ''}
          {shownInOurs ? ' · Shown in Ours' : ''}
          {!shownInOurs && e.source !== 'ours' && merged.flaggedBy?.some((r) => r !== myRole) ? ` · Shown in Ours by ${partner}` : ''}
        </Text>
      </Group>

      {isDeclined(merged) ? <Text size="sm" c="dimmed">Declined</Text> : null}

      {e.isPrivateHidden ? (
        <Text size="sm" c="dimmed" fs="italic">Private (details hidden). Only the person whose calendar it’s on can see the details.</Text>
      ) : (
        <>
          {e.location ? (
            <Stack gap={2}>
              <Text size="xs" c="dimmed" fw={500}>Location</Text>
              <PlainText text={e.location} size="sm" />
            </Stack>
          ) : null}
          {e.description ? (
            <Stack gap={2}>
              <Text size="xs" c="dimmed" fw={500}>Notes</Text>
              <PlainText text={e.description} size="sm" />
            </Stack>
          ) : null}
        </>
      )}

      {!editable && owner != null && owner !== myRole ? (
        <Alert variant="light" color="gray" p="sm">
          {`This is ${nameOf(owner)}’s event. You can see it here, but only ${nameOf(owner)} can change it.`}
        </Alert>
      ) : null}
      {!editable && owner === myRole && !e.isPrivateHidden && !e.organizerSelf ? (
        <Text size="xs" c="dimmed">You were invited to this event, so change it in Google Calendar.</Text>
      ) : null}
      {editable && longTimed ? (
        <Text size="xs" c="dimmed">This event lasts several days. Change it in Google Calendar.</Text>
      ) : null}
      {e.recurringEventId ? (
        <Text size="xs" c="dimmed">This is a repeating event. To change every event in the series, open it in Google Calendar.</Text>
      ) : null}

      <Divider />
      <Stack gap="xs">
        {editable && !longTimed ? (
          <Button variant="default" leftSection={<IconPencil size={18} />} onClick={onEdit} mih={44} justify="flex-start">
            {e.recurringEventId ? 'Edit this event' : 'Edit event'}
          </Button>
        ) : null}
        {mineToShare ? (
          <Button variant="light" leftSection={<IconShare size={18} />} onClick={onShare} mih={44} justify="flex-start">
            {shownInOurs ? 'Stop showing in Ours…' : 'Show in Ours…'}
          </Button>
        ) : null}
        {link && !e.isPrivateHidden ? (
          <Button
            component="a"
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            variant="default"
            leftSection={<IconExternalLink size={18} />}
            mih={44}
            justify="flex-start"
          >
            Open in Google Calendar
          </Button>
        ) : null}
        {editable ? (
          <Button variant="subtle" color="red" leftSection={<IconTrash size={18} />} onClick={onDelete} mih={44} justify="flex-start">
            {e.recurringEventId ? 'Delete this event' : 'Delete event'}
          </Button>
        ) : null}
      </Stack>
    </Stack>
  );
}
