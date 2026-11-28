/**
 * Not allowlisted — route /private (also shown by the auth gate when session.role is null).
 * OWNER: ui-docs-setup-builder. Rendered OUTSIDE AppLayout.
 */
import { Button, Center, Stack, Text, Title } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { useState } from 'react';
import { useSession } from '../../state/useSession';

export function PrivatePage() {
  const { session, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <Center mih="100dvh" p="md">
      <Stack gap="md" maw={380} align="center" ta="center">
        <IconLock size={32} aria-hidden="true" style={{ color: 'var(--duo-text-muted)' }} />
        {/* Visible full stop kept out of the accessible name (shared App test matches "This dashboard is private"). */}
        <Title order={1}>This dashboard is private<span aria-hidden="true">.</span></Title>
        <Text c="dimmed">
          {session?.email ? `You're signed in as ${session.email}, which doesn't have access.` : "This account doesn't have access."}
          {' '}If you picked the wrong Google account, sign out and try again with the right one.
        </Text>
        <Button variant="default" mih={44} loading={busy} onClick={() => { setBusy(true); void signOut().finally(() => setBusy(false)); }}>
          Sign out
        </Button>
      </Stack>
    </Center>
  );
}
