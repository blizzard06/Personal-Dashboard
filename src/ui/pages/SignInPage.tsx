/**
 * Sign-in — route /signin (also shown by the auth gate). PLACEHOLDER. OWNER: ui-docs-setup-builder.
 * Rendered OUTSIDE AppLayout (no session yet).
 */
import { Button, Center, Stack, Text, Title } from '@mantine/core';
import { useSession } from '../../state/useSession';
import { DemoPill } from '../layout/DemoPill';

export function SignInPage() {
  const { signIn } = useSession();
  return (
    <Center mih="100dvh" p="md">
      <Stack gap="md" maw={360} align="center" ta="center">
        <DemoPill />
        <Title order={1}>Duo Dashboard</Title>
        <Text c="dimmed">Your shared calendar, to-dos and documents.</Text>
        <Button size="md" mih={44} onClick={() => void signIn()}>Sign in with Google</Button>
      </Stack>
    </Center>
  );
}
