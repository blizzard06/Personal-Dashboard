/** Avatar menu: Setup & Health, Settings, Sign out; badge = count of status items beyond the slot. */
import { Indicator, Menu, UnstyledButton } from '@mantine/core';
import { IconHeartbeat, IconLogout, IconSettings } from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../../state/useSession';
import { useProfiles } from '../../state/useProfiles';
import { useStatus } from '../../state/useStatus';
import { PersonBadge } from '../components/PersonBadge';

export function AvatarMenu() {
  const { role, signOut } = useSession();
  const { nameOf } = useProfiles();
  const { otherCount } = useStatus();
  const navigate = useNavigate();
  if (!role) return null;
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <UnstyledButton aria-label={`Account menu for ${nameOf(role)}${otherCount ? `, ${otherCount} more to check` : ''}`} miw={44} mih={44} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
          <Indicator label={otherCount} disabled={otherCount === 0} size={16} color="red" offset={4}>
            <PersonBadge who={role} size="md" decorative />
          </Indicator>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{nameOf(role)}</Menu.Label>
        <Menu.Item leftSection={<IconHeartbeat size={18} />} onClick={() => navigate('/setup')} mih={44}>Setup &amp; Health</Menu.Item>
        <Menu.Item leftSection={<IconSettings size={18} />} onClick={() => navigate('/settings')} mih={44}>Settings</Menu.Item>
        <Menu.Divider />
        <Menu.Item leftSection={<IconLogout size={18} />} onClick={() => void signOut()} mih={44}>Sign out</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
