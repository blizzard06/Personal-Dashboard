/**
 * Event sheet: view / create / share. OWNER: ui-calendar-builder (replace internals, keep props).
 * Hosted ONCE by layout/EditorHost; open with useEditors().openEventSheet(request).
 * All Google text through <PlainText>. Partner's personal events are read-only.
 */
import { Text } from '@mantine/core';
import type { EventSheetRequest } from '../../state/editors';
import { ResponsiveSheet } from '../components/ResponsiveSheet';

export interface EventSheetProps {
  opened: boolean;
  request: EventSheetRequest | null;
  onClose: () => void;
}

export function EventSheet({ opened, request, onClose }: EventSheetProps) {
  const title = request?.mode === 'create' ? 'New event' : request?.mode === 'share' ? 'Share' : 'Event';
  return (
    <ResponsiveSheet opened={opened} onClose={onClose} title={title}>
      <Text c="dimmed" size="sm">The event sheet is being built.</Text>
    </ResponsiveSheet>
  );
}
