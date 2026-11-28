/**
 * Calendar — route /calendar. OWNER: ui-calendar-builder.
 * - Filter chips: Ours / <A's name> / <B's name> / Everything (remembered on this device).
 * - Phone: agenda list (also the accessible view). Desktop (≥900px): read-only month / week grid
 *   (plain CSS grid) with an Agenda option.
 * - Dated to-dos appear as task chips; the Deadlines calendars' alert events are never shown.
 * - Needs a calendar token → inline "Load calendar" placeholder (connect() inside the tap).
 * - "+ → Event" pre-fills the selected day (desktop grid) or today.
 */
import { Group, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { IconCalendarOff } from '@tabler/icons-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { CalendarView } from '../../domain/calendarMerge';
import type { ISODate, MergedEvent } from '../../domain/types';
import { useCalendar } from '../../state/useCalendar';
import { useTasks } from '../../state/useTasks';
import { useProfiles } from '../../state/useProfiles';
import { useHousehold } from '../../state/useHousehold';
import { useOnline } from '../../state/useOnline';
import { useEditors, useQuickAddHandler } from '../../state/editors';
import { localDateOf } from '../../domain/time';
import { useIsDesktop } from '../components/ResponsiveSheet';
import { EmptyState } from '../components/EmptyState';
import { ErrorCard } from '../components/ErrorCard';
import { ListSkeleton } from '../components/ListSkeleton';
import { OfflineCard } from '../components/OfflineCard';
import { WaitingForPartnerCard } from '../components/WaitingForPartnerCard';
import { userMessageFor } from '../../services/google/errors';
import { AgendaList } from '../calendar/AgendaList';
import { FilterChips } from '../calendar/FilterChips';
import { LoadCalendarPlaceholder } from '../calendar/LoadCalendarPlaceholder';
import type { GridView } from '../calendar/MonthWeekGrid';
import { readCalendarPrefs, tasksForView, writeCalendarPrefs, type CalendarPrefs } from '../calendar/calendarUi';
import { eventRef, usePendingDeletes } from '../calendar/pendingDeletes';
import { useToday } from '../calendar/useToday';

// Desktop-only grid is loaded on demand so phones never download it.
const MonthWeekGrid = lazy(() => import('../calendar/MonthWeekGrid').then((m) => ({ default: m.MonthWeekGrid })));

export function CalendarPage() {
  const desktop = useIsDesktop();
  const [prefs, setPrefs] = useState<CalendarPrefs>(readCalendarPrefs);
  const updatePrefs = (p: Partial<CalendarPrefs>) => setPrefs((cur) => {
    const next = { ...cur, ...p };
    writeCalendarPrefs(next);
    return next;
  });
  const cal = useCalendar(prefs.view);
  const { tasks } = useTasks();
  const { nameOf, partner, partnerRole } = useProfiles();
  const { household, loading: householdLoading } = useHousehold();
  const online = useOnline();
  const { openEventSheet } = useEditors();
  const hidden = usePendingDeletes();
  const today = useToday(cal.timeZone);
  // The selected day ("+" pre-fills it) and where the grid starts are separate: tapping a day
  // selects it without moving the columns; only Previous / Today / Next move the grid.
  const [selected, setSelected] = useState<ISODate>(today);
  const [anchor, setAnchor] = useState<ISODate>(today);
  useEffect(() => setSelected((s) => (s < today ? today : s)), [today]);

  const layout: CalendarPrefs['layout'] = desktop ? prefs.layout : 'agenda';
  const events = useMemo(
    () => (hidden.size ? cal.events.filter((m) => !hidden.has(eventRef(m.event.calendarId, m.event.id))) : cal.events),
    [cal.events, hidden],
  );
  const chips = useMemo(() => tasksForView(tasks, prefs.view), [tasks, prefs.view]);
  const openEvent = useCallback((merged: MergedEvent) => openEventSheet({ mode: 'view', merged }), [openEventSheet]);

  useQuickAddHandler('event', () => openEventSheet({ mode: 'create', defaults: { date: selected, target: prefs.view === 'ours' ? 'ours' : 'mine' } }));

  const from = localDateOf(cal.window.timeMin, cal.timeZone);
  const until = localDateOf(cal.window.timeMax, cal.timeZone);
  const partnerWaiting = !householdLoading && partnerRole != null && (partner == null || partner.primaryCalendarId == null);
  const oursMissing = prefs.view === 'ours' && !householdLoading && household?.oursCalendarId == null;
  const showSkeleton = cal.status === 'loading' || (cal.status === 'idle' && !cal.lastLoadedAt);
  const failedNames = [...new Set(cal.failures.map((f) => (f.source === 'ours' ? 'Ours' : f.source === 'A' || f.source === 'B' ? `${nameOf(f.source)}’s` : '')).filter(Boolean))];

  const emptyEvents = (
    <EmptyState
      icon={<IconCalendarOff size={28} />}
      title={prefs.view === 'ours' ? 'Nothing in Ours yet' : 'Nothing coming up'}
      description={prefs.view === 'ours'
        ? 'Add an event to Ours, or share one of your own events into Ours.'
        : 'Events from your Google calendars and dated to-dos will show here.'}
      action={{ label: 'Add an event', onClick: () => openEventSheet({ mode: 'create', defaults: { date: today, target: prefs.view === 'ours' ? 'ours' : 'mine' } }) }}
    />
  );

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center" wrap="wrap" gap="sm">
        <Title order={1}>Calendar</Title>
        {desktop ? (
          <SegmentedControl
            aria-label="Calendar layout"
            value={layout}
            onChange={(v) => updatePrefs({ layout: v === 'agenda' || v === 'week' ? v : 'month' })}
            data={[{ value: 'agenda', label: 'Agenda' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]}
          />
        ) : null}
      </Group>
      <FilterChips value={prefs.view} onChange={(view: CalendarView) => updatePrefs({ view })} />

      {!online ? <OfflineCard detail="The calendar needs a connection to refresh. Showing what was already loaded." /> : null}
      {partnerWaiting && partnerRole ? <WaitingForPartnerCard partnerName={nameOf(partnerRole)} what="their calendar" /> : null}
      {oursMissing ? (
        <Text size="sm" c="dimmed">The Ours calendar isn’t set up yet. Events you share into Ours still show here.</Text>
      ) : null}

      {cal.needsToken ? <LoadCalendarPlaceholder connect={cal.connect} /> : null}
      {cal.status === 'error' ? (
        <ErrorCard
          title="Couldn’t load the calendar"
          message={`${cal.error ? userMessageFor(cal.error) : 'Something went wrong.'} Check your connection, then try again.`}
          onRetry={() => void cal.refetch()}
        />
      ) : null}
      {cal.status === 'ready' && failedNames.length > 0 ? (
        <Text size="sm" c="dimmed" role="status">
          {`Couldn’t load ${failedNames.join(' and ')} calendar${failedNames.length > 1 ? 's' : ''} this time. It will retry automatically.`}
        </Text>
      ) : null}

      {showSkeleton ? (
        <ListSkeleton rows={5} label="Loading calendar" />
      ) : layout === 'agenda' ? (
        <AgendaList
          events={cal.needsToken ? [] : events}
          tasks={chips}
          timeZone={cal.timeZone}
          today={today}
          from={from}
          until={until}
          onOpenEvent={openEvent}
          empty={cal.needsToken ? null : emptyEvents}
        />
      ) : (
        <Suspense fallback={<ListSkeleton rows={5} label="Loading calendar grid" />}>
          <MonthWeekGrid
            view={layout as GridView}
            onViewChange={(v) => updatePrefs({ layout: v })}
            anchor={anchor}
            onAnchorChange={setAnchor}
            selected={selected}
            onSelect={setSelected}
            loaded={{ from, until }}
            events={cal.needsToken ? [] : events}
            tasks={chips}
            timeZone={cal.timeZone}
            onOpenEvent={openEvent}
          />
        </Suspense>
      )}
    </Stack>
  );
}
