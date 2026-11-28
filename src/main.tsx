import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { DatesProvider } from '@mantine/dates';
import { Notifications } from '@mantine/notifications';
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/schedule/styles.css';
import './ui/global.css';
import { theme, cssVariablesResolver } from './ui/theme';
import { BackendProvider } from './state/BackendProvider';
import { PwaUpdatePrompt } from './ui/components/PwaUpdatePrompt';
import { App } from './App';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');

createRoot(root).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="auto">
      <DatesProvider settings={{ locale: 'en', firstDayOfWeek: 1 }}>
        <Notifications position="bottom-center" limit={3} />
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
