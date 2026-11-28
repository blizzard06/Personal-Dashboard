/**
 * Page not found — route *. OWNER: ui-docs-setup-builder.
 */
import { Button, Stack, Text, Title } from '@mantine/core';
import { Link } from 'react-router-dom';

export function NotFound() {
  return (
    <Stack gap="sm" align="flex-start">
      <Title order={1}>Page not found</Title>
      <Text c="dimmed">There's nothing at this address. The link may be old or mistyped.</Text>
      <Button component={Link} to="/" mih={44} variant="light">Go to Today</Button>
    </Stack>
  );
}
