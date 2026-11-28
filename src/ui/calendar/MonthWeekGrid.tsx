/**
 * Read-only month / week grid for desktop, built on @mantine/schedule (no drag-and-drop, no
 * resize, no slot selection). Tapping an event opens the event sheet; tapping a task chip opens the
 * to-do editor; tapping a day selects it (the "+" button then pre-fills that day).
 * Times are shown as wall-clock time in the viewer's zone. Event titles are plain text nodes.
 */
import { Group, Text } from '@mantine/core';
import { Schedule, type ScheduleEventData, type ScheduleViewLevel } from '@mantine/schedule';
import { useMemo } from 'react';
import type { ISODate, MergedEvent, Task } from '../../domain/types';
import { useEditors } from '../../state/editors';
import { useProfiles } from '../../state/useProfiles';
import { toGridItems, type GridItemPayload } from './calendarUi';
import './calendar.css';

export type GridView = 'week' | 'month';

export interface MonthWeekGridProps {
  view: GridView;
  onViewChange: (v: GridView) => void;
  date: ISODate;
  onDateChange: (d: ISODate) => void;
  events: MergedEvent[];
  tasks: Task[];
  timeZone: string;
  onOpenEvent: (m: MergedEvent) => void;
}

const GRID_VIEWS = ['week', 'month'] as const;

/** Hour the week grid starts at: 07:00, or earlier when a timed item starts earlier (never hides one). */
export function weekStartTime(items: { start: string | Date; end: string | Date }[]): string {
  let hour = 7;
  for (const it of items) {
    if (typeof it.start !== 'string' || typeof it.end !== 'string') continue;
    const allDayLike = it.start.endsWith(' 00:00:00') && it.end.endsWith(' 00:00:00');
    if (allDayLike) continue;
    const h = Number(it.start.slice(11, 13));
    if (Number.isFinite(h)) hour = Math.min(hour, h);
  }
  return `${String(hour).padStart(2, '0')}:00:00`;
}

function isPayload(p: unknown): p is GridItemPayload {
  return typeof p === 'object' && p != null && 'kind' in p && 'key' in p;
}

export function MonthWeekGrid({ view, onViewChange, date, onDateChange, events, tasks, timeZone, onOpenEvent }: MonthWeekGridProps) {
  const { openTaskEditor } = useEditors();
  const { initialsOf } = useProfiles();
  const byKey = useMemo(() => new Map(events.map((m) => [m.key, m] as const)), [events]);
  const items = useMemo<ScheduleEventData[]>(
    () => toGridItems(events, tasks, timeZone).map((g) => ({ ...g, variant: 'light' as const, payload: g.payload as unknown as Record<PropertyKey, unknown> })),
    [events, tasks, timeZone],
  );

  const onEventClick = (ev: ScheduleEventData) => {
    const p: unknown = ev.payload;
    if (!isPayload(p)) return;
    if (p.kind === 'task') openTaskEditor({ taskId: p.key });
    else {
      const m = byKey.get(p.key);
      if (m) onOpenEvent(m);
    }
  };

  const renderEventBody = (ev: ScheduleEventData) => {
    const p: unknown = ev.payload;
    const m = isPayload(p) && p.kind === 'event' ? byKey.get(p.key) : undefined;
    const initials = m
      ? [m.event.source === 'ours' ? 'Ours' : null, ...m.people.map(initialsOf)].filter(Boolean).join(' ')
      : '';
    const declined = m?.event.selfResponse === 'declined';
    return (
      <Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
        {initials ? <Text span fz={11} fw={600} style={{ flex: 'none' }}>{initials}</Text> : null}
        <Text span fz={12} truncate td={declined ? 'line-through' : undefined} fs={m?.event.isPrivateHidden ? 'italic' : undefined}>
          {ev.title}
        </Text>
      </Group>
    );
  };

  const onView = (v: ScheduleViewLevel) => {
    if (v === 'week' || v === 'month') onViewChange(v);
  };
  const headerProps = { viewSelectProps: { views: GRID_VIEWS } };

  return (
    <div className="duo-cal-grid">
      <Schedule
        view={view}
        onViewChange={onView}
        date={date}
        onDateChange={(d) => onDateChange(d.slice(0, 10))}
        events={items}
        onEventClick={onEventClick}
        onDayClick={(d) => onDateChange(d.slice(0, 10))}
        renderEventBody={renderEventBody}
        withEventsDragAndDrop={false}
        withEventResize={false}
        withDragSlotSelect={false}
        monthViewProps={{ ...headerProps, maxEventsPerDay: 3, firstDayOfWeek: 1 }}
        weekViewProps={{ ...headerProps, firstDayOfWeek: 1, startTime: weekStartTime(items) }}
        radius="md"
      />
    </div>
  );
}
