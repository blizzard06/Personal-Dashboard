import { describe, expect, it } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '../../../test/render';
import { createFakeBackend, fakeProfile, fakeTask } from '../../../test/fakeBackend';
import { googleSignals } from '../../../state/signals';
import { AppLayout } from '../AppLayout';

function Shell() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<h1>Home page</h1>} />
        <Route path="settings" element={<h1>Settings page</h1>} />
      </Route>
    </Routes>
  );
}

describe('AppLayout', () => {
  it('shows bottom tabs, the demo pill, a skip link and the + chooser', async () => {
    renderWithProviders(<Shell />);
    expect(await screen.findByRole('heading', { name: 'Home page' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main-content');
    expect(screen.getByText(/Demo mode — example data/)).toBeInTheDocument();
    for (const tab of ['Today', 'Calendar', 'To-dos', 'Docs']) expect(screen.getAllByRole('link', { name: tab }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Add a to-do or event' }));
    expect(await screen.findByRole('menuitem', { name: 'To-do' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Event' })).toBeInTheDocument();
  });

  it('puts + in the phone tab bar (never floating over content) and renders no hidden sidebar', async () => {
    renderWithProviders(<Shell />, { route: '/settings' });
    expect(await screen.findByRole('heading', { name: 'Settings page' })).toBeInTheDocument();
    const tabs = screen.getByRole('navigation', { name: 'Tabs' });
    expect(within(tabs).getByRole('button', { name: 'Add a to-do or event' })).toBeInTheDocument();
    // Phone: the desktop sidebar is not in the DOM, so there are no invisible focus stops.
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });

  it('shows only the top status in the slot and counts the rest on the avatar', async () => {
    const backend = createFakeBackend({
      profiles: { A: fakeProfile('A', { deadlinesCalendarId: 'dl-a' }), B: fakeProfile('B', { deadlinesCalendarId: 'dl-b' }) },
      tasks: [fakeTask({ list: 'A', assignees: ['A'], dueDate: '2026-12-01', alerts: { A: { calendarId: null, eventId: null, version: 1, state: 'error', lastError: 'x', syncedAt: null } } })],
    });
    googleSignals.setProblem({ kind: 'auth', set: 'calendar' });
    try {
      renderWithProviders(<Shell />, { backend });
      expect(await screen.findByRole('button', { name: 'Reconnect Google' })).toBeInTheDocument();
      expect(screen.queryByText(/Alert not set for 1 to-do/)).not.toBeInTheDocument();
      const avatar = screen.getByRole('button', { name: /Account menu for Asha, 1 more to check/ });
      fireEvent.click(avatar);
      expect(await screen.findByText('Alert not set for 1 to-do — tap to fix')).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: /Setup & Health/ })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: /Sign out/ })).toBeInTheDocument();
    } finally {
      googleSignals.clear();
    }
  });
});
