/** Test helper: render inside MantineProvider + BackendProvider(fake) + MemoryRouter (+ EditorsProvider). */
import { render, type RenderResult } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import type { Backend } from '../services/backend';
import { BackendProvider } from '../state/BackendProvider';
import { EditorsProvider } from '../state/editors';
import { theme, cssVariablesResolver } from '../ui/theme';
import { createFakeBackend } from './fakeBackend';

export function renderWithProviders(ui: ReactElement, opts: { backend?: Backend; route?: string } = {}): RenderResult & { backend: Backend } {
  const backend = opts.backend ?? createFakeBackend();
  const result = render(
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} env="test">
      <Notifications />
      <BackendProvider backend={backend}>
        <MemoryRouter initialEntries={[opts.route ?? '/']}>
          <EditorsProvider>{ui}</EditorsProvider>
        </MemoryRouter>
      </BackendProvider>
    </MantineProvider>,
  );
  return { ...result, backend };
}
