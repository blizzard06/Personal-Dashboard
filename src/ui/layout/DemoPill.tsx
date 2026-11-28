/** Persistent demo-mode marker (always visible in demo mode, never dismissable). */
import { Badge } from '@mantine/core';
import { IconFlask } from '@tabler/icons-react';
import { useBackend } from '../../state/useBackend';
import { v } from '../theme';

export function DemoPill() {
  const backend = useBackend();
  if (backend.mode !== 'demo') return null;
  return (
    <Badge
      variant="outline"
      radius="xl"
      size="lg"
      tt="none"
      fw={500}
      leftSection={<IconFlask size={14} aria-hidden="true" />}
      style={{
        maxWidth: '100%', whiteSpace: 'normal', height: 'auto', paddingBlock: 4, alignSelf: 'flex-start',
        // Warning token on the muted surface keeps ≥4.5:1 in both themes.
        color: v('warning'), borderColor: v('warning'), background: v('surface-muted'),
      }}
      role="note"
    >
      Demo mode — example data, nothing is saved to Google
    </Badge>
  );
}
