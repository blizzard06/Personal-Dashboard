/** Category breadcrumb chip text: "💰 Money › Insurance" / "Uncategorised". */
import { Text, type TextProps } from '@mantine/core';
import { useCategories } from '../../state/useCategories';

export interface BreadcrumbProps extends Omit<TextProps, 'children'> {
  categoryId: string | null;
  withEmoji?: boolean;
}

export function Breadcrumb({ categoryId, withEmoji = true, ...textProps }: BreadcrumbProps) {
  const { partsFor } = useCategories();
  const parts = partsFor(categoryId);
  const label = parts.length === 0
    ? 'Uncategorised'
    : parts.map((c, i) => (withEmoji && i === 0 && c.emoji ? `${c.emoji} ${c.name}` : c.name)).join(' › ');
  return (
    <Text size="xs" c="dimmed" span {...textProps}>
      {label}
    </Text>
  );
}
