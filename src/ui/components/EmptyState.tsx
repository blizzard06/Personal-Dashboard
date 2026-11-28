/** Calm empty state with an optional action ("Nothing due today" + "Add a to-do"). */
import { Button, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: { label: string; onClick: () => void } | ReactNode;
}

function isActionObj(a: EmptyStateProps['action']): a is { label: string; onClick: () => void } {
  return typeof a === 'object' && a != null && 'label' in a && 'onClick' in a;
}

export function EmptyState({ title, description, icon, action }: EmptyStateProps) {
  return (
    <Stack align="center" gap="xs" py="xl" px="md" ta="center">
      {icon ? <div aria-hidden="true" style={{ color: 'var(--duo-text-muted)' }}>{icon}</div> : null}
      <Title order={3}>{title}</Title>
      {description ? <Text c="dimmed" size="sm" maw={360}>{description}</Text> : null}
      {isActionObj(action) ? (
        <Button variant="light" mt="xs" onClick={action.onClick} mih={44}>{action.label}</Button>
      ) : action ?? null}
    </Stack>
  );
}
