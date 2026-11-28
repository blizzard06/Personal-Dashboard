/**
 * Inline "Load calendar" placeholder for the events area (NOT the status slot).
 * The button calls connect() DIRECTLY in the tap, so the Google popup opens inside the gesture.
 */
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconCalendar } from '@tabler/icons-react';
import { useState } from 'react';
import type { ConnectResult } from '../../state/googleGrant';
import { v } from '../theme';

export interface LoadCalendarPlaceholderProps {
  connect: () => Promise<ConnectResult>;
  /** Short line under the title. */
  detail?: string;
  /** One-line row (Today) instead of the card. */
  compact?: boolean;
}

export function LoadCalendarPlaceholder({ connect, detail, compact = false }: LoadCalendarPlaceholderProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onClick = () => {
    // No await before this call: Google needs the popup opened inside the tap.
    const p = connect();
    setBusy(true);
    setError(null);
    void p.then((r) => {
      setBusy(false);
      if (!r.ok && r.error.kind !== 'popup-closed') setError(r.error.message);
      else if (!r.ok) setError('The Google window was closed before it finished. Tap Load calendar to try again.');
    });
  };
  if (compact) {
    return (
      <div role="region" aria-label="Calendar not loaded">
        <Group justify="space-between" wrap="nowrap" gap="sm" mih={44}>
          <Text size="sm" c="dimmed" style={{ minWidth: 0 }}>Your calendar isn’t loaded</Text>
          <Button onClick={onClick} loading={busy} mih={44} variant="light" style={{ flex: 'none' }}>Load calendar</Button>
        </Group>
        {error ? <Text size="sm" c={v('danger')} mt={4} role="alert">{error}</Text> : null}
      </div>
    );
  }
  return (
    <Paper p="md" radius="md" style={{ background: v('surface-muted') }} role="region" aria-label="Calendar not loaded">
      <Group justify="space-between" wrap="wrap" gap="sm">
        <Group gap="sm" wrap="nowrap" align="flex-start" style={{ flex: '1 1 220px' }}>
          <IconCalendar size={20} aria-hidden="true" color={v('text-muted')} style={{ flex: 'none', marginTop: 2 }} />
          <Stack gap={2}>
            <Text size="sm" fw={500}>Your calendar isn’t loaded yet</Text>
            <Text size="sm" c="dimmed">{detail ?? 'Tap Load calendar to see events. Google may ask you to confirm your account.'}</Text>
          </Stack>
        </Group>
        <Button onClick={onClick} loading={busy} mih={44} variant="light">Load calendar</Button>
      </Group>
      {error ? <Text size="sm" c="red" mt="xs" role="alert">{error}</Text> : null}
    </Paper>
  );
}
