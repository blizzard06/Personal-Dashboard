import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';
import { fakeTask } from '../../../test/fakeBackend';
import { MonthWeekGrid } from '../MonthWeekGrid';
import { calEvent, merged } from './fixtures';

describe('MonthWeekGrid (CSS grid, read-only)', () => {
  it('renders events with badges and task chips, and opens an event on tap', async () => {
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
    expect(screen.getByRole('button', { name: /^To-do: Pay rent/ })).toBeInTheDocument();
    expect(screen.getByText('November 2026')).toBeInTheDocument();
    fireEvent.click(title);
    expect(onOpen).toHaveBeenCalledWith(m);
  });

  it('week view starts on the selected day and steps by a week', async () => {
    const onDate = vi.fn();
    renderWithProviders(
      <MonthWeekGrid view="week" onViewChange={() => {}} date="2026-11-28" onDateChange={onDate} events={[]} tasks={[]} timeZone="Europe/London" onOpenEvent={() => {}} />,
    );
    expect(await screen.findByText('28 Nov – 4 Dec 2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(onDate).toHaveBeenCalledWith('2026-12-05');
  });
});
