/**
 * A dated to-do shown on the calendar as a chip (never the Deadlines alert event).
 * Tap opens the to-do editor. Shows assignee initials and the category breadcrumb.
 */
import { Group, Text, UnstyledButton } from '@mantine/core';
import { IconSquareCheck } from '@tabler/icons-react';
import type { Task } from '../../domain/types';
import { PeopleBadges } from '../components/PersonBadge';
import { useEditors } from '../../state/editors';
import { useCategories } from '../../state/useCategories';
import { useProfiles } from '../../state/useProfiles';
import { v } from '../theme';
import { taskWhen } from './calendarUi';
import './calendar.css';

export function TaskChip({ task, timeZone }: { task: Task; timeZone?: string }) {
  const { openTaskEditor } = useEditors();
  const { breadcrumbFor } = useCategories();
  const { nameOf } = useProfiles();
  const crumb = task.categoryId ? breadcrumbFor(task.categoryId) : '';
  // Due time in the viewer's zone (a to-do made in another zone is converted).
  const time = timeZone ? taskWhen(task, timeZone)?.time ?? null : task.dueTime;
  const who = task.assignees.map(nameOf).join(' and ');
  return (
    <UnstyledButton
      onClick={() => openTaskEditor({ taskId: task.id })}
      aria-label={`To-do: ${task.title}${time ? `, due ${time}` : ''}${who ? `, for ${who}` : ''}${crumb ? `, ${crumb}` : ''}`}
      mih={44}
      w="100%"
      py={6}
      px="sm"
      className="duo-cal-row"
      style={{ borderRadius: 8, display: 'block' }}
    >
      <Group gap="sm" wrap="nowrap" align="center">
        <Text size="sm" c="dimmed" w={91} style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }} aria-hidden="true">
          {time ?? 'Due'}
        </Text>
        <Group
          gap={6}
          wrap="nowrap"
          style={{ flex: 1, minWidth: 0, border: `1px dashed ${v('border')}`, borderRadius: 8, padding: '2px 8px' }}
          aria-hidden="true"
        >
          <IconSquareCheck size={16} color={v('text-muted')} style={{ flex: 'none' }} />
          <Text size="sm" lineClamp={2} style={{ flex: 1 }}>{task.title}</Text>
          {crumb ? <Text size="xs" c="dimmed" lineClamp={1} visibleFrom="xs">{crumb}</Text> : null}
        </Group>
        <span aria-hidden="true" style={{ flex: 'none' }}><PeopleBadges roles={task.assignees} size="xs" /></span>
      </Group>
    </UnstyledButton>
  );
}
