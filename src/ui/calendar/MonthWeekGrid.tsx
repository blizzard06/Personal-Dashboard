/**
 * Read-only week / month grid for desktop: a plain CSS grid over the already-expanded events
 * (Google expands recurrences with singleEvents=true; no recurrence library). No drag-and-drop.
 * - Week: 7 days starting at the anchor (today by default), today's column highlighted. Each day
 *   lists all-day items, then timed events and to-dos together by time, titles on up to 2 lines.
 *   A timed event that runs over several days is on each of them ("→ 17:00" on its last day).
 * - Month: Monday-start weeks, rows grow with content (min 88 px), today's date in an accent pill,
 *   3 items per day then "+N more" (opens that week).
 * - Every item shows the people's badges (initials in their colour); events are tinted with the
 *   person colour and a solid left bar, so they stand out in dark mode too. To-do chips carry the
 *   category breadcrumb and the due time in the viewer's zone.
 * Event titles are plain text nodes. Tapping an event opens the event sheet, a to-do its editor,
 * a day heading selects that day (the "+" button then pre-fills it) without moving the columns:
 * only Previous / Today / Next move the anchor. Days outside the fetched window say so.
 */
import { ActionIcon, Button, Group, Text, UnstyledButton } from '@mantine/core';
import { IconChevronLeft, IconChevronRight, IconLock, IconSquareCheck } from '@tabler/icons-react';
import { useMemo } from 'react';
import type { ISODate, MergedEvent, Task } from '../../domain/types';
import { dayjs, todayISO } from '../../domain/time';
import { useEditors } from '../../state/editors';
import { useCategories } from '../../state/useCategories';
import { useProfiles } from '../../state/useProfiles';
import { PersonBadge } from '../components/PersonBadge';
import { personColorVar, v } from '../theme';
import {
  agendaDays, eventTimeLabel, eventTimeOnDay, eventTitle, gridDates, gridRangeLabel, gridStep, isDeclined, ownerBadges, taskWhen,
  type AgendaItem, type GridView,
} from './calendarUi';
import './calendar.css';

export type { GridView } from './calendarUi';

export interface MonthWeekGridProps {
  view: GridView;
  onViewChange: (v: GridView) => void;
  /** Where the grid starts (week: first column; month: any day of the month). */
  anchor: ISODate;
  onAnchorChange: (d: ISODate) => void;
  /** The selected day ("+" pre-fills it). */
  selected: ISODate;
  onSelect: (d: ISODate) => void;
  events: MergedEvent[];
  tasks: Task[];
  timeZone: string;
  onOpenEvent: (m: MergedEvent) => void;
  /** First and last day the calendar fetch covers (events outside aren't loaded). */
  loaded?: { from: ISODate; until: ISODate };
}

const MONTH_ITEMS = 3;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function eventColour(m: MergedEvent): string {
  const b = ownerBadges(m);
  if (b.ours || m.people.length !== 1 || !m.people[0]) return personColorVar('ours');
  return personColorVar(m.people[0]);
}

export function MonthWeekGrid({
  view, onViewChange, anchor, onAnchorChange, selected, onSelect, events, tasks, timeZone, onOpenEvent, loaded,
}: MonthWeekGridProps) {
  const today = todayISO(timeZone);
  const dates = useMemo(() => gridDates(view, anchor), [view, anchor]);
  const first = dates[0] ?? anchor;
  const last = dates[dates.length - 1] ?? anchor;
  const byDate = useMemo(
    () => new Map(agendaDays(events, tasks, timeZone, { from: first, to: last }).map((d) => [d.date, d.items] as const)),
    [events, tasks, timeZone, first, last],
  );
  const label = gridRangeLabel(view, dates);
  const month = anchor.slice(0, 7);
  const notLoaded = [
    loaded && first < loaded.from ? `before ${dayjs.utc(loaded.from).format('D MMM')}` : null,
    loaded && last > loaded.until ? `after ${dayjs.utc(loaded.until).format('D MMM YYYY')}` : null,
  ].filter(Boolean);
  const isUnloaded = (d: ISODate) => loaded != null && (d < loaded.from || d > loaded.until);

  return (
    <div className={`duo-grid duo-grid-${view}`}>
      <Group justify="space-between" mb="xs" wrap="nowrap">
        <Text component="h2" fz={16} fw={600} aria-live="polite">{label}</Text>
        <Group gap={4} wrap="nowrap">
          <ActionIcon variant="subtle" color="gray" size={44} aria-label={view === 'week' ? 'Previous week' : 'Previous month'} onClick={() => onAnchorChange(gridStep(view, anchor, -1))}>
            <IconChevronLeft size={18} />
          </ActionIcon>
          <Button variant="default" mih={44} onClick={() => { onAnchorChange(today); onSelect(today); }}>Today</Button>
          <ActionIcon variant="subtle" color="gray" size={44} aria-label={view === 'week' ? 'Next week' : 'Next month'} onClick={() => onAnchorChange(gridStep(view, anchor, 1))}>
            <IconChevronRight size={18} />
          </ActionIcon>
        </Group>
      </Group>
      {notLoaded.length > 0 ? (
        <Text size="sm" c="dimmed" mb="xs" role="status">{`Events ${notLoaded.join(' and ')} aren't loaded. To-dos still show.`}</Text>
      ) : null}

      {view === 'month' ? (
        <div className="duo-grid-head" aria-hidden="true">
          {WEEKDAYS.map((d) => <Text key={d} size="xs" c="dimmed" fw={600} ta="center">{d}</Text>)}
        </div>
      ) : null}
      <div className="duo-grid-body">
        {dates.map((d) => {
          const items = byDate.get(d) ?? [];
          const isToday = d === today;
          const outside = view === 'month' && d.slice(0, 7) !== month;
          const shown = view === 'month' ? items.slice(0, MONTH_ITEMS) : items;
          const more = items.length - shown.length;
          const heading = view === 'week' ? dayjs.utc(d).format('ddd D') : dayjs.utc(d).format('D');
          return (
            <section
              key={d}
              className="duo-grid-day"
              data-today={isToday || undefined}
              data-outside={outside || undefined}
              data-selected={d === selected || undefined}
              data-unloaded={isUnloaded(d) || undefined}
              aria-label={`${dayjs.utc(d).format('dddd D MMMM')}${isToday ? ', today' : ''}`}
            >
              <UnstyledButton
                className="duo-grid-dayhead"
                onClick={() => onSelect(d)}
                aria-label={`Select ${dayjs.utc(d).format('dddd D MMMM')}`}
                aria-pressed={d === selected}
              >
                <span className="duo-grid-daynum" data-today={isToday || undefined}>{heading}</span>
              </UnstyledButton>
              <div className="duo-grid-items">
                {shown.map((item) => (
                  <GridEntry key={item.key} item={item} timeZone={timeZone} compact={view === 'month'} onOpenEvent={onOpenEvent} />
                ))}
                {more > 0 ? (
                  <UnstyledButton
                    className="duo-grid-more"
                    onClick={() => { onAnchorChange(d); onSelect(d); onViewChange('week'); }}
                    aria-label={`${more} more on ${dayjs.utc(d).format('dddd D MMMM')}`}
                  >
                    {`+${more} more`}
                  </UnstyledButton>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function GridEntry({ item, timeZone, compact, onOpenEvent }: { item: AgendaItem; timeZone: string; compact: boolean; onOpenEvent: (m: MergedEvent) => void }) {
  const { openTaskEditor } = useEditors();
  const { breadcrumbFor } = useCategories();
  const { nameOf } = useProfiles();

  if (item.kind === 'task') {
    const t = item.task;
    const crumb = t.categoryId ? breadcrumbFor(t.categoryId) : '';
    const when = taskWhen(t, timeZone);
    const who = t.assignees.map(nameOf).join(' and ');
    return (
      <UnstyledButton
        className="duo-grid-item duo-grid-task"
        onClick={() => openTaskEditor({ taskId: t.id })}
        aria-label={`To-do: ${t.title}${when?.time ? `, due ${when.time}` : ''}${who ? `, for ${who}` : ''}${crumb ? `, ${crumb}` : ''}`}
      >
        {compact ? (
          <span className="duo-grid-line" aria-hidden="true">
            <IconSquareCheck size={14} color={v('text-muted')} style={{ flex: 'none' }} />
            {when?.time ? <span className="duo-grid-time">{when.time}</span> : null}
            <span className="duo-grid-title" data-lines={1}>{t.title}</span>
          </span>
        ) : (
          <>
            {/* Week: time + people on top, the title gets the full column width (2 lines). */}
            <span className="duo-grid-line" aria-hidden="true">
              <IconSquareCheck size={14} color={v('text-muted')} style={{ flex: 'none' }} />
              <span className="duo-grid-time" style={{ flex: 1 }}>{when?.time ?? 'To-do'}</span>
              <span className="duo-grid-badges">{t.assignees.map((r) => <PersonBadge key={r} who={r} size="xs" decorative />)}</span>
            </span>
            <span className="duo-grid-title" data-lines={2} aria-hidden="true">{t.title}</span>
          </>
        )}
        {crumb ? <span className="duo-grid-crumb" aria-hidden="true">{crumb}</span> : null}
      </UnstyledButton>
    );
  }

  const m = item.merged;
  const e = m.event;
  const badges = ownerBadges(m);
  const declined = isDeclined(m);
  const title = eventTitle(e);
  const time = eventTimeOnDay(item, timeZone);
  const who = [badges.ours ? 'Ours' : null, ...m.people.map(nameOf)].filter(Boolean).join(', ');
  return (
    <UnstyledButton
      className="duo-grid-item duo-grid-event"
      style={{ ['--duo-item-colour' as string]: eventColour(m) }}
      data-declined={declined || undefined}
      onClick={() => onOpenEvent(m)}
      aria-label={`${title}, ${eventTimeLabel(e, timeZone)}${who ? `, ${who}` : ''}${declined ? ', declined' : ''}`}
    >
      {compact ? (
        <span className="duo-grid-line" aria-hidden="true">
          {time ? <span className="duo-grid-time">{time}</span> : null}
          <span className="duo-grid-title duo-plain-text" data-lines={1} data-private={e.isPrivateHidden || undefined}>{title}</span>
        </span>
      ) : (
        <>
          <span className="duo-grid-line" aria-hidden="true">
            {e.isPrivateHidden ? <IconLock size={12} style={{ flex: 'none', marginTop: 2 }} /> : null}
            <span className="duo-grid-time" style={{ flex: 1 }}>{time ?? 'All day'}</span>
            <span className="duo-grid-badges">
              {badges.ours ? <PersonBadge who="ours" size="xs" decorative /> : null}
              {badges.people.map((r) => <PersonBadge key={r} who={r} size="xs" decorative />)}
            </span>
          </span>
          <span className="duo-grid-title duo-plain-text" data-lines={2} data-private={e.isPrivateHidden || undefined} aria-hidden="true">{title}</span>
        </>
      )}
    </UnstyledButton>
  );
}
