/**
 * One merged event as a tappable row: time, title (plain text), owner badges (initials always
 * with colour), location. Declined → struck through and muted. Private → "Private (details hidden)".
 */
import { Box, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import type { ISODate, MergedEvent } from '../../domain/types';
import { PersonBadge, PeopleBadges } from '../components/PersonBadge';
import { useProfiles } from '../../state/useProfiles';
import { personColorVar, v } from '../theme';
import './calendar.css';
import { eventDayInfo, eventTimeLabel, eventTimeParts, eventTitle, isDeclined, ownerBadges } from './calendarUi';

export interface EventRowProps {
  merged: MergedEvent;
  timeZone: string;
  onOpen: (m: MergedEvent) => void;
  /** A later day of a multi-day event: a compact "continues" row. */
  continued?: boolean;
  /** The day this row is listed under: a timed event that began earlier shows "→ 17:00" / "All day" there. */
  day?: ISODate;
}

export function EventRow({ merged, timeZone, onOpen, continued = false, day }: EventRowProps) {
  const { nameOf } = useProfiles();
  const e = merged.event;
  const declined = isDeclined(merged);
  const badges = ownerBadges(merged);
  const fullTime = eventTimeLabel(e, timeZone);
  // Short time in the narrow column; the date range goes on the meta line under the title.
  const parts = eventTimeParts(e, timeZone);
  const info = day ? eventDayInfo(e, day, timeZone) : { startsEarlier: false };
  const later = continued || info.startsEarlier;
  const time = later ? (info.until ? `→ ${info.until}` : 'All day') : parts.time;
  const meta = continued ? 'Continues' : info.startsEarlier ? parts.range ?? 'Continues' : parts.range;
  const title = eventTitle(e);
  const stripe = badges.ours ? personColorVar('ours') : merged.people.length === 1 && merged.people[0] ? personColorVar(merged.people[0]) : v('shared');
  const who = [badges.ours ? 'Ours' : null, ...merged.people.map(nameOf)].filter(Boolean).join(', ');
  const label = `${title}${continued ? ' (continues)' : ''}, ${fullTime}${who ? `, ${who}` : ''}${declined ? ', declined' : ''}${merged.inOurs && !badges.ours ? ', shown in Ours' : ''}`;

  return (
    <UnstyledButton
      onClick={() => onOpen(merged)}
      aria-label={label}
      mih={44}
      w="100%"
      py={6}
      px="sm"
      style={{ borderRadius: 8, display: 'block' }}
      className="duo-cal-row"
    >
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <Box aria-hidden="true" style={{ width: 3, alignSelf: 'stretch', borderRadius: 2, background: stripe, flex: 'none' }} />
        <Text size="sm" c="dimmed" w={88} style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}>{time}</Text>
        <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} wrap="nowrap">
            {e.isPrivateHidden ? <IconLock size={14} aria-hidden="true" color={v('text-muted')} /> : null}
            <Text
              size="sm"
              fw={500}
              lineClamp={2}
              td={declined ? 'line-through' : undefined}
              c={declined || e.isPrivateHidden ? 'dimmed' : undefined}
              fs={e.isPrivateHidden ? 'italic' : undefined}
              className="duo-plain-text"
            >
              {title}
            </Text>
          </Group>
          {meta ? <Text size="xs" c="dimmed">{meta}</Text> : null}
          {!continued && e.location && !e.isPrivateHidden ? (
            <Text size="xs" c="dimmed" lineClamp={1} className="duo-plain-text">{e.location}</Text>
          ) : null}
          {!continued && (declined || (merged.inOurs && !badges.ours)) ? (
            <Text size="xs" c="dimmed">
              {[declined ? 'Declined' : null, merged.inOurs && !badges.ours ? 'Shown in Ours' : null].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </Stack>
        <Group gap={4} wrap="nowrap" style={{ flex: 'none' }} aria-hidden="true">
          {badges.ours ? <PersonBadge who="ours" size="xs" decorative /> : null}
          {badges.people.length > 0 ? <PeopleBadges roles={badges.people} size="xs" /> : null}
        </Group>
      </Group>
    </UnstyledButton>
  );
}
