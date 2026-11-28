/**
 * App shell. OWNER: ui-calendar-builder.
 * Phone: header (app name, DemoPill, avatar), StatusSlot, page (its own h1), bottom tabs (≥44px)
 * with "+" as the raised centre item (Today, Calendar, +, To-dos, Docs), so it never covers content.
 * Desktop ≥900px: left sidebar with the same items (+ the two-level category tree under To-dos),
 * "+ New" in the header, no bottom tabs. The sidebar is not rendered at all on phones (no hidden
 * focus stops). A "Skip to content" link comes first for keyboard users.
 */
import { AppShell, Group, NavLink, ScrollArea, Stack, Text, UnstyledButton } from '@mantine/core';
import { Link, NavLink as RouterNavLink, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { NAV_ITEMS } from './navItems';
import { AvatarMenu } from './AvatarMenu';
import { DemoPill } from './DemoPill';
import { StatusSlot } from './StatusSlot';
import { Fab } from './Fab';
import { EditorHost } from './EditorHost';
import { useIsDesktop } from '../components/ResponsiveSheet';
import { useCategories } from '../../state/useCategories';
import { v } from '../theme';
import './layout.css';

const TAB_BAR_HEIGHT = 64;
/** Routes where "+" would only get in the way. */
const NO_FAB = ['/setup', '/settings'];

function isActive(pathname: string, to: string): boolean {
  return to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);
}

function label(name: string, emoji: string | null): string {
  return `${emoji ? `${emoji} ` : ''}${name}`;
}

function SidebarCategories() {
  const { tree } = useCategories();
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const current = pathname === '/todos' ? params.get('category') : null;
  if (tree.length === 0) return null;
  const href = (id: string) => `/todos?category=${encodeURIComponent(id)}`;
  return (
    <Stack gap={0} pl="md" component="ul" style={{ listStyle: 'none', margin: 0 }} aria-label="Categories">
      {tree.map(({ category, children }) => (
        <li key={category.id}>
          <NavLink component={Link} to={href(category.id)} label={label(category.name, category.emoji)} active={current === category.id} py={6} mih={36} />
          {children.length > 0 ? (
            <Stack gap={0} pl="md" component="ul" style={{ listStyle: 'none', margin: 0 }}>
              {children.map((c) => (
                <li key={c.id}>
                  <NavLink component={Link} to={href(c.id)} label={label(c.name, c.emoji)} active={current === c.id} py={4} mih={32} fz={13} />
                </li>
              ))}
            </Stack>
          ) : null}
        </li>
      ))}
    </Stack>
  );
}

export function AppLayout() {
  const desktop = useIsDesktop();
  const { pathname } = useLocation();
  const showFab = !NO_FAB.some((p) => isActive(pathname, p));

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={desktop ? { width: 248, breakpoint: '56.25em' } : undefined}
      footer={{ height: TAB_BAR_HEIGHT, collapsed: desktop }}
      padding="md"
    >
      <a href="#main-content" className="duo-skip-link">Skip to content</a>
      <AppShell.Header style={{ borderBottom: `1px solid ${v('border')}`, background: v('surface') }}>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap" gap="sm">
          {/* The page's own h1 names the page, so the header only carries the app name. */}
          <Text fw={600} size="lg" component="span" style={{ flexShrink: 0 }}>{desktop ? 'Duo Dashboard' : 'Duo'}</Text>
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
            <DemoPill compact={!desktop} />
            {desktop && showFab ? <Fab variant="header" /> : null}
            <AvatarMenu />
          </Group>
        </Group>
      </AppShell.Header>

      {desktop ? (
      <AppShell.Navbar p="sm" style={{ background: v('surface-muted'), borderRight: `1px solid ${v('border')}` }} component="nav" aria-label="Main" className="duo-nav">
        <ScrollArea type="auto" style={{ flex: 1 }}>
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
                fw={500}
              />
              {item.to === '/todos' ? <SidebarCategories /> : null}
            </div>
          ))}
        </ScrollArea>
      </AppShell.Navbar>
      ) : null}

      <AppShell.Main>
        <Stack gap="sm" maw={960} mx="auto" pb="md" id="main-content" tabIndex={-1} style={{ outline: 'none' }}>
          <StatusSlot />
          <Outlet />
        </Stack>
      </AppShell.Main>

      {!desktop ? (
        <AppShell.Footer
          component="nav"
          aria-label="Tabs"
          style={{ borderTop: `1px solid ${v('border')}`, background: v('surface'), paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          <Group h={TAB_BAR_HEIGHT} grow gap={0} wrap="nowrap">
            {NAV_ITEMS.flatMap((item, i) => {
              const active = isActive(pathname, item.to);
              const tab = (
                <UnstyledButton
                  key={item.to}
                  component={RouterNavLink}
                  to={item.to}
                  end={item.to === '/'}
                  aria-current={active ? 'page' : undefined}
                  mih={44}
                  h="100%"
                  className="duo-tab"
                  data-active={active || undefined}
                >
                  <item.icon size={22} stroke={active ? 2 : 1.6} />
                  <Text size="xs" fw={active ? 600 : 400} c="inherit">{item.label}</Text>
                </UnstyledButton>
              );
              // "+" sits in the middle of the bar (after Calendar).
              return i === 1 ? [tab, <div key="add" className="duo-tab duo-tab-addslot"><Fab variant="tab" /></div>] : [tab];
            })}
          </Group>
        </AppShell.Footer>
      ) : null}

      <EditorHost />
    </AppShell>
  );
}
