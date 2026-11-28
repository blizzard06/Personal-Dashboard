/**
 * Persistent demo-mode marker (always visible in demo mode, never dismissable). It sits in the
 * header so it costs no content space; on phones the second half of the sentence is kept for
 * screen readers only.
 */
import { Badge, VisuallyHidden } from '@mantine/core';
import { IconFlask } from '@tabler/icons-react';
import { useBackend } from '../../state/useBackend';
import { useIsDesktop } from '../components/ResponsiveSheet';
import { v } from '../theme';

/** `compact` defaults to "on a phone". */
export function DemoPill({ compact: compactProp }: { compact?: boolean }) {
  const backend = useBackend();
  const desktop = useIsDesktop();
  if (backend.mode !== 'demo') return null;
  const compact = compactProp ?? !desktop;
  return (
    <Badge
      variant="outline"
      radius="xl"
      size={compact ? 'md' : 'lg'}
      tt="none"
      fw={500}
      leftSection={<IconFlask size={14} aria-hidden="true" />}
      style={{
        maxWidth: '100%', minWidth: 0, flexShrink: 1, height: 'auto', paddingBlock: 3,
        // Warning token on the muted surface keeps ≥4.5:1 in both themes.
        color: v('warning'), borderColor: v('warning'), background: v('surface-muted'),
      }}
      styles={{ label: { whiteSpace: 'nowrap', overflow: 'visible', textOverflow: 'clip' } }}
      title="Demo mode — example data, nothing is saved to Google"
      role="note"
    >
      {compact ? (
        <>
          <span className="duo-demo-short">Demo</span>
          <span className="duo-demo-long">Demo mode — example data</span>
          <VisuallyHidden>
            <span className="duo-demo-short-sr"> mode — example data</span>, nothing is saved to Google
          </VisuallyHidden>
        </>
      ) : (
        'Demo mode — example data, nothing is saved to Google'
      )}
    </Badge>
  );
}
