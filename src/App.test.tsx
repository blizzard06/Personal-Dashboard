import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { App } from './App';
import { renderWithProviders } from './test/render';
import { createFakeBackend } from './test/fakeBackend';

describe('App auth gate', () => {
  it('shows the Today page inside the layout for a member', async () => {
    renderWithProviders(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
    expect(screen.getByText(/Demo mode — example data/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add a to-do or event/ })).toBeInTheDocument();
    expect(document.title).toBe('Today · Duo');
  });

  it('names every page in the document title', async () => {
    const { titleForPath } = await import('./App');
    expect(titleForPath('/calendar')).toBe('Calendar · Duo');
    expect(titleForPath('/setup')).toBe('Setup & Health · Duo');
    expect(titleForPath('/nope')).toBe('Page not found · Duo');
  });

  it('shows sign-in when signed out', async () => {
    renderWithProviders(<App />, { backend: createFakeBackend({ session: null }) });
    expect(await screen.findByRole('button', { name: 'Sign in with Google' })).toBeInTheDocument();
  });

  it('shows the private page when not allowlisted', async () => {
    renderWithProviders(<App />, { backend: createFakeBackend({ session: { uid: 'x', email: 'eve@example.com', role: null, authTime: 0 } }) });
    expect(await screen.findByRole('heading', { name: 'This dashboard is private' })).toBeInTheDocument();
  });
});
