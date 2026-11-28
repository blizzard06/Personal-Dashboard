/** Loading skeleton for lists (shown until the first non-cache snapshot). */
import { Group, Skeleton, Stack } from '@mantine/core';

export function ListSkeleton({ rows = 4, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <Stack gap="sm" aria-busy="true" aria-label={label} py="sm">
      {Array.from({ length: rows }, (_, i) => (
        <Group key={i} gap="sm" wrap="nowrap">
          <Skeleton height={24} width={24} radius="xl" />
          <Stack gap={6} style={{ flex: 1 }}>
            <Skeleton height={12} width={`${70 - (i % 3) * 15}%`} radius="sm" />
            <Skeleton height={10} width="35%" radius="sm" />
          </Stack>
        </Group>
      ))}
    </Stack>
  );
}
