/** Google tokens are dropped when the Firebase session ends or changes by any route (live mode). */
import { describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../test/render';
import { createFakeBackend } from '../../test/fakeBackend';

describe('session change', () => {
  it('disconnects Google when another person signs in (e.g. sign-out + sign-in in another tab)', async () => {
    const fake = createFakeBackend();
    const backend = { ...fake, mode: 'live' as const };
    const disconnect = vi.spyOn(backend.tokens, 'disconnect');
    renderWithProviders(<div>app</div>, { backend });
    await act(async () => { backend.demo?.viewAs('B'); });
    await waitFor(() => expect(disconnect).toHaveBeenCalledTimes(1));
  });

  it('disconnects Google when the session ends without this tab\'s Sign out button', async () => {
    const fake = createFakeBackend();
    const backend = { ...fake, mode: 'live' as const };
    const disconnect = vi.spyOn(backend.tokens, 'disconnect');
    renderWithProviders(<div>app</div>, { backend });
    await act(async () => { await backend.auth.signOut(); });
    await waitFor(() => expect(disconnect).toHaveBeenCalled());
  });

  it('NEW-5: a revoked session (profiles refused) signs out, which drops tokens and wipes the cache', async () => {
    const fake = createFakeBackend();
    const backend = { ...fake, mode: 'live' as const };
    backend.store = { ...fake.store, watchProfiles: (_cb, onError) => {
      queueMicrotask(() => onError?.(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })));
      return () => {};
    } };
    const signOut = vi.spyOn(backend.auth, 'signOut');
    renderWithProviders(<div>app</div>, { backend });
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });
});
