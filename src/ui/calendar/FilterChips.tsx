/**
 * View filter: Ours / <A's name> / <B's name> / Everything (glossary; never A/B/Mine).
 * A segmented control so all four fit on one row on a phone (radios, ≥44px tall).
 */
import { SegmentedControl } from '@mantine/core';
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
    <SegmentedControl
      fullWidth
      value={value}
      onChange={(v) => onChange(v as CalendarView)}
      data={options}
      aria-label="Show calendar"
      styles={{ label: { minHeight: 36, display: 'flex', alignItems: 'center', justifyContent: 'center' }, root: { maxWidth: 520 } }}
    />
  );
}
