/**
 * Today — route /. OWNER: ui-calendar-builder.
 * - My to-dos: Overdue (red), Due today, Next 7 days — TaskRow shows assignee initials and the
 *   alert-state icon ("Alert not set — tap to fix").
 * - Collapsed "<Partner>'s overdue (n)".
 * - Today's events across both people's calendars and Ours, with owner badges; the inline
 *   "Load calendar" placeholder (connect() inside the tap) until a calendar token exists.
 * - Waiting-for-partner card, loading skeletons, empty states, offline card.
 * Documents surface here only through their renewal to-dos.
 */
import { Anchor, Button, Collapse, Group, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { IconAlertCircle, IconCalendarEvent, IconChevronDown, IconChevronRight, IconCircleCheck } from '@tabler/icons-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { MergedEvent, Task } from '../../domain/types';
import { groupForToday, type TodayGroups } from '../../domain/tasks';
import { dayjs, safeTimeZone, todayISO } from '../../domain/time';
import { useTasks } from '../../state/useTasks';
import { useProfiles } from '../../state/useProfiles';
import { useCalendar } from '../../state/useCalendar';
import { useOnline } from '../../state/useOnline';
import { useEditors } from '../../state/editors';
import { userMessageFor } from '../../services/google/errors';
import { EmptyState } from '../components/EmptyState';
import { ErrorCard } from '../components/ErrorCard';
import { ListSkeleton } from '../components/ListSkeleton';
import { OfflineCard } from '../components/OfflineCard';
import { WaitingForPartnerCard } from '../components/WaitingForPartnerCard';
import { TaskRow } from '../todos/TaskRow';
import { EventRow } from '../calendar/EventRow';
import { LoadCalendarPlaceholder } from '../calendar/LoadCalendarPlaceholder';
import { eventsOnDay } from '../calendar/calendarUi';
import { eventRef, usePendingDeletes } from '../calendar/pendingDeletes';
import { useNow } from '../calendar/useToday';
import { usePendingSync } from '../todos/hooks';
import { v } from '../theme';

/** Today's events come first (the owners use the dashboard instead of the Calendar app); capped. */
const EVENTS_CAP = 4;

function SectionTitle({ children, count, tone, icon }: { children: ReactNode; count?: number; tone?: 'danger'; icon?: ReactNode }) {
  return (
    <Group gap={6} wrap="nowrap" mb={4}>
      {icon}
      <Title order={2} fz={16} c={tone === 'danger' ? v('danger') : undefined}>
        {children}
        {count != null ? <Text span c="dimmed" fz={13} fw={400} ml={6}>{count}</Text> : null}
      </Title>
    </Group>
  );
}

function TaskSection({ title, tasks, tone, pendingFor, icon }: { title: string; tasks: Task[]; tone?: 'danger'; pendingFor: (t: Task) => boolean; icon?: ReactNode }) {
  if (tasks.length === 0) return null;
  return (
    <section aria-label={title}>
      <SectionTitle count={tasks.length} tone={tone} icon={icon}>{title}</SectionTitle>
      <Stack gap={2}>
        {tasks.map((t) => <TaskRow key={t.id} task={t} showList showBreadcrumb pendingSync={pendingFor(t)} />)}
      </Stack>
    </section>
  );
}

export function TodayPage() {
  const { tasks, loading, error, meta } = useTasks();
  const { me, myRole, partner, partnerRole, nameOf, loading: profilesLoading } = useProfiles();
  const online = useOnline();
  const { openTaskEditor, openEventSheet } = useEditors();
  const cal = useCalendar('everything');
  const hidden = usePendingDeletes();
  const now = useNow();
  const zone = safeTimeZone(me?.timeZone ?? cal.timeZone);
  const today = todayISO(zone, now);
  const [partnerOpen, setPartnerOpen] = useState(false);
  const [allEvents, setAllEvents] = useState(false);
  // Per row: only to-dos with an unacknowledged write show "Not synced yet".
  const pendingFor = usePendingSync(meta);

  const grouped = useMemo((): { groups: TodayGroups | null; error: Error | null } => {
    if (!myRole) return { groups: null, error: null };
    try {
      return { groups: groupForToday(tasks, myRole, now), error: null };
    } catch (e) {
      return { groups: null, error: e instanceof Error ? e : new Error(String(e)) };
    }
  }, [tasks, myRole, now]);

  const todaysEvents = useMemo(() => {
    const list = eventsOnDay(cal.events, cal.timeZone, today);
    return hidden.size ? list.filter((m) => !hidden.has(eventRef(m.event.calendarId, m.event.id))) : list;
  }, [cal.events, cal.timeZone, today, hidden]);

  const partnerName = partnerRole ? nameOf(partnerRole) : 'Your partner';
  const partnerWaiting = !profilesLoading && partnerRole != null && (partner == null || partner.deadlinesCalendarId == null);
  const g = grouped.groups;
  const nothingMine = g != null && g.overdue.length + g.dueToday.length + g.next7.length === 0;
  const openEvent = (merged: MergedEvent) => openEventSheet({ mode: 'view', merged });
  const taskError = error ?? grouped.error;

  return (
    <Stack gap="lg">
      <Stack gap={0}>
        <Title order={1}>Today</Title>
        <Text c="dimmed" size="sm">{dayjs.utc(today).format('dddd D MMMM')}</Text>
      </Stack>

      <section aria-label="Today’s events">
        <Group justify="space-between" align="center" wrap="nowrap">
          <SectionTitle icon={<IconCalendarEvent size={18} aria-hidden="true" color={v('text-muted')} />} count={cal.needsToken ? undefined : todaysEvents.length}>
            Today’s events
          </SectionTitle>
          <Anchor component={Link} to="/calendar" size="sm" className="duo-tap-link" px={4}>Open calendar</Anchor>
        </Group>
        {cal.needsToken ? (
          <LoadCalendarPlaceholder compact connect={cal.connect} />
        ) : cal.status === 'error' ? (
          <ErrorCard
            title="Couldn’t load today’s events"
            message={`${cal.error ? userMessageFor(cal.error) : 'Something went wrong.'} Check your connection, then try again.`}
            onRetry={() => void cal.refetch()}
          />
        ) : cal.status === 'loading' || (cal.status === 'idle' && !cal.lastLoadedAt) ? (
          <ListSkeleton rows={2} label="Loading today’s events" />
        ) : todaysEvents.length === 0 ? (
          <Group justify="space-between" wrap="wrap" gap="sm" py="xs">
            <Text size="sm" c="dimmed">No events today.</Text>
            <Button variant="subtle" size="sm" mih={44} onClick={() => openEventSheet({ mode: 'create', defaults: { date: today } })}>Add an event</Button>
          </Group>
        ) : (
          <Stack gap={2}>
            {(allEvents ? todaysEvents : todaysEvents.slice(0, EVENTS_CAP)).map((m) => <EventRow key={m.key} merged={m} timeZone={cal.timeZone} onOpen={openEvent} day={today} />)}
            {todaysEvents.length > EVENTS_CAP ? (
              <Button variant="subtle" size="sm" mih={44} onClick={() => setAllEvents((a) => !a)} style={{ alignSelf: 'flex-start' }}>
                {allEvents ? 'Show fewer' : `Show all ${todaysEvents.length}`}
              </Button>
            ) : null}
          </Stack>
        )}
      </section>

      {!online ? <OfflineCard /> : null}
      {partnerWaiting ? (
        <WaitingForPartnerCard partnerName={partnerName}>
          {`${partnerName} won’t be reminded about to-dos until they finish setup. Everything else works in the meantime.`}
        </WaitingForPartnerCard>
      ) : null}

      <Stack gap="md" aria-busy={loading || undefined}>
        {loading ? (
          <ListSkeleton rows={4} label="Loading to-dos" />
        ) : taskError ? (
          <ErrorCard
            title="Couldn’t load your to-dos"
            message={`${taskError.message || 'Something went wrong.'} Check your connection, then reload the page.`}
            onRetry={() => window.location.reload()}
            retryLabel="Reload"
          />
        ) : g ? (
          <>
            <TaskSection title="Overdue" tasks={g.overdue} tone="danger" pendingFor={pendingFor} icon={<IconAlertCircle size={18} color={v('danger')} aria-hidden="true" />} />
            <TaskSection title="Due today" tasks={g.dueToday} pendingFor={pendingFor} />
            <TaskSection title="Next 7 days" tasks={g.next7} pendingFor={pendingFor} />
            {nothingMine ? (
              <EmptyState
                icon={<IconCircleCheck size={28} />}
                title="Nothing due this week"
                description="To-dos with a due date in the next 7 days show up here."
                action={{ label: 'Add a to-do', onClick: () => openTaskEditor({ defaults: { dueDate: today } }) }}
              />
            ) : null}
            {g.partnerOverdue.length > 0 ? (
              <section aria-label={`${partnerName}'s overdue`}>
                <UnstyledButton
                  onClick={() => setPartnerOpen((o) => !o)}
                  aria-expanded={partnerOpen}
                  aria-controls="partner-overdue"
                  mih={44}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  {partnerOpen ? <IconChevronDown size={16} aria-hidden="true" /> : <IconChevronRight size={16} aria-hidden="true" />}
                  <Text size="sm" fw={500}>{`${partnerName}’s overdue (${g.partnerOverdue.length})`}</Text>
                </UnstyledButton>
                <Collapse expanded={partnerOpen} id="partner-overdue">
                  <Stack gap={2}>
                    {g.partnerOverdue.map((t) => <TaskRow key={t.id} task={t} showList showBreadcrumb pendingSync={pendingFor(t)} />)}
                  </Stack>
                </Collapse>
              </section>
            ) : null}
          </>
        ) : null}
      </Stack>

    </Stack>
  );
}
