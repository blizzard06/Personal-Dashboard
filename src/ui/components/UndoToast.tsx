/**
 * Toast helpers over @mantine/notifications (shared).
 * showUndoToast: "Marked done · Undo" for ~6 s. The Undo button hides the toast and runs onUndo.
 */
import { Button, Group, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { UNDO_MS } from '../../domain/defaults';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

const toneColor: Record<ToastTone, string> = {
  info: 'duo', success: 'teal', warning: 'yellow', danger: 'red',
};

export interface UndoToastOptions {
  message: string;
  onUndo: () => void | Promise<void>;
  undoLabel?: string;
  durationMs?: number;
}

/** Shows an Undo toast; returns its id. */
export function showUndoToast({ message, onUndo, undoLabel = 'Undo', durationMs = UNDO_MS }: UndoToastOptions): string {
  const id = `undo-${Math.random().toString(36).slice(2)}`;
  notifications.show({
    id,
    autoClose: durationMs,
    withCloseButton: true,
    message: (
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <Text size="sm" lineClamp={2} style={{ overflowWrap: 'anywhere' }}>{message}</Text>
        <Button
          size="sm"
          mih={44}
          variant="subtle"
          style={{ flex: 'none' }}
          onClick={() => {
            notifications.hide(id);
            void Promise.resolve(onUndo()).catch((e: unknown) => {
              showToast({ message: `Couldn't undo: ${e instanceof Error ? e.message : 'unknown error'}`, tone: 'danger' });
            });
          }}
        >
          {undoLabel}
        </Button>
      </Group>
    ),
  });
  return id;
}

export interface ToastOptions { message: string; title?: string; tone?: ToastTone; durationMs?: number | false }

/** Plain toast. Errors should say what went wrong and how to fix it. */
export function showToast({ message, title, tone = 'info', durationMs = 4000 }: ToastOptions): string {
  return notifications.show({ message, title, color: toneColor[tone], autoClose: durationMs });
}
