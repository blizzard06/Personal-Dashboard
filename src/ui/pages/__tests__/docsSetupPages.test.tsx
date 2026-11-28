/** Settings, Sign-in, Private, NotFound, Setup & Health (OWNER: ui-docs-setup-builder). */
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CalendarListEntry } from '../../../services/backend';
import { renderWithProviders } from '../../../test/render';
import { createFakeBackend, fakeProfile, fakeTask } from '../../../test/fakeBackend';
import { DEFAULT_HOUSEHOLD } from '../../../domain/defaults';
import { healthSignals } from '../../../state/signals';
import '../../documents/__tests__/fixtures';
import { SettingsPage } from '../SettingsPage';
import { SignInPage } from '../SignInPage';
import { PrivatePage } from '../PrivatePage';
import { NotFound } from '../NotFound';
import { SetupHealthPage } from '../SetupHealthPage';

describe('SignInPage', () => {
  it('has one Sign in with Google button that calls signIn', async () => {
    const backend = createFakeBackend({ session: null });
    const signIn = vi.spyOn(backend.auth, 'signIn');
    renderWithProviders(<SignInPage />, { backend, route: '/signin' });
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in with Google' }));
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/only for your name and email/)).toBeInTheDocument();
  });
});

describe('PrivatePage', () => {
  it('says the dashboard is private and signs out', async () => {
    const backend = createFakeBackend({ session: { uid: 'x', email: 'eve@example.com', role: null, authTime: 1 } });
    const signOut = vi.spyOn(backend.auth, 'signOut');
    renderWithProviders(<PrivatePage />, { backend, route: '/private' });
    const heading = screen.getByRole('heading', { name: 'This dashboard is private' });
    expect(heading).toHaveTextContent('This dashboard is private.');
    expect(screen.getByText(/eve@example.com/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
  });
});

describe('NotFound', () => {
  it('links back to Today', () => {
    renderWithProviders(<NotFound />, { route: '/nope' });
    expect(screen.getByRole('link', { name: 'Go to Today' })).toHaveAttribute('href', '/');
  });
});

describe('SettingsPage', () => {
  it('exports a JSON backup and records lastExportAt', async () => {
    const backend = createFakeBackend({ tasks: [fakeTask({ title: 'Pay the council tax' })] });
    const updateHousehold = vi.spyOn(backend.store, 'updateHousehold');
    const createUrl = vi.spyOn(URL, 'createObjectURL');
    renderWithProviders(<SettingsPage />, { backend, route: '/settings' });
    expect(screen.getByText('No backup exported yet.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Download backup (JSON)' }));
    expect(createUrl).toHaveBeenCalled();
    await waitFor(() => expect(updateHousehold).toHaveBeenCalledWith({ lastExportAt: expect.any(String) }));
    expect(await screen.findByText(/Last export just now/)).toBeInTheDocument();
  });

  it('restores a recently deleted to-do', async () => {
    const backend = createFakeBackend({ tasks: [fakeTask({ id: 't1', title: 'Old job', deletedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() })] });
    const restore = vi.spyOn(backend.store, 'restoreTask');
    renderWithProviders(<SettingsPage />, { backend, route: '/settings' });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Restore Old job' }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith('t1'));
  });

  it('saves the profile and shows About + demo controls', async () => {
    const backend = createFakeBackend();
    const updateMine = vi.spyOn(backend.store, 'updateMyProfile');
    const viewAs = vi.spyOn(backend.demo!, 'viewAs');
    renderWithProviders(<SettingsPage />, { backend, route: '/settings' });
    const user = userEvent.setup();
    const name = screen.getByLabelText('First name');
    await user.clear(name);
    await user.type(name, 'Ash');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() => expect(updateMine).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'Ash', defaultAlertTime: '09:00' })));
    expect(screen.getByText('This app is intentionally unverified.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset demo data' })).toBeInTheDocument();
    await user.click(screen.getByText('Ben'));
    expect(viewAs).toHaveBeenCalledWith('B');
  });

  it('signs out other devices after confirming', async () => {
    const backend = createFakeBackend();
    const spy = vi.spyOn(backend.store, 'signOutOtherDevices');
    renderWithProviders(<SettingsPage />, { backend, route: '/settings' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Sign out other devices' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Sign out other devices' }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  });
});

const CALS: CalendarListEntry[] = [
  { id: 'asha@example.com', summary: 'asha@example.com', accessRole: 'owner', primary: true, selected: true, hidden: false, defaultReminders: [] },
  { id: 'dl-a', summary: 'Deadlines · Asha', accessRole: 'owner', primary: false, selected: true, hidden: false, defaultReminders: [] },
  { id: 'dl-b', summary: 'Deadlines · Ben', accessRole: 'writer', primary: false, selected: true, hidden: false, defaultReminders: [] },
  { id: 'ours', summary: 'Ours', accessRole: 'writer', primary: false, selected: true, hidden: false, defaultReminders: [{ method: 'popup', minutes: 30 }] },
  { id: 'ben@example.com', summary: 'ben@example.com', accessRole: 'reader', primary: false, selected: true, hidden: false, defaultReminders: [] },
];

describe('SetupHealthPage', () => {
  it('runs the read checks once connected, shows red rows with How to fix, and reports the red count', async () => {
    const backend = createFakeBackend({
      profiles: {
        A: fakeProfile('A', { deadlinesCalendarId: 'dl-a', primaryCalendarId: 'asha@example.com' }),
        B: fakeProfile('B', { deadlinesCalendarId: 'dl-b', primaryCalendarId: 'ben@example.com' }),
      },
      household: { ...DEFAULT_HOUSEHOLD, oursCalendarId: 'ours' },
    });
    vi.spyOn(backend.calendar, 'listCalendars').mockResolvedValue(CALS);
    await backend.tokens.getToken('calendar', { interactive: true });
    renderWithProviders(<SetupHealthPage />, { backend, route: '/setup' });
    const row = await screen.findByText('Your Deadlines calendar has pop-up reminders');
    const li = row.closest('li') as HTMLElement;
    await waitFor(() => expect(li).toHaveAttribute('data-state', 'red'));
    expect(within(li).getByText(/no pop-up reminders/)).toBeInTheDocument();
    expect(within(li).getByRole('button', { name: 'How to fix' })).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(healthSignals.get()).toBeGreaterThan(0));
    // Partner's primary readable (probe ok) → green.
    const partnerRow = screen.getByText("You can read Ben's calendar").closest('li') as HTMLElement;
    await waitFor(() => expect(partnerRow).toHaveAttribute('data-state', 'green'));
  });

  it('write test on the partner\'s Deadlines inserts an event in the past and deletes it', async () => {
    const backend = createFakeBackend({
      profiles: { A: fakeProfile('A', { deadlinesCalendarId: 'dl-a' }), B: fakeProfile('B', { deadlinesCalendarId: 'dl-b' }) },
    });
    vi.spyOn(backend.calendar, 'listCalendars').mockResolvedValue(CALS);
    const insert = vi.spyOn(backend.calendar, 'insertEvent');
    const del = vi.spyOn(backend.calendar, 'deleteEvent');
    await backend.tokens.getToken('calendar', { interactive: true });
    renderWithProviders(<SetupHealthPage />, { backend, route: '/setup' });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Run the write test' }));
    await waitFor(() => expect(del).toHaveBeenCalledTimes(1));
    expect(insert.mock.calls[0]![0]).toBe('dl-b');
    const start = (insert.mock.calls[0]![1].start as { dateTime: string }).dateTime;
    expect(start < new Date().toISOString()).toBe(true);
    const row = screen.getByText("You can set alerts on Ben's Deadlines calendar").closest('li') as HTMLElement;
    await waitFor(() => expect(row).toHaveAttribute('data-state', 'green'));
  });

  it('test pop-up: inserts with explicit overrides, "It arrived" deletes it and records the time', async () => {
    const backend = createFakeBackend({
      profiles: { A: fakeProfile('A', { deadlinesCalendarId: 'dl-a' }), B: fakeProfile('B') },
      household: { ...DEFAULT_HOUSEHOLD, oursCalendarId: 'ours' },
    });
    vi.spyOn(backend.calendar, 'listCalendars').mockResolvedValue(CALS);
    const insert = vi.spyOn(backend.calendar, 'insertEvent');
    const del = vi.spyOn(backend.calendar, 'deleteEvent');
    const updateMine = vi.spyOn(backend.store, 'updateMyProfile');
    await backend.tokens.getToken('calendar', { interactive: true });
    renderWithProviders(<SetupHealthPage />, { backend, route: '/setup' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Step 5: Send yourself a test pop-up/ }));
    await user.click(await screen.findByRole('button', { name: 'Send me a test pop-up' }));
    await waitFor(() => expect(insert).toHaveBeenCalled());
    const [calId, body] = insert.mock.calls[0]!;
    expect(calId).toBe('dl-a');
    expect(body.reminders).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 1 }, { method: 'email', minutes: 1 }] });
    await user.click(await screen.findByRole('button', { name: 'It arrived' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('dl-a', expect.any(String)));
    await waitFor(() => expect(updateMine).toHaveBeenCalledWith(expect.objectContaining({ lastTestPopupConfirmedAt: expect.any(String) })));
  });

  it('match step saves my Deadlines, Ours and ticked extra calendars', async () => {
    const backend = createFakeBackend({ profiles: { A: fakeProfile('A'), B: fakeProfile('B') }, household: { ...DEFAULT_HOUSEHOLD } });
    vi.spyOn(backend.calendar, 'listCalendars').mockResolvedValue([
      ...CALS, { id: 'work', summary: 'Asha · Work', accessRole: 'owner', primary: false, selected: true, hidden: false, defaultReminders: [] },
    ]);
    const updateMine = vi.spyOn(backend.store, 'updateMyProfile');
    const updateHousehold = vi.spyOn(backend.store, 'updateHousehold');
    await backend.tokens.getToken('calendar', { interactive: true });
    renderWithProviders(<SetupHealthPage />, { backend, route: '/setup' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Step 4: Match your calendars/ }));
    await user.click(await screen.findByRole('checkbox', { name: 'Asha · Work' }));
    await user.click(screen.getByRole('button', { name: 'Save these calendars' }));
    await waitFor(() => expect(updateMine).toHaveBeenCalledWith({ deadlinesCalendarId: 'dl-a', primaryCalendarId: 'asha@example.com', extraCalendarIds: ['work'] }));
    expect(updateHousehold).toHaveBeenCalledWith({ oursCalendarId: 'ours', oursCalendarOwner: 'B' });
  });
});
