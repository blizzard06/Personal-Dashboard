/**
 * One to-do row. OWNER: ui-todos-builder (replace internals, keep the props).
 * Used by TodosPage AND TodayPage (ui-calendar-builder) — props are a cross-builder contract.
 * Final row: 44px checkbox (canTick), title, due chip, assignee initials, breadcrumb chip, alert
 * state icon (pending/error → red "Alert not set — tap to fix"), "Done by Ben, 2 h ago",
 * "Not synced yet" when hasPendingWrites.
 */
import { Checkbox, Group, Text, UnstyledButton } from '@mantine/core';
import type { Task } from '../../domain/types';
import { useTasks } from '../../state/useTasks';
import { useEditors } from '../../state/editors';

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

export function TaskRow({ task, onOpen }: TaskRowProps) {
  const { setDone } = useTasks();
  const { openTaskEditor } = useEditors();
  const open = onOpen ?? ((t: Task) => openTaskEditor({ taskId: t.id }));
  return (
    <Group gap="sm" wrap="nowrap" mih={44}>
      <Checkbox
        aria-label={`Mark "${task.title}" ${task.status === 'done' ? 'not done' : 'done'}`}
        checked={task.status === 'done'}
        onChange={(e) => void setDone(task, e.currentTarget.checked)}
      />
      <UnstyledButton onClick={() => open(task)} style={{ flex: 1 }}>
        <Text td={task.status === 'done' ? 'line-through' : undefined}>{task.title}</Text>
      </UnstyledButton>
    </Group>
  );
}
