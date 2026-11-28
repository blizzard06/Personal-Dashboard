/** Floating "+" → To-do or Event. Dispatches via useEditors().quickAdd (route handlers can override). */
import { ActionIcon, Menu } from '@mantine/core';
import { IconCalendarEvent, IconPlus, IconSquareCheck } from '@tabler/icons-react';
import { useEditors } from '../../state/editors';

export function Fab({ bottomOffset }: { bottomOffset: string }) {
  const { quickAdd } = useEditors();
  return (
    <Menu position="top-end" offset={8} withinPortal>
      <Menu.Target>
        <ActionIcon
          size={56}
          radius="xl"
          variant="filled"
          aria-label="Add a to-do or event"
          style={{ position: 'fixed', right: 16, bottom: bottomOffset, zIndex: 150, boxShadow: 'var(--mantine-shadow-md)' }}
        >
          <IconPlus size={26} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconSquareCheck size={18} />} onClick={() => quickAdd('task')} mih={44}>To-do</Menu.Item>
        <Menu.Item leftSection={<IconCalendarEvent size={18} />} onClick={() => quickAdd('event')} mih={44}>Event</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
