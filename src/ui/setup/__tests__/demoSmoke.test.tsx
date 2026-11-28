/**
 * Smoke test of Docs, Setup & Health and Settings against the REAL demo backend (in memory, no
 * latency, no storage). OWNER: ui-docs-setup-builder.
 */
import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createDemoBackend } from '../../../services/demo/demoBackend';
import { renderWithProviders } from '../../../test/render';
import '../../documents/__tests__/fixtures';
import { DocumentsPage } from '../../pages/DocumentsPage';
import { SetupHealthPage } from '../../pages/SetupHealthPage';
import { SettingsPage } from '../../pages/SettingsPage';

async function signedInDemo() {
  const backend = createDemoBackend({ storage: null, latencyMs: 0 });
  if (!backend.auth.current()) await backend.auth.signIn();
  return backend;
}

describe('demo smoke', () => {
  it('Docs shows the seeded documents with Identity first', async () => {
    const backend = await signedInDemo();
    renderWithProviders(<DocumentsPage />, { backend, route: '/docs' });
    const identity = await screen.findByRole('heading', { level: 2, name: /^Identity/ });
    expect(identity).toBeInTheDocument();
    expect(screen.getAllByRole('article').length).toBeGreaterThanOrEqual(2);
  });

  it('Setup & Health runs its checks after connecting, including Drive permissions', async () => {
    const backend = await signedInDemo();
    await backend.tokens.getToken('calendar', { interactive: true });
    await backend.tokens.getToken('drive', { interactive: true });
    renderWithProviders(<SetupHealthPage />, { backend, route: '/setup' });
    const deadlines = (await screen.findByText('Your Deadlines calendar has pop-up reminders')).closest('li') as HTMLElement;
    await waitFor(() => expect(deadlines.getAttribute('data-state')).not.toBe('unknown'));
    const drive = screen.getByText(/Your Drive documents are shared only with/).closest('li') as HTMLElement;
    await waitFor(() => expect(['green', 'red']).toContain(drive.getAttribute('data-state')));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Run the write test' }));
    const write = screen.getByText(/You can set alerts on .*'s Deadlines calendar/).closest('li') as HTMLElement;
    await waitFor(() => expect(write).toHaveAttribute('data-state', 'green'));
  });

  it('Settings renders with demo controls', async () => {
    const backend = await signedInDemo();
    renderWithProviders(<SettingsPage />, { backend, route: '/settings' });
    expect(await screen.findByRole('button', { name: 'Reset demo data' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Export backup' })).toBeInTheDocument();
  });
});
