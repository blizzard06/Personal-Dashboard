/** View filter: Ours / <A's name> / <B's name> / Everything (glossary; never A/B/Mine). */
import { Chip, Group } from '@mantine/core';
import type { CalendarView } from '../../domain/calendarMerge';
import { useProfiles } from '../../state/useProfiles';

export function FilterChips({ value, onChange }: { value: CalendarView; onChange: (v: CalendarView) => void }) {
  const { nameOf } = useProfiles();
  const options: { value: CalendarView; label: string }[] = [
    { value: 'ours', label: 'Ours' },
    { value: 'A', label: nameOf('A') },
    { value: 'B', label: nameOf('B') },
    { value: 'everything', label: 'Everything' },
  ];
  return (
    <Chip.Group multiple={false} value={value} onChange={(v) => onChange(v as CalendarView)}>
      <Group gap="xs" role="radiogroup" aria-label="Show calendar">
        {options.map((o) => (
          <Chip key={o.value} value={o.value} variant="outline" size="md" styles={{ label: { minHeight: 44, display: 'inline-flex', alignItems: 'center' } }}>
            {o.label}
          </Chip>
        ))}
      </Group>
    </Chip.Group>
  );
}
