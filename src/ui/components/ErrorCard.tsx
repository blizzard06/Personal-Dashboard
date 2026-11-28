/** Error state for a list/section: what went wrong + how to fix + optional retry. */
import { Alert, Button, Stack, Text } from '@mantine/core';

export interface ErrorCardProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export function ErrorCard({ title = "Couldn't load this", message, onRetry, retryLabel = 'Try again' }: ErrorCardProps) {
  return (
    <Alert variant="light" color="red" title={title} role="alert">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{message}</Text>
        {onRetry ? <Button size="xs" variant="light" color="red" onClick={onRetry} mih={36}>{retryLabel}</Button> : null}
      </Stack>
    </Alert>
  );
}
