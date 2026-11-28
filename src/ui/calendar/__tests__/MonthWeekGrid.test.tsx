import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';
import { fakeTask } from '../../../test/fakeBackend';
import { MonthWeekGrid } from '../MonthWeekGrid';
import { calEvent, merged } from './fixtures';

describe('MonthWeekGrid (@mantine/schedule, read-only)', () => {
  it('renders events with initials and task chips, and opens an event on tap', async () => {
    const onOpen = vi.fn();
    const m = merged(calEvent({ summary: 'Dentist', start: { dateTime: '2026-11-18T09:00:00Z' }, end: { dateTime: '2026-11-18T10:00:00Z' } }));
    renderWithProviders(
      <MonthWeekGrid
        view="month"
        onViewChange={() => {}}
        date="2026-11-18"
        onDateChange={() => {}}
        events={[m]}
        tasks={[fakeTask({ title: 'Pay rent', dueDate: '2026-11-20' })]}
        timeZone="Europe/London"
        onOpenEvent={onOpen}
      />,
    );
    const title = await screen.findByText('Dentist');
    expect(screen.getByText('To-do: Pay rent')).toBeInTheDocument();
    fireEvent.click(title);
    expect(onOpen).toHaveBeenCalledWith(m);
  });
});

describe('weekStartTime', () => {
  it('starts at 07:00 unless a timed item starts earlier; all-day items do not count', async () => {
    const { weekStartTime } = await import('../MonthWeekGrid');
    expect(weekStartTime([])).toBe('07:00:00');
    expect(weekStartTime([{ start: '2026-11-28 00:00:00', end: '2026-11-29 00:00:00' }])).toBe('07:00:00');
    expect(weekStartTime([{ start: '2026-11-28 05:30:00', end: '2026-11-28 06:30:00' }])).toBe('05:00:00');
    expect(weekStartTime([{ start: '2026-11-28 00:15:00', end: '2026-11-28 01:00:00' }])).toBe('00:00:00');
  });
});
