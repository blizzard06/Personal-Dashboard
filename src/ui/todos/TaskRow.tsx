/**
 * One to-do row. OWNER: ui-todos-builder. Used by TodosPage AND TodayPage (props are a
 * cross-builder contract).
 * 44px checkbox (canTick), title, due chip (red when overdue), assignee initials, category
 * breadcrumb, alert state (ok / setting / waiting for setup / red "Alert not set — tap to fix"
 * which reconnects + reconciles inside the tap), "Not synced yet", "Done by Ben, 2 h ago".
 */
import { Box, Group, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconBell, IconBellOff, IconCheck, IconCloudUpload, IconLoader2 } from '@tabler/icons-react';
import type { MouseEvent } from 'react';
import type { Role, Task } from '../../domain/types';
import { canTick, doneByLabel, isOverdue } from '../../domain/tasks';
import { formatDueLabel, safeTimeZone, todayISO } from '../../domain/time';
import { useTasks } from '../../state/useTasks';
import { useEditors } from '../../state/editors';
import { useProfiles } from '../../state/useProfiles';
import { Breadcrumb } from '../components/Breadcrumb';
import { PeopleBadges } from '../components/PersonBadge';
import { v } from '../theme';
import { useFixAlert, useHasCalendarToken, useNow } from './hooks';
import { alertRowState, joinNames, listLabel, type AlertRowState } from './todoModel';

export interface TaskRowProps {
  task: Task;
  /** Tap on the row body (default: open the global TaskEditor via useEditors). */
  onOpen?: (task: Task) => void;
  /** Show the category breadcrumb chip (default true). */
  showBreadcrumb?: boolean;
  /** Show which list it lives on (useful on Today). */
  showList?: boolean;
  /** Snapshot has pending writes → "Not synced yet". */
  pendingSync?: boolean;
}

function AlertIndicator({ state, nameOf }: { state: AlertRowState; nameOf: (r: Role) => string }) {
  const fix = useFixAlert();
  switch (state.kind) {
    case 'none':
      return null;
    case 'ok':
      return (
        <Tooltip label="Reminder set in Google Calendar" openDelay={400}>
          <Box component="span" role="img" aria-label="Reminder set in Google Calendar" c="dimmed" style={{ display: 'inline-flex' }}>
            <IconBell size={14} stroke={1.6} />
          </Box>
        </Tooltip>
      );
    case 'syncing':
      return (
        <Box component="span" role="img" aria-label="Setting the reminder in Google Calendar" c="dimmed" style={{ display: 'inline-flex' }}>
          <IconLoader2 size={14} stroke={1.6} />
        </Box>
      );
    case 'waiting': {
      const label = `${joinNames(state.roles.map(nameOf))} won't be reminded until they finish setup`;
      return (
        <Tooltip label={label} openDelay={400}>
          <Box component="span" role="img" aria-label={label} c="dimmed" style={{ display: 'inline-flex' }}>
            <IconBellOff size={14} stroke={1.6} />
          </Box>
        </Tooltip>
      );
    }
    case 'broken':
      return (
        <UnstyledButton
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            fix();
          }}
          title={state.detail ?? undefined}
          mih={28}
          px={4}
          // Above the row's stretched "open" target.
          style={{ position: 'relative', zIndex: 1, display: 'inline-flex', alignItems: 'center', gap: 4, color: v('danger'), fontSize: 13, fontWeight: 500, borderRadius: 6 }}
        >
          <IconAlertTriangle size={14} stroke={1.8} aria-hidden="true" />
          Alert not set — tap to fix
        </UnstyledButton>
      );
  }
}

export function TaskRow({ task, onOpen, showBreadcrumb = true, showList = false, pendingSync = false }: TaskRowProps) {
  const { setDone } = useTasks();
  const { openTaskEditor } = useEditors();
  const { myRole, byRole, nameOf } = useProfiles();
  const hasToken = useHasCalendarToken();
  const now = useNow();
  const open = onOpen ?? ((t: Task) => openTaskEditor({ taskId: t.id }));

  const done = task.status === 'done';
  const tickable = myRole != null && canTick(task, myRole);
  const zone = safeTimeZone(task.timeZone);
  const overdue = isOverdue(task, now);
  const alert = alertRowState(task, byRole, hasToken);
  const doneBy = doneByLabel(task, byRole, now);

  return (
    <Group
      gap={4}
      wrap="nowrap"
      align="flex-start"
      mih={56}
      className="duo-task-row"
      data-done={done || undefined}
      style={{ borderRadius: 8 }}
    >
      <UnstyledButton
        role="checkbox"
        aria-checked={done}
        aria-label={`Mark "${task.title}" ${done ? 'not done' : 'done'}`}
        disabled={!tickable}
        onClick={() => {
          if (tickable) void setDone(task, !done);
        }}
        w={44}
        h={44}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', borderRadius: 8 }}
      >
        {/* 1.5px circle in text-muted (≥4.5:1 on the surface; WCAG 1.4.11), filled accent when done. */}
        <span className="duo-tick" data-checked={done || undefined} data-disabled={!tickable || undefined} aria-hidden="true">
          {done ? <IconCheck size={14} stroke={3} /> : null}
        </span>
      </UnstyledButton>

      {/* One open button; its ::after stretches over the whole column (the full row minus the tick). */}
      <Box py={10} pr={4} style={{ flex: 1, minWidth: 0, position: 'relative' }}>
        <UnstyledButton
          onClick={() => open(task)}
          aria-label={`Open "${task.title}"`}
          className="duo-task-open"
          style={{ display: 'block', width: '100%', textAlign: 'left', borderRadius: 6 }}
        >
          <Text
            fz={15}
            lh={1.4}
            td={done ? 'line-through' : undefined}
            c={done ? 'dimmed' : undefined}
            style={{ overflowWrap: 'anywhere' }}
          >
            {task.title}
          </Text>
        </UnstyledButton>
        <Group gap={8} mt={2} wrap="wrap" align="center">
          {task.dueDate ? (
            <Text
              span
              fz={13}
              fw={overdue ? 600 : 400}
              c={overdue ? v('danger') : 'dimmed'}
            >
              {overdue ? 'Overdue · ' : ''}
              {formatDueLabel(task.dueDate, task.dueTime, todayISO(zone, now))}
            </Text>
          ) : null}
          {/* Next to the due date, so the small bell never wraps onto a line of its own. */}
          <AlertIndicator state={alert} nameOf={nameOf} />
          {task.assignees.length > 0 ? <PeopleBadges roles={task.assignees} size="xs" /> : null}
          {pendingSync ? (
            <Text span fz={13} c="dimmed" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <IconCloudUpload size={14} stroke={1.6} aria-hidden="true" />
              Not synced yet
            </Text>
          ) : null}
          {doneBy ? <Text span fz={13} c="dimmed">{doneBy}</Text> : null}
        </Group>
        {/* Always its own line, so rows don't jump between two and three lines. */}
        {showList || showBreadcrumb ? (
          <Text fz={13} c="dimmed" mt={2} truncate>
            {showList ? <span>{listLabel(task.list, nameOf)}</span> : null}
            {showList && showBreadcrumb ? ' · ' : null}
            {showBreadcrumb ? <Breadcrumb categoryId={task.categoryId} fz={13} /> : null}
          </Text>
        ) : null}
      </Box>
    </Group>
  );
}
