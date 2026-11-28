/**
 * "+" → To-do or Event. Dispatches via useEditors().quickAdd (route handlers can override).
 * Never floats over content: on phones it is the raised centre item of the tab bar
 * (variant 'tab'); on desktop a "+ New" button in the header next to the avatar ('header').
 */
import { ActionIcon, Button, Menu } from '@mantine/core';
import { IconCalendarEvent, IconPlus, IconSquareCheck } from '@tabler/icons-react';
import { useEditors } from '../../state/editors';

export function Fab({ variant }: { variant: 'tab' | 'header' }) {
  const { quickAdd } = useEditors();
  return (
    <Menu position={variant === 'tab' ? 'top' : 'bottom-end'} offset={8} withinPortal>
      <Menu.Target>
        {variant === 'tab' ? (
          <ActionIcon size={52} radius="xl" variant="filled" aria-label="Add a to-do or event" className="duo-tab-add">
            <IconPlus size={26} />
          </ActionIcon>
        ) : (
          <Button leftSection={<IconPlus size={18} />} mih={44} variant="filled" aria-label="New to-do or event">New</Button>
        )}
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconSquareCheck size={18} />} onClick={() => quickAdd('task')} mih={44}>To-do</Menu.Item>
        <Menu.Item leftSection={<IconCalendarEvent size={18} />} onClick={() => quickAdd('event')} mih={44}>Event</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
