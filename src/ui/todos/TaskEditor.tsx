/**
 * Task editor sheet (create/edit). OWNER: ui-todos-builder (replace internals, keep the props).
 * Hosted ONCE by layout/EditorHost; open it anywhere with useEditors().openTaskEditor({taskId}|{defaults}).
 * Save MUST call useTasks().create/update directly in the click handler (token gesture rule).
 */
import { Text } from '@mantine/core';
import type { TaskEditorRequest } from '../../state/editors';
import { ResponsiveSheet } from '../components/ResponsiveSheet';

export interface TaskEditorProps {
  opened: boolean;
  /** null while closed. taskId → edit; otherwise create with defaults. */
  request: TaskEditorRequest | null;
  onClose: () => void;
}

export function TaskEditor({ opened, request, onClose }: TaskEditorProps) {
  return (
    <ResponsiveSheet opened={opened} onClose={onClose} title={request?.taskId ? 'Edit to-do' : 'New to-do'}>
      <Text c="dimmed" size="sm">The to-do editor is being built.</Text>
    </ResponsiveSheet>
  );
}
