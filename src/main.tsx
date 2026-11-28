import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { DatesProvider } from '@mantine/dates';
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/notifications/styles.css';
import './ui/global.css';
import { theme, cssVariablesResolver } from './ui/theme';
import { BackendProvider } from './state/BackendProvider';
import { PwaUpdatePrompt } from './ui/components/PwaUpdatePrompt';
import { AppNotifications } from './ui/components/AppNotifications';
import { App } from './App';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');

createRoot(root).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="auto">
      <DatesProvider settings={{ locale: 'en', firstDayOfWeek: 1 }}>
        <AppNotifications />
        <PwaUpdatePrompt />
        <BackendProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </BackendProvider>
      </DatesProvider>
    </MantineProvider>
  </StrictMode>,
);
