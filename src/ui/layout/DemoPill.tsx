/** Persistent demo-mode marker (always visible in demo mode). */
import { Badge } from '@mantine/core';
import { useBackend } from '../../state/useBackend';

export function DemoPill() {
  const backend = useBackend();
  if (backend.mode !== 'demo') return null;
  return (
    <Badge variant="light" color="yellow" radius="xl" size="lg" tt="none" fw={500} style={{ maxWidth: '100%', whiteSpace: 'normal', height: 'auto', paddingBlock: 4 }} role="note">
      Demo mode — example data, nothing is saved to Google
    </Badge>
  );
}
