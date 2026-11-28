/** The ONE status slot: shows only useStatus().top. */
import { Alert, Button, Group, Text } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import { useStatus } from '../../state/useStatus';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useReconciler } from '../../state/useReconciler';
import { useBackend } from '../../state/useBackend';

export function StatusSlot() {
  const { top } = useStatus();
  const { connect } = useGoogleConnect();
  const { runNow } = useReconciler();
  const backend = useBackend();
  const navigate = useNavigate();
  if (!top) return null;
  const onAction = () => {
    const a = top.action;
    if (a.type === 'connect-calendar') void connect('calendar'); // synchronous inside the tap
    else if (a.type === 'navigate') navigate(a.to);
    else if (!backend.tokens.hasToken('calendar')) void connect('calendar');
    else runNow();
  };
  return (
    <Alert variant="light" color={top.tone === 'danger' ? 'red' : 'yellow'} icon={<IconAlertTriangle size={18} />} role="status" p="sm">
      <Group justify="space-between" gap="sm" wrap="wrap">
        <Text size="sm">{top.message}</Text>
        <Button size="xs" variant="light" color={top.tone === 'danger' ? 'red' : 'yellow'} onClick={onAction} mih={36}>
          {top.actionLabel}
        </Button>
      </Group>
    </Alert>
  );
}
