/** "Update available" toast with Reload (vite-plugin-pwa, registerType 'prompt'). Mounted once in main.tsx. */
import { useEffect } from 'react';
import { Button, Group, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useRegisterSW } from 'virtual:pwa-register/react';

const ID = 'pwa-update';

export function PwaUpdatePrompt() {
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW({ immediate: true });
  useEffect(() => {
    if (!needRefresh) return;
    notifications.show({
      id: ID,
      autoClose: false,
      withCloseButton: true,
      onClose: () => setNeedRefresh(false),
      message: (
        <Group justify="space-between" wrap="nowrap" gap="sm">
          <Text size="sm">Update available</Text>
          <Button size="compact-sm" onClick={() => void updateServiceWorker(true)}>Reload</Button>
        </Group>
      ),
    });
  }, [needRefresh, setNeedRefresh, updateServiceWorker]);
  return null;
}
