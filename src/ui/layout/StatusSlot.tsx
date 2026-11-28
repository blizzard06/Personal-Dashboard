/**
 * The ONE status slot: shows only useStatus().top (Reconnect Google / wrong account > Alert not
 * set > Alert clean-up paused > Health red). Everything else is the avatar badge.
 * "Load calendar" is never here: it is an inline placeholder in the events area.
 * The connect action runs DIRECTLY in the tap (Google popup needs the gesture).
 */
import { Alert, Button, Group, Text } from '@mantine/core';
import { IconAlertTriangle, IconPlugConnectedX } from '@tabler/icons-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStatus } from '../../state/useStatus';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useReconciler } from '../../state/useReconciler';
import { useBackend } from '../../state/useBackend';

export function StatusSlot() {
  const { top } = useStatus();
  const { connect, pending } = useGoogleConnect();
  const { runNow, running } = useReconciler();
  const backend = useBackend();
  const navigate = useNavigate();
  const [connectError, setConnectError] = useState<string | null>(null);
  if (!top) return null;

  const connectNow = (then?: () => void) => {
    const p = connect('calendar'); // first call in the tap
    setConnectError(null);
    void p.then((r) => {
      if (!r.ok && r.error.kind !== 'wrong-account') setConnectError(r.error.message);
      if (r.ok) then?.();
    });
  };
  const onAction = () => {
    const a = top.action;
    if (a.type === 'connect-calendar') connectNow();
    else if (a.type === 'navigate') navigate(a.to);
    else if (!backend.tokens.hasToken('calendar')) connectNow(() => runNow({ manual: true }));
    else runNow({ manual: true });
  };
  const color = top.tone === 'danger' ? 'red' : 'yellow';
  const Icon = top.kind === 'reconnect-google' || top.kind === 'wrong-account' ? IconPlugConnectedX : IconAlertTriangle;
  const busy = pending === 'calendar' || (top.action.type === 'run-reconciler' && running);

  return (
    <Alert variant="light" color={color} role={top.tone === 'danger' ? 'alert' : 'status'} py={6} px="sm">
      <Group justify="space-between" gap="xs" wrap="nowrap" align="center">
        <Group gap="xs" wrap="nowrap" align="center" style={{ minWidth: 0, flex: 1 }}>
          <Icon size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
          <Text size="sm" style={{ minWidth: 0 }}>{top.message}</Text>
        </Group>
        <Button size="sm" variant="subtle" color={color} onClick={onAction} mih={44} px="xs" loading={busy} style={{ flexShrink: 0 }}>
          {top.actionLabel}
        </Button>
      </Group>
      {connectError ? <Text size="sm" mt={4} role="alert">{connectError}</Text> : null}
    </Alert>
  );
}
