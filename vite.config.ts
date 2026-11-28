import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Theme colours mirrored from src/ui/theme.ts (light surface / accent).
const THEME_COLOR = '#FBFAF7';
const BACKGROUND_COLOR = '#FBFAF7';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false, // registered from src/main.tsx via virtual:pwa-register/react
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon-180.png'],
      manifest: {
        name: 'Duo Dashboard',
        short_name: 'Duo',
        description: 'A private shared calendar, to-dos and documents for two.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: THEME_COLOR,
        background_color: BACKGROUND_COLOR,
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // App shell only: versioned build output. NO runtimeCaching: Google APIs, Firestore and
        // Drive responses must never be cached by the service worker.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/__\//],
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        skipWaiting: false,
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173 },
  build: {
    target: 'es2022',
    sourcemap: false,
    // react-dom + @mantine/core alone are ~450 kB minified; the main chunk is ~650 kB (195 kB gzip).
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      onwarn(warning, defaultHandler) {
        // @mantine/schedule's bundled rrule interop (read-only grid; the app never expands
        // recurrences itself, Google does with singleEvents=true). Harmless, so keep the log clean.
        if (warning.code === 'IMPORT_IS_UNDEFINED' && String(warning.id ?? warning.message).includes('@mantine/schedule')) return;
        defaultHandler(warning);
      },
    },
  },
});
