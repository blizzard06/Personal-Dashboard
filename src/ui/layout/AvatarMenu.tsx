/**
 * Avatar menu: Setup & Health, Settings, Sign out. Badge = number of status items beyond the one
 * in the status slot; those items are listed at the top of the menu with their action.
 */
import { Indicator, Menu, Text, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconHeartbeat, IconLogout, IconSettings } from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../../state/useSession';
import { useProfiles } from '../../state/useProfiles';
import { useStatus, type StatusItem } from '../../state/useStatus';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useReconciler } from '../../state/useReconciler';
import { useBackend } from '../../state/useBackend';
import { PersonBadge } from '../components/PersonBadge';
import { v } from '../theme';

export function AvatarMenu() {
  const { role, session, signOut } = useSession();
  const { nameOf } = useProfiles();
  const { others, otherCount } = useStatus();
  const { connect } = useGoogleConnect();
  const { runNow } = useReconciler();
  const backend = useBackend();
  const navigate = useNavigate();
  if (!role) return null;

  const run = (item: StatusItem) => {
    const a = item.action;
    if (a.type === 'connect-calendar') void connect('calendar'); // synchronous inside the tap
    else if (a.type === 'navigate') navigate(a.to);
    else if (!backend.tokens.hasToken('calendar')) void connect('calendar').then((r) => { if (r.ok) runNow({ manual: true }); });
    else runNow({ manual: true });
  };

  return (
    <Menu position="bottom-end" withinPortal width={280}>
      <Menu.Target>
        <UnstyledButton
          aria-label={`Account menu for ${nameOf(role)}${otherCount ? `, ${otherCount} more to check` : ''}`}
          miw={44}
          mih={44}
          style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 22 }}
        >
          <Indicator label={otherCount} disabled={otherCount === 0} size={16} color="red" offset={4}>
            <PersonBadge who={role} size="md" decorative />
          </Indicator>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>
          <Text size="sm" fw={600} c={v('text')} component="span" display="block">{nameOf(role)}</Text>
          {session?.email ? <Text size="xs" c="dimmed" component="span" display="block" truncate>{session.email}</Text> : null}
        </Menu.Label>
        {others.length > 0 ? (
          <>
            <Menu.Divider />
            <Menu.Label>Also needs attention</Menu.Label>
            {others.map((item) => (
              <Menu.Item
                key={item.kind}
                leftSection={<IconAlertTriangle size={18} color={item.tone === 'danger' ? v('danger') : v('warning')} />}
                onClick={() => run(item)}
                mih={44}
              >
                <Text size="sm">{item.message}</Text>
                <Text size="xs" c="dimmed">{item.actionLabel}</Text>
              </Menu.Item>
            ))}
          </>
        ) : null}
        <Menu.Divider />
        <Menu.Item leftSection={<IconHeartbeat size={18} />} onClick={() => navigate('/setup')} mih={44}>Setup &amp; Health</Menu.Item>
        <Menu.Item leftSection={<IconSettings size={18} />} onClick={() => navigate('/settings')} mih={44}>Settings</Menu.Item>
        <Menu.Divider />
        <Menu.Item leftSection={<IconLogout size={18} />} onClick={() => void signOut()} mih={44}>Sign out</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
