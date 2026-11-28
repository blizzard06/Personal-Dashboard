/**
 * To-dos — route /todos. OWNER: ui-todos-builder.
 * Segmented control <my name> / <partner's name> / Ours; smart filters (Assigned to me, Overdue,
 * Upcoming, No date); open to-dos grouped by category then sub-category under collapsible
 * headers; "Show completed" (last 30 days). The partner's personal list is read-only except
 * ticking. Deep links: ?task=<id> opens that task's editor, ?category=<id> filters (sidebar tree).
 * "+" → To-do pre-fills the current list and category (useQuickAddHandler).
 */
import { Button, Chip, Collapse, Group, SegmentedControl, Stack, Switch, Text, Title, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconPlus, IconSettings, IconX } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode, Fragment } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ListId, Task } from '../../domain/types';
import { SMART_FILTER_LABELS, smartFilter, type SmartFilter } from '../../domain/tasks';
import { useTasks } from '../../state/useTasks';
import { useProfiles } from '../../state/useProfiles';
import { useCategories } from '../../state/useCategories';
import { useOnline } from '../../state/useOnline';
import { useToast } from '../../state/useToast';
import { useEditors, useQuickAddHandler, type TaskEditorDefaults } from '../../state/editors';
import { EmptyState } from '../components/EmptyState';
import { ErrorCard } from '../components/ErrorCard';
import { ListSkeleton } from '../components/ListSkeleton';
import { OfflineCard } from '../components/OfflineCard';
import { WaitingForPartnerCard } from '../components/WaitingForPartnerCard';
import { useIsDesktop } from '../components/ResponsiveSheet';
import { TaskRow } from '../todos/TaskRow';
import { CategoryManager } from '../todos/CategoryManager';
import { useNow, usePendingSync } from '../todos/hooks';
import { readCollapsed, readListPref, readShowCompleted, writeCollapsed, writeListPref, writeShowCompleted } from '../todos/prefs';
import { categoryFilterIds, groupTasksByCategory, listLabel, recentlyCompleted, type TaskGroup } from '../todos/todoModel';
import { v } from '../theme';

const FILTERS: SmartFilter[] = ['assignedToMe', 'overdue', 'upcoming', 'noDate'];

function GroupHeader({ expanded, onToggle, children, count, level }: { expanded: boolean; onToggle: () => void; children: ReactNode; count: number; level: 1 | 2 }) {
  const Icon = expanded ? IconChevronDown : IconChevronRight;
  return (
    <UnstyledButton
      onClick={onToggle}
      aria-expanded={expanded}
      mih={44}
      pl={level === 1 ? 4 : 20}
      pr={8}
      style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', borderRadius: 6 }}
    >
      <Icon size={16} stroke={1.8} aria-hidden="true" style={{ color: v('text-muted'), flex: 'none' }} />
      <Text component="span" fw={level === 1 ? 600 : 500} fz={level === 1 ? 16 : 14} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {children}
      </Text>
      <Text component="span" c="dimmed" fz={13} ml={2}>{count}</Text>
    </UnstyledButton>
  );
}

function catLabel(c: { name: string; emoji: string | null; archivedAt: string | null }): string {
  return `${c.emoji ? `${c.emoji} ` : ''}${c.name}${c.archivedAt ? ' (archived)' : ''}`;
}

export function TodosPage() {
  const { myRole, partnerRole, partner, nameOf } = useProfiles();
  const { tasks, meta, loading, error, byId } = useTasks();
  const { categories, byId: catById, breadcrumbFor, loading: catLoading } = useCategories();
  const online = useOnline();
  const toast = useToast();
  const desktop = useIsDesktop();
  const { openTaskEditor } = useEditors();
  const [params, setParams] = useSearchParams();
  const now = useNow();
  const pendingFor = usePendingSync(meta);

  const [list, setListState] = useState<ListId>(() => readListPref() ?? myRole ?? 'ours');
  const [filter, setFilter] = useState<SmartFilter | null>(null);
  const [showCompleted, setShowCompletedState] = useState(readShowCompleted);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(readCollapsed()));
  const [managerOpen, setManagerOpen] = useState(false);

  const setList = useCallback((l: ListId) => {
    setListState(l);
    writeListPref(l);
    // "Assigned to me" only means something on Ours (a personal list is all the owner's).
    if (l !== 'ours') setFilter((f) => (f === 'assignedToMe' ? null : f));
  }, []);
  const setShowCompleted = (on: boolean) => {
    setShowCompletedState(on);
    writeShowCompleted(on);
  };
  const toggleCollapsed = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeCollapsed([...next]);
      return next;
    });
  };

  // ?task=<id> deep link (alert event descriptions link here): open its editor once loaded.
  const taskParam = params.get('task');
  useEffect(() => {
    if (!taskParam || loading) return;
    const t = byId(taskParam);
    if (t) {
      setList(t.list);
      openTaskEditor({ taskId: t.id });
    } else {
      toast.show({ message: 'That to-do was deleted or no longer exists.', tone: 'warning' });
    }
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.delete('task');
      return next;
    }, { replace: true });
  }, [taskParam, loading, byId, openTaskEditor, setParams, setList, toast]);

  // ?category=<id> (sidebar tree). Unknown ids are dropped once categories have loaded.
  const categoryParam = params.get('category');
  const activeCategory = categoryParam ? catById.get(categoryParam) ?? null : null;
  const clearCategory = useCallback(() => {
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.delete('category');
      return next;
    }, { replace: true });
  }, [setParams]);
  useEffect(() => {
    if (categoryParam && !catLoading && !activeCategory) clearCategory();
  }, [categoryParam, catLoading, activeCategory, clearCategory]);

  const isPartnerList = partnerRole != null && list === partnerRole;
  const quickAddDefaults = useMemo((): Partial<TaskEditorDefaults> => ({
    list: isPartnerList ? 'ours' : list,
    assignees: isPartnerList && partnerRole ? [partnerRole] : undefined,
    categoryId: activeCategory?.id ?? null,
  }), [isPartnerList, list, partnerRole, activeCategory?.id]);
  const addTask = useCallback(() => openTaskEditor({ defaults: quickAddDefaults }), [openTaskEditor, quickAddDefaults]);
  useQuickAddHandler('task', addTask);

  const view = useMemo(() => {
    if (!myRole) return null;
    const catIds = activeCategory ? categoryFilterIds(categories, activeCategory.id) : null;
    const inCategory = (t: Task) => catIds == null || (t.categoryId != null && catIds.has(t.categoryId));
    const scoped = (l: ListId) => tasks.filter((t) => t.deletedAt == null && t.list === l && inCategory(t));
    const pick = (ts: Task[]) => (filter ? smartFilter(ts, filter, myRole, now) : ts.filter((t) => t.status === 'open'));

    const inList = scoped(list);
    const open = pick(inList);
    const filterCounts = Object.fromEntries(FILTERS.map((f) => [f, smartFilter(inList, f, myRole, now).length])) as Record<SmartFilter, number>;
    const completedPool = filter === 'assignedToMe' ? inList.filter((t) => t.assignees.includes(myRole)) : inList;
    const completed = showCompleted && (filter == null || filter === 'assignedToMe') ? recentlyCompleted(completedPool, now) : [];
    const lists: ListId[] = [myRole, myRole === 'A' ? 'B' : 'A', 'ours'];
    const elsewhere = lists
      .filter((l) => l !== list)
      .map((l) => ({ list: l, count: pick(scoped(l)).length }))
      .filter((x) => x.count > 0);
    return {
      groups: groupTasksByCategory(open, categories, now),
      openCount: open.length,
      listOpenCount: inList.filter((t) => t.status === 'open').length,
      listDoneCount: inList.filter((t) => t.status === 'done').length,
      filterCounts,
      completed,
      elsewhere,
    };
  }, [myRole, activeCategory, categories, tasks, filter, now, list, showCompleted]);

  if (!myRole || !partnerRole || !view) return <ListSkeleton label="Loading to-dos" />;

  const listName = (l: ListId) => (l === 'ours' ? 'Ours' : nameOf(l));
  const filtered = filter != null || activeCategory != null;
  const partnerName = nameOf(partnerRole);

  const renderGroup = (g: TaskGroup) => {
    const key = `cat:${g.key}`;
    // No direct to-dos: skip the parent-only header; each sub-category gets ONE header "💰 Money › Bills".
    if (g.tasks.length === 0 && g.category && g.children.length > 0) {
      const parent = g.category;
      return (
        <Fragment key={g.key}>
          {g.children.map((sub) => {
            const subKey = `cat:${sub.key}`;
            const subExpanded = !collapsed.has(subKey);
            return (
              <section key={sub.key} aria-label={breadcrumbFor(sub.category.id)}>
                <GroupHeader level={1} expanded={subExpanded} onToggle={() => toggleCollapsed(subKey)} count={sub.tasks.length}>
                  {`${catLabel(parent)} › ${sub.category.emoji ? `${sub.category.emoji} ` : ''}${sub.category.name}`}
                </GroupHeader>
                <Collapse expanded={subExpanded}>
                  <Stack gap={0}>
                    {sub.tasks.map((t) => <TaskRow key={t.id} task={t} showBreadcrumb={false} pendingSync={pendingFor(t)} />)}
                  </Stack>
                </Collapse>
              </section>
            );
          })}
        </Fragment>
      );
    }
    const expanded = !collapsed.has(key);
    const title = g.category ? catLabel(g.category) : 'Uncategorised';
    return (
      <section key={g.key} aria-label={g.category ? breadcrumbFor(g.category.id) : 'Uncategorised'}>
        <GroupHeader level={1} expanded={expanded} onToggle={() => toggleCollapsed(key)} count={g.total}>{title}</GroupHeader>
        <Collapse expanded={expanded}>
          <Stack gap={0}>
            {g.tasks.map((t) => <TaskRow key={t.id} task={t} showBreadcrumb={false} pendingSync={pendingFor(t)} />)}
            {g.children.map((sub) => {
              const subKey = `cat:${sub.key}`;
              const subExpanded = !collapsed.has(subKey);
              return (
                <div key={sub.key} role="group" aria-label={breadcrumbFor(sub.category.id)}>
                  <GroupHeader level={2} expanded={subExpanded} onToggle={() => toggleCollapsed(subKey)} count={sub.tasks.length}>
                    <Text span c="dimmed" fz="inherit" fw={400}>{g.category ? `${g.category.name} › ` : ''}</Text>
                    {catLabel(sub.category)}
                  </GroupHeader>
                  <Collapse expanded={subExpanded}>
                    <Stack gap={0} pl={16}>
                      {sub.tasks.map((t) => <TaskRow key={t.id} task={t} showBreadcrumb={false} pendingSync={pendingFor(t)} />)}
                    </Stack>
                  </Collapse>
                </div>
              );
            })}
          </Stack>
        </Collapse>
      </section>
    );
  };

  const emptyState = () => {
    if (filtered) {
      return (
        <EmptyState
          title="No to-dos match"
          description={view.elsewhere.length > 0 ? undefined : 'Try another filter, or clear them to see everything on this list.'}
          action={{ label: 'Clear filters', onClick: () => { setFilter(null); clearCategory(); } }}
        />
      );
    }
    if (view.listDoneCount > 0) {
      return <EmptyState title="Nothing left to do here" description={showCompleted ? undefined : 'Turn on Show completed to see what was done.'} />;
    }
    if (isPartnerList) {
      return (
        <EmptyState
          title={`Nothing on ${partnerName}'s list`}
          description={`To give ${partnerName} something to do, add it to Ours and assign it to ${partnerName}.`}
          action={{ label: `Add to Ours for ${partnerName}`, onClick: addTask }}
        />
      );
    }
    if (list === 'ours') {
      return <EmptyState title="Nothing in Ours yet" description="Shared to-dos for both of you go here." action={{ label: 'Add a to-do', onClick: addTask }} />;
    }
    return <EmptyState title="Nothing on your list" description="Add something you need to do." action={{ label: 'Add a to-do', onClick: addTask }} />;
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <Title order={1}>To-dos</Title>
        <Group gap="xs" wrap="nowrap">
          <Button variant="subtle" color="gray" leftSection={<IconSettings size={16} />} onClick={() => setManagerOpen(true)} mih={44}>
            Categories
          </Button>
          {desktop ? <Button leftSection={<IconPlus size={16} />} onClick={addTask} mih={44}>Add to-do</Button> : null}
        </Group>
      </Group>

      <SegmentedControl
        aria-label="Which list"
        value={list}
        onChange={(val) => setList(val === 'A' || val === 'B' ? val : 'ours')}
        data={[
          { value: myRole, label: nameOf(myRole) },
          { value: partnerRole, label: partnerName },
          { value: 'ours', label: 'Ours' },
        ]}
        fullWidth
        size="md"
      />

      <Group gap="xs" wrap={desktop ? 'wrap' : 'nowrap'} role="group" aria-label="Filters" style={desktop ? undefined : { overflowX: 'auto', marginInline: -16, paddingInline: 16, scrollbarWidth: 'none' }}>
        {FILTERS.filter((f) => f !== 'assignedToMe' || list === 'ours').map((f) => (
          <Chip
            key={f}
            checked={filter === f}
            onChange={() => setFilter((cur) => (cur === f ? null : f))}
            variant="outline"
            size="md"
            styles={{ label: { height: 44, whiteSpace: 'nowrap' } }}
          >
            {f === 'assignedToMe' ? `Assigned to ${nameOf(myRole)}` : SMART_FILTER_LABELS[f]}
            {view.filterCounts[f] > 0 ? <Text span c="dimmed" fz={13} ml={6}>{view.filterCounts[f]}</Text> : null}
          </Chip>
        ))}
      </Group>

      {activeCategory ? (
        <Group gap="xs">
          <Text size="sm" c="dimmed">Category:</Text>
          <Button
            variant="light"
            size="compact-md"
            rightSection={<IconX size={14} aria-hidden="true" />}
            onClick={clearCategory}
            aria-label={`Remove category filter ${breadcrumbFor(activeCategory.id)}`}
          >
            {breadcrumbFor(activeCategory.id)}
          </Button>
        </Group>
      ) : null}

      {!online ? <OfflineCard /> : null}

      {isPartnerList ? (
        partner == null ? (
          <WaitingForPartnerCard partnerName={partnerName}>
            {partnerName} hasn't signed in yet. Their list will appear here once they do.
          </WaitingForPartnerCard>
        ) : (
          <Text size="sm" c="dimmed">
            {partnerName}'s list. You can tick things off; only {partnerName} can change them.
          </Text>
        )
      ) : null}
      {list === 'ours' && partner?.deadlinesCalendarId == null && !loading ? (
        <WaitingForPartnerCard partnerName={partnerName} what="their reminders for Ours" />
      ) : null}

      {error ? (
        <ErrorCard
          title="Couldn't load to-dos"
          message={`${error.message || 'Something went wrong.'} Check your connection, then reload.`}
          onRetry={() => window.location.reload()}
          retryLabel="Reload"
        />
      ) : loading ? (
        <ListSkeleton rows={5} label="Loading to-dos" />
      ) : (
        <Stack gap="xs">
          {view.openCount === 0 ? emptyState() : view.groups.map(renderGroup)}
          {view.elsewhere.length > 0 && (filtered || view.openCount === 0) ? (
            <Group gap="xs" justify="center">
              <Text size="sm" c="dimmed">{filtered ? 'Also matching in' : 'There are to-dos in'}</Text>
              {view.elsewhere.map((x) => (
                <Button key={x.list} variant="subtle" size="compact-md" onClick={() => setList(x.list)}>
                  {listLabel(x.list, nameOf)} ({x.count})
                </Button>
              ))}
            </Group>
          ) : null}
        </Stack>
      )}

      {!loading && !error ? (
        <Stack gap="xs">
          <Switch
            checked={showCompleted}
            onChange={(e) => setShowCompleted(e.currentTarget.checked)}
            label="Show completed (last 30 days)"
            size="lg"
            styles={{ body: { minHeight: 44, alignItems: 'center' }, labelWrapper: { justifyContent: 'center' } }}
          />
          {showCompleted ? (
            view.completed.length > 0 ? (
              <section aria-label="Completed">
                <Text fw={600} fz={16} mb={4}>Completed <Text span c="dimmed" fz={13} fw={400}>{view.completed.length}</Text></Text>
                <Stack gap={0}>
                  {view.completed.map((t) => <TaskRow key={t.id} task={t} pendingSync={pendingFor(t)} />)}
                </Stack>
              </section>
            ) : (
              <Text size="sm" c="dimmed">
                {filter && filter !== 'assignedToMe'
                  ? `Completed to-dos are hidden while "${SMART_FILTER_LABELS[filter]}" is on.`
                  : `Nothing on ${list === 'ours' ? 'Ours' : `${listName(list)}'s list`} was completed in the last 30 days.`}
              </Text>
            )
          ) : null}
        </Stack>
      ) : null}

      <CategoryManager opened={managerOpen} onClose={() => setManagerOpen(false)} />
    </Stack>
  );
}

