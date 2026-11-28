/**
 * Agenda list: the default phone view and the accessible view. Days with events and task chips,
 * day headings ("Today · Sat 28 Nov"). Earlier days are behind "Show earlier days".
 */
import { Button, Stack, Text, Title } from '@mantine/core';
import { useMemo, useState, type ReactNode } from 'react';
import type { ISODate, MergedEvent, Task } from '../../domain/types';
import { addDays, formatDayHeading } from '../../domain/time';
import { agendaDays } from './calendarUi';
import { EventRow } from './EventRow';
import { TaskChip } from './TaskChip';
import './calendar.css';

export interface AgendaListProps {
  events: MergedEvent[];
  tasks: Task[];
  timeZone: string;
  today: ISODate;
  /** Last day covered by the fetch window. */
  until: ISODate;
  /** First day covered by the fetch window (for "Show earlier days"). */
  from: ISODate;
  onOpenEvent: (m: MergedEvent) => void;
  /** Rendered when there is nothing from today onwards. */
  empty?: ReactNode;
}

export function AgendaList({ events, tasks, timeZone, today, until, from, onOpenEvent, empty }: AgendaListProps) {
  const [showEarlier, setShowEarlier] = useState(false);
  const days = useMemo(
    () => agendaDays(events, tasks, timeZone, { from: showEarlier ? from : today, to: until }),
    [events, tasks, timeZone, showEarlier, from, today, until],
  );
  const hasEarlier = useMemo(
    () => !showEarlier && agendaDays(events, [], timeZone, { from, to: addDays(today, -1) }).length > 0,
    [showEarlier, events, timeZone, from, today],
  );
  const upcoming = days.filter((d) => d.date >= today);

  return (
    <Stack gap="xs">
      {hasEarlier ? (
        <Button variant="subtle" size="sm" onClick={() => setShowEarlier(true)} mih={44} style={{ alignSelf: 'flex-start' }}>
          Show earlier days
        </Button>
      ) : null}
      {upcoming.length === 0 && !showEarlier ? (empty ?? <Text c="dimmed" size="sm">Nothing coming up.</Text>) : null}
      {days.map((day) => (
        <section key={day.date} className="duo-cal-day" aria-labelledby={`agenda-${day.date}`} style={{ paddingTop: 8 }}>
          <Title order={2} id={`agenda-${day.date}`} fz={13} fw={600} c={day.date === today ? undefined : 'dimmed'} tt="uppercase" lts={0.4} mb={4}>
            {formatDayHeading(day.date, today)}
          </Title>
          <Stack gap={2}>
            {day.items.map((item) =>
              item.kind === 'event' ? (
                <EventRow key={item.key} merged={item.merged} timeZone={timeZone} onOpen={onOpenEvent} continued={item.continued} day={day.date} />
              ) : (
                <TaskChip key={item.key} task={item.task} timeZone={timeZone} />
              ),
            )}
          </Stack>
        </section>
      ))}
    </Stack>
  );
}
