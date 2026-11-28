/** Confirmation as a bottom sheet (phone) / modal (desktop). Buttons say what happens. */
import { Button, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ResponsiveSheet } from './ResponsiveSheet';

export interface ConfirmSheetProps {
  opened: boolean;
  onClose: () => void;
  title: string;
  message?: ReactNode;
  /** e.g. "Delete category" — never just "OK". */
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  onConfirm: () => void | Promise<void>;
  loading?: boolean;
  /** Extra content (e.g. radio choices) between message and buttons. */
  children?: ReactNode;
}

export function ConfirmSheet({
  opened, onClose, title, message, confirmLabel, cancelLabel = 'Cancel', tone = 'default', onConfirm, loading, children,
}: ConfirmSheetProps) {
  return (
    <ResponsiveSheet opened={opened} onClose={onClose} title={title} size="sm">
      <Stack gap="md">
        {typeof message === 'string' ? <Text size="sm">{message}</Text> : message}
        {children}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose} mih={44}>{cancelLabel}</Button>
          <Button color={tone === 'danger' ? 'red' : undefined} onClick={() => void onConfirm()} loading={loading} mih={44}>
            {confirmLabel}
          </Button>
        </Group>
      </Stack>
    </ResponsiveSheet>
  );
}
