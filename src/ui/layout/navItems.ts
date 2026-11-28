import { IconCalendar, IconChecklist, IconFiles, IconSun } from '@tabler/icons-react';
import type { ComponentType } from 'react';

export interface NavItem { to: string; label: string; icon: ComponentType<{ size?: number; stroke?: number }> }

/** Bottom tabs (phone) and sidebar (desktop). Labels follow the glossary. */
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Today', icon: IconSun },
  { to: '/calendar', label: 'Calendar', icon: IconCalendar },
  { to: '/todos', label: 'To-dos', icon: IconChecklist },
  { to: '/docs', label: 'Docs', icon: IconFiles },
];
