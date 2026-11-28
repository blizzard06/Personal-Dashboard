import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';
import { createFakeBackend, fakeTask } from '../../../test/fakeBackend';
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
        anchor="2026-11-18"
        onAnchorChange={() => {}}
        selected="2026-11-18"
        onSelect={() => {}}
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

  it('week view starts at the anchor and steps by a week', async () => {
    const onAnchor = vi.fn();
    renderWithProviders(
      <MonthWeekGrid view="week" onViewChange={() => {}} anchor="2026-11-28" onAnchorChange={onAnchor} selected="2026-11-28" onSelect={() => {}} events={[]} tasks={[]} timeZone="Europe/London" onOpenEvent={() => {}} />,
    );
    expect(await screen.findByText('28 Nov – 4 Dec 2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(onAnchor).toHaveBeenCalledWith('2026-12-05');
  });

  it('NEW-2: tapping a day heading selects it without moving the week', async () => {
    const onAnchor = vi.fn();
    const onSelect = vi.fn();
    renderWithProviders(
      <MonthWeekGrid view="week" onViewChange={() => {}} anchor="2026-11-30" onAnchorChange={onAnchor} selected="2026-11-30" onSelect={onSelect} events={[]} tasks={[]} timeZone="Europe/London" onOpenEvent={() => {}} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Select Thursday 3 December' }));
    expect(onSelect).toHaveBeenCalledWith('2026-12-03');
    expect(onAnchor).not.toHaveBeenCalled();
    expect(screen.getByText('30 Nov – 6 Dec 2026')).toBeInTheDocument();
  });

  it('NEW-1: shows a timed multi-day event on the later days of a week that starts after it began', async () => {
    const conf = merged(calEvent({ id: 'conf', iCalUID: 'conf', summary: 'Conference', start: { dateTime: '2026-11-29T09:00:00Z' }, end: { dateTime: '2026-12-02T17:00:00Z' } }));
    renderWithProviders(
      <MonthWeekGrid view="week" onViewChange={() => {}} anchor="2026-11-30" onAnchorChange={() => {}} selected="2026-11-30" onSelect={() => {}} events={[conf]} tasks={[]} timeZone="Europe/London" onOpenEvent={() => {}} />,
    );
    expect(await screen.findAllByText('Conference')).toHaveLength(3);
    expect(screen.getByText('→ 17:00')).toBeInTheDocument();
  });

  it("NEW-3: says when the visible days are outside the fetched window", async () => {
    renderWithProviders(
      <MonthWeekGrid view="month" onViewChange={() => {}} anchor="2026-09-10" onAnchorChange={() => {}} selected="2026-11-28" onSelect={() => {}} events={[]} tasks={[]} timeZone="Europe/London" onOpenEvent={() => {}} loaded={{ from: '2026-10-29', until: '2027-03-28' }} />,
    );
    expect(await screen.findByText("Events before 29 Oct aren't loaded. To-dos still show.")).toBeInTheDocument();
  });

  it('11: month to-do chips show the category breadcrumb too', async () => {
    const backend = createFakeBackend({ categories: [
      { id: 'money', name: 'Money', emoji: null, parentId: null, childCount: 1, sortOrder: 1, archivedAt: null, createdBy: 'A', updatedAt: '2026-11-28T09:00:00.000Z', deletedAt: null },
      { id: 'ins', name: 'Insurance', emoji: null, parentId: 'money', childCount: 0, sortOrder: 1, archivedAt: null, createdBy: 'A', updatedAt: '2026-11-28T09:00:00.000Z', deletedAt: null },
    ] });
    renderWithProviders(
      <MonthWeekGrid view="month" onViewChange={() => {}} anchor="2026-11-18" onAnchorChange={() => {}} selected="2026-11-18" onSelect={() => {}} events={[]} tasks={[fakeTask({ title: 'Renew cover', dueDate: '2026-11-20', categoryId: 'ins' })]} timeZone="Europe/London" onOpenEvent={() => {}} />,
      { backend },
    );
    expect(await screen.findByText(/Money › Insurance/)).toBeInTheDocument();
  });
});
