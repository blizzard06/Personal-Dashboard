/**
 * Initials in the person's colour (never colour alone). 'ours' shows both initials on the shared colour.
 * Accessible name: the person's first name ("Asha", "Ben", "Asha and Ben").
 */
import { Box, Group, Tooltip } from '@mantine/core';
import type { Role } from '../../domain/types';
import { useProfiles } from '../../state/useProfiles';
import { personColorVar, v } from '../theme';

export interface PersonBadgeProps {
  who: Role | 'ours';
  size?: 'xs' | 'sm' | 'md';
  /** Show the first name next to the badge. */
  withName?: boolean;
  /** Visual-only (e.g. inside a labelled control). */
  decorative?: boolean;
}

const px = { xs: 18, sm: 24, md: 32 } as const;

export function PersonBadge({ who, size = 'sm', withName = false, decorative = false }: PersonBadgeProps) {
  const { nameOf, initialsOf } = useProfiles();
  const name = who === 'ours' ? `${nameOf('A')} and ${nameOf('B')}` : nameOf(who);
  const initials = who === 'ours' ? `${initialsOf('A').slice(0, 1)}${initialsOf('B').slice(0, 1)}` : initialsOf(who);
  const d = px[size];
  const badge = (
    <Box
      component="span"
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
        minWidth: d, height: d, padding: who === 'ours' ? '0 6px' : 0, borderRadius: d,
        background: personColorVar(who), color: v('on-person'),
        fontSize: size === 'md' ? 13 : 11, fontWeight: 600, letterSpacing: 0.2, lineHeight: 1,
      }}
    >
      {initials}
    </Box>
  );
  if (withName) {
    return (
      <Group gap={6} wrap="nowrap" component="span">
        {badge}
        <span>{name}</span>
      </Group>
    );
  }
  return decorative ? badge : <Tooltip label={name} openDelay={400}>{badge}</Tooltip>;
}

/** Several badges in a row (e.g. both assignees, or both people on a deduped event). */
export function PeopleBadges({ roles, size = 'sm' }: { roles: Role[]; size?: PersonBadgeProps['size'] }) {
  return (
    <Group gap={4} wrap="nowrap" component="span">
      {roles.map((r) => <PersonBadge key={r} who={r} size={size} />)}
    </Group>
  );
}
