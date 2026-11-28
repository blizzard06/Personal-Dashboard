/**
 * Upload progress / problem panel for the document sheets. OWNER: ui-docs-setup-builder.
 * Shows progress with Cancel, and the interrupted / signed-out / storage-full / cancelled states
 * with the right next step.
 */
import { Alert, Button, Group, Progress, Stack, Text } from '@mantine/core';
import type { UploadState } from './useDriveUpload';

export interface UploadProgressProps {
  state: UploadState;
  onAbort: () => void;
  onRetry?: () => void;
  onGiveUp?: () => void;
}

const PHASE_LABEL: Record<string, string> = {
  connecting: 'Connecting Google Drive…',
  preparing: 'Preparing your Drive folder…',
  uploading: 'Uploading…',
  saving: 'Saving…',
  done: 'Uploaded',
};

export function UploadProgress({ state, onAbort, onRetry, onGiveUp }: UploadProgressProps) {
  if (state.phase === 'idle') return null;
  if (state.phase === 'error' && state.issue) {
    const { issue } = state;
    const retryLabel = issue.kind === 'signed-out' ? 'Reconnect and upload again' : issue.kind === 'cancelled' ? 'Upload again' : 'Try again';
    return (
      <Alert color={issue.kind === 'cancelled' ? 'gray' : 'red'} variant="light" title={issue.title} role="alert">
        <Stack gap="xs">
          <Text size="sm">{issue.message}</Text>
          <Group gap="xs">
            {onRetry ? <Button size="xs" mih={44} variant="light" onClick={onRetry}>{retryLabel}</Button> : null}
            {onGiveUp ? <Button size="xs" mih={44} variant="subtle" color="gray" onClick={onGiveUp}>Cancel and remove</Button> : null}
          </Group>
        </Stack>
      </Alert>
    );
  }
  const pct = Math.round(state.progress * 100);
  const uploading = state.phase === 'uploading';
  return (
    <Stack gap={6} aria-live="polite">
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Text size="sm">
          {PHASE_LABEL[state.phase] ?? ''}
          {uploading && state.fileName ? <Text span c="dimmed" size="sm"> {state.fileName}</Text> : null}
        </Text>
        {uploading ? <Text size="sm" c="dimmed">{pct}%</Text> : null}
      </Group>
      <Progress
        value={uploading || state.phase === 'saving' || state.phase === 'done' ? pct : 100}
        animated={state.phase !== 'done' && !uploading}
        striped={state.phase !== 'done' && !uploading}
        aria-label={uploading ? `Upload progress ${pct}%` : PHASE_LABEL[state.phase] ?? 'Working'}
      />
      {uploading ? (
        <Group justify="flex-end">
          <Button size="xs" mih={44} variant="subtle" color="gray" onClick={onAbort}>Cancel upload</Button>
        </Group>
      ) : null}
    </Stack>
  );
}
