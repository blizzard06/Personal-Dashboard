/**
 * App shell. OWNER (build step): ui-calendar-builder.
 * Phone: header (title + avatar), DemoPill + StatusSlot, page, bottom tabs (≥44px), floating "+".
 * Desktop ≥900px: left sidebar with the same items (+ category tree under To-dos), no bottom tabs.
 */
import { AppShell, Group, NavLink, Stack, Text, UnstyledButton } from '@mantine/core';
import { NavLink as RouterNavLink, Outlet, useLocation } from 'react-router-dom';
import { NAV_ITEMS } from './navItems';
import { AvatarMenu } from './AvatarMenu';
import { DemoPill } from './DemoPill';
import { StatusSlot } from './StatusSlot';
import { Fab } from './Fab';
import { EditorHost } from './EditorHost';
import { useIsDesktop } from '../components/ResponsiveSheet';
import { useCategories } from '../../state/useCategories';
import { v } from '../theme';

const TAB_BAR_HEIGHT = 64;

function isActive(pathname: string, to: string): boolean {
  return to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);
}

function SidebarCategories() {
  const { categories } = useCategories();
  const top = categories.filter((c) => c.parentId == null && c.archivedAt == null).sort((a, b) => a.sortOrder - b.sortOrder);
  if (top.length === 0) return null;
  return (
    <Stack gap={0} pl="lg">
      {top.map((c) => (
        <NavLink key={c.id} component={RouterNavLink} to={`/todos?category=${encodeURIComponent(c.id)}`} label={`${c.emoji ? `${c.emoji} ` : ''}${c.name}`} py={6} />
      ))}
    </Stack>
  );
}

export function AppLayout() {
  const desktop = useIsDesktop();
  const { pathname } = useLocation();
  const current = NAV_ITEMS.find((n) => isActive(pathname, n.to));
  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 248, breakpoint: '56.25em', collapsed: { mobile: true } }}
      footer={{ height: TAB_BAR_HEIGHT, collapsed: desktop }}
      padding="md"
    >
      <AppShell.Header style={{ borderBottom: `1px solid ${v('border')}`, background: v('surface') }}>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Text fw={600} size="lg">{desktop ? 'Duo' : current?.label ?? 'Duo'}</Text>
          <AvatarMenu />
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="sm" style={{ background: v('surface-muted'), borderRight: `1px solid ${v('border')}` }} aria-label="Main">
        {NAV_ITEMS.map((item) => (
          <div key={item.to}>
            <NavLink
              component={RouterNavLink}
              to={item.to}
              end={item.to === '/'}
              label={item.label}
              leftSection={<item.icon size={20} stroke={1.6} />}
              active={isActive(pathname, item.to)}
              mih={44}
            />
            {item.to === '/todos' ? <SidebarCategories /> : null}
          </div>
        ))}
      </AppShell.Navbar>

      <AppShell.Main>
        <Stack gap="sm" maw={960} mx="auto" pb={desktop ? 'xl' : 96}>
          <DemoPill />
          <StatusSlot />
          <Outlet />
        </Stack>
      </AppShell.Main>

      {!desktop ? (
        <AppShell.Footer
          component="nav"
          aria-label="Main"
          style={{ borderTop: `1px solid ${v('border')}`, background: v('surface'), paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          <Group h={TAB_BAR_HEIGHT} grow gap={0} wrap="nowrap">
            {NAV_ITEMS.map((item) => {
              const active = isActive(pathname, item.to);
              return (
                <UnstyledButton
                  key={item.to}
                  component={RouterNavLink}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  mih={44}
                  h="100%"
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, color: active ? v('accent') : v('text-muted') }}
                >
                  <item.icon size={22} stroke={1.6} />
                  <Text size="xs" fw={active ? 600 : 400} c="inherit">{item.label}</Text>
                </UnstyledButton>
              );
            })}
          </Group>
        </AppShell.Footer>
      ) : null}

      <Fab bottomOffset={desktop ? '24px' : `calc(${TAB_BAR_HEIGHT + 16}px + env(safe-area-inset-bottom))`} />
      <EditorHost />
    </AppShell>
  );
}
