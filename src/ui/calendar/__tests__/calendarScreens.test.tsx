import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CalEvent } from '../../../domain/types';
import { createFakeBackend, fakeProfile, fakeTask } from '../../../test/fakeBackend';
import { renderWithProviders } from '../../../test/render';
import { DEFAULT_HOUSEHOLD } from '../../../domain/defaults';
import { addDays, todayISO } from '../../../domain/time';
import { CalendarPage } from '../../pages/CalendarPage';
import { TodayPage } from '../../pages/TodayPage';
import { EventSheet } from '../EventSheet';
import { pendingDeletes } from '../pendingDeletes';
import { calEvent, merged } from './fixtures';

// jsdom has no document.fonts; Mantine's autosize Textarea listens to it.
if (!('fonts' in document)) {
  Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener: () => {}, removeEventListener: () => {} } });
}

const zone = 'Europe/London';
const today = todayISO(zone);
const at = (date: string, hh: string) => `${date}T${hh}:00:00Z`;

function setup(opts: { events?: CalEvent[]; token?: boolean; tasks?: ReturnType<typeof fakeTask>[] } = {}) {
  const backend = createFakeBackend({
    profiles: {
      A: fakeProfile('A', { primaryCalendarId: 'asha@example.com', deadlinesCalendarId: 'dl-a', googleSub: 'sub-1' }),
      B: fakeProfile('B', { primaryCalendarId: 'ben@example.com', deadlinesCalendarId: 'dl-b' }),
    },
    household: { ...DEFAULT_HOUSEHOLD, oursCalendarId: 'ours-cal' },
    tasks: opts.tasks ?? [],
  });
  const events = opts.events ?? [];
  backend.calendar.listEvents = vi.fn(async (calendarId: string) => events.filter((e) => e.calendarId === calendarId));
  return backend;
}

async function grant(backend: ReturnType<typeof setup>) {
  await backend.tokens.getToken('calendar', { interactive: true });
}

afterEach(() => pendingDeletes.reset());

describe('TodayPage', () => {
  it('groups my to-dos, collapses the partner’s overdue, and loads the calendar inside the tap', async () => {
    const backend = setup({
      tasks: [
        fakeTask({ title: 'Renew passport', list: 'A', assignees: ['A'], dueDate: addDays(today, -2) }),
        fakeTask({ title: 'Call plumber', list: 'ours', assignees: ['A', 'B'], dueDate: today, dueTime: '23:59' }),
        fakeTask({ title: 'Book MOT', list: 'A', assignees: ['A'], dueDate: addDays(today, 3) }),
        fakeTask({ title: 'Ben’s tax return', list: 'B', assignees: ['B'], dueDate: addDays(today, -1) }),
      ],
      events: [calEvent({ id: 'e1', summary: 'Lunch with Sam', start: { dateTime: at(today, '12') }, end: { dateTime: at(today, '13') } })],
    });
    renderWithProviders(<TodayPage />, { backend });

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Overdue' })).toHaveTextContent('Renew passport');
    expect(screen.getByRole('region', { name: 'Due today' })).toHaveTextContent('Call plumber');
    expect(screen.getByRole('region', { name: 'Next 7 days' })).toHaveTextContent('Book MOT');

    const toggle = screen.getByRole('button', { name: 'Ben’s overdue (1)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    const spy = vi.spyOn(backend.tokens, 'getToken');
    fireEvent.click(await screen.findByRole('button', { name: 'Load calendar' }));
    // Synchronous: the Google popup must open inside the tap.
    expect(spy).toHaveBeenCalledWith('calendar', { interactive: true });
    expect(await screen.findByRole('button', { name: /Lunch with Sam/ })).toBeInTheDocument();
  });

  it('shows an empty state with an action when nothing is due', async () => {
    const backend = setup();
    renderWithProviders(<TodayPage />, { backend });
    expect(await screen.findByText('Nothing due this week')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a to-do' })).toBeInTheDocument();
  });

  it('shows the waiting-for-partner card when the partner is not set up', async () => {
    const backend = createFakeBackend({ profiles: { A: fakeProfile('A') } });
    renderWithProviders(<TodayPage />, { backend });
    expect(await screen.findByText(/Ben won’t be reminded about to-dos until they finish setup/)).toBeInTheDocument();
  });
});

describe('CalendarPage (agenda)', () => {
  const joint = (cal: string, source: 'A' | 'B') => calEvent({ id: `j-${source}`, calendarId: cal, source, summary: 'Wedding', iCalUID: 'joint', organizerSelf: false, start: { dateTime: at(today, '15') }, end: { dateTime: at(today, '16') } });
  const events = [
    joint('asha@example.com', 'A'),
    joint('ben@example.com', 'B'),
    calEvent({ id: 'd1', iCalUID: 'd1', summary: 'Book club', selfResponse: 'declined', start: { dateTime: at(today, '18') }, end: { dateTime: at(today, '19') } }),
    calEvent({ id: 'p1', iCalUID: 'p1', calendarId: 'ben@example.com', source: 'B', summary: '', isPrivateHidden: true, start: { dateTime: at(today, '10') }, end: { dateTime: at(today, '11') } }),
    calEvent({ id: 'o1', iCalUID: 'o1', calendarId: 'ours-cal', source: 'ours', summary: 'Date night', start: { dateTime: at(addDays(today, 1), '19') }, end: { dateTime: at(addDays(today, 1), '21') } }),
  ];

  it('dedupes with both initials, strikes declined, labels private, shows task chips and filters', async () => {
    const backend = setup({ events, tasks: [fakeTask({ title: 'Pay rent', list: 'ours', dueDate: addDays(today, 1) })] });
    await grant(backend);
    renderWithProviders(<CalendarPage />, { backend, route: '/calendar' });

    const wedding = await screen.findByRole('button', { name: /^Wedding,.*Asha, Ben/ });
    expect(screen.getAllByRole('button', { name: /^Wedding/ })).toHaveLength(1);
    expect(wedding).toBeInTheDocument();

    const declined = screen.getByRole('button', { name: /Book club.*declined/ });
    expect(within(declined).getByText('Book club')).toHaveStyle({ textDecoration: 'line-through' });
    expect(screen.getByRole('button', { name: /^Private \(details hidden\)/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^To-do: Pay rent/ })).toBeInTheDocument();

    expect(screen.getByRole('radio', { name: 'Asha' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Ben' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Ours' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Wedding/ })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^Date night/ })).toBeInTheDocument();
  });

  it('shows the Load calendar placeholder without a token', async () => {
    const backend = setup({ events });
    renderWithProviders(<CalendarPage />, { backend, route: '/calendar' });
    expect(await screen.findByRole('button', { name: 'Load calendar' })).toBeInTheDocument();
  });
});

describe('EventSheet', () => {
  it('keeps the partner’s events read-only with a safe Google Calendar link', async () => {
    const backend = setup();
    const ev = calEvent({ calendarId: 'ben@example.com', source: 'B', summary: 'Ben’s gym' });
    renderWithProviders(<EventSheet opened request={{ mode: 'view', merged: merged(ev) }} onClose={() => {}} />, { backend });
    expect(await screen.findByText(/only Ben can change it/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Open in Google Calendar' });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('button', { name: /Edit event/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
  });

  it('creates an event, starting the Google grant synchronously in the Save tap', async () => {
    const backend = setup();
    const getToken = vi.spyOn(backend.tokens, 'getToken');
    const insert = vi.spyOn(backend.calendar, 'insertEvent');
    const onClose = vi.fn();
    renderWithProviders(<EventSheet opened request={{ mode: 'create', defaults: { date: '2026-12-05', time: '18:00' } }} onClose={onClose} />, { backend });
    fireEvent.change(await screen.findByRole('textbox', { name: /Title/ }), { target: { value: 'Dinner at Mum’s' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add event' }));
    expect(getToken).toHaveBeenCalledWith('calendar', { interactive: true });
    await waitFor(() => expect(insert).toHaveBeenCalled());
    expect(insert).toHaveBeenCalledWith('asha@example.com', expect.objectContaining({
      summary: 'Dinner at Mum’s',
      start: { dateTime: '2026-12-05T18:00:00', timeZone: zone },
      end: { dateTime: '2026-12-05T19:00:00', timeZone: zone },
      reminders: { useDefault: true },
    }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('shares a repeating event: move disabled with a reason, series choice patches the parent', async () => {
    const backend = setup();
    await grant(backend);
    const patch = vi.spyOn(backend.calendar, 'patchEvent');
    const ev = calEvent({ id: 'inst1', recurringEventId: 'series1', summary: 'Yoga' });
    renderWithProviders(<EventSheet opened request={{ mode: 'view', merged: merged(ev) }} onClose={() => {}} />, { backend });

    fireEvent.click(await screen.findByRole('button', { name: 'Share with Ben' }));
    expect(screen.getByText(/Stays on my calendar and shows in the dashboard’s Ours view only. Ben gets no reminder./)).toBeInTheDocument();
    const show = screen.getByRole('radio', { name: /Show it in Ours here/ });
    expect(show).toBeChecked();
    expect(screen.getByRole('radio', { name: /Move it to Ours/ })).toBeDisabled();
    expect(screen.getByText(/Repeating events can.t be moved/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'All events in the series' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show in Ours' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('asha@example.com', 'series1', { extendedProperties: { private: { showOnShared: '1' } } }));
  });

  it('offers Move it to Ours for my own one-off event with the consequence copy', async () => {
    const backend = setup();
    await grant(backend);
    const move = vi.spyOn(backend.calendar, 'moveEvent');
    renderWithProviders(<EventSheet opened request={{ mode: 'share', event: calEvent({ id: 'solo' }) }} onClose={() => {}} />, { backend });
    const moveRadio = await screen.findByRole('radio', { name: /Move it to Ours/ });
    expect(moveRadio).toBeEnabled();
    expect(screen.getByText('Shows in Google Calendar too. Both of us get reminders. Leaves my calendar.')).toBeInTheDocument();
    fireEvent.click(moveRadio);
    fireEvent.click(screen.getByRole('button', { name: 'Move to Ours' }));
    await waitFor(() => expect(move).toHaveBeenCalledWith('asha@example.com', 'solo', 'ours-cal'));
  });

  it('deletes with Undo: hidden at once, and Undo cancels the Google delete', async () => {
    const backend = setup();
    await grant(backend);
    const del = vi.spyOn(backend.calendar, 'deleteEvent');
    const onClose = vi.fn();
    renderWithProviders(<EventSheet opened request={{ mode: 'view', merged: merged(calEvent({ id: 'gone' })) }} onClose={onClose} />, { backend });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete event' }));
    expect(onClose).toHaveBeenCalled();
    expect(pendingDeletes.get().has('asha@example.com|gone')).toBe(true);
    expect(del).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Undo' })); });
    expect(pendingDeletes.get().has('asha@example.com|gone')).toBe(false);
    expect(del).not.toHaveBeenCalled();
  });
});
