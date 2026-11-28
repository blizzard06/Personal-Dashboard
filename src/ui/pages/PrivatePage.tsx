/**
 * Not allowlisted — route /private (also shown by the auth gate when session.role is null).
 * PLACEHOLDER. OWNER: ui-docs-setup-builder. Rendered OUTSIDE AppLayout.
 */
import { Button, Center, Stack, Text, Title } from '@mantine/core';
import { useSession } from '../../state/useSession';

export function PrivatePage() {
  const { session, signOut } = useSession();
  return (
    <Center mih="100dvh" p="md">
      <Stack gap="md" maw={360} align="center" ta="center">
        <Title order={1}>This dashboard is private</Title>
        <Text c="dimmed">{session?.email ? `${session.email} doesn't have access.` : "This account doesn't have access."}</Text>
        <Button variant="default" mih={44} onClick={() => void signOut()}>Sign out</Button>
      </Stack>
    </Center>
  );
}
