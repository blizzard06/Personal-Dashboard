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

  const connectNow = () => {
    const p = connect('calendar'); // first call in the tap
    setConnectError(null);
    void p.then((r) => {
      if (!r.ok && r.error.kind !== 'wrong-account') setConnectError(r.error.message);
    });
  };
  const onAction = () => {
    const a = top.action;
    if (a.type === 'connect-calendar') connectNow();
    else if (a.type === 'navigate') navigate(a.to);
    else if (!backend.tokens.hasToken('calendar')) connectNow();
    else runNow();
  };
  const color = top.tone === 'danger' ? 'red' : 'yellow';
  const Icon = top.kind === 'reconnect-google' || top.kind === 'wrong-account' ? IconPlugConnectedX : IconAlertTriangle;
  const busy = pending === 'calendar' || (top.action.type === 'run-reconciler' && running);

  return (
    <Alert variant="light" color={color} icon={<Icon size={18} aria-hidden="true" />} role={top.tone === 'danger' ? 'alert' : 'status'} p="sm">
      <Group justify="space-between" gap="sm" wrap="wrap">
        <Text size="sm" style={{ flex: '1 1 200px' }}>{top.message}</Text>
        <Button size="sm" variant="light" color={color} onClick={onAction} mih={44} loading={busy}>
          {top.actionLabel}
        </Button>
      </Group>
      {connectError ? <Text size="sm" mt={6} role="alert">{connectError}</Text> : null}
    </Alert>
  );
}
