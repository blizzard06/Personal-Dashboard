import { createHash } from 'node:crypto';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Theme colours mirrored from src/ui/theme.ts (light surface / accent).
const THEME_COLOR = '#FBFAF7';
const BACKGROUND_COLOR = '#FBFAF7';

const FIREBASE_KEYS = ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID'] as const;

/** SHA-256 hex of each lower-cased allowlisted email (A first): the bundle never holds the addresses. */
function emailHashes(raw: string): string {
  return raw.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean)
    .map((e) => createHash('sha256').update(e).digest('hex')).join(',');
}

export default defineConfig(({ command }) => {
  const env = loadEnv('production', process.cwd(), '');
  const merged = { ...env, ...process.env } as Record<string, string | undefined>;
  const set = FIREBASE_KEYS.filter((k) => (merged[k] ?? '').trim() !== '');
  // A live build with part of the Firebase config would quietly become the demo: refuse it.
  // (No Firebase config at all = an intentional demo build.)
  if (command === 'build' && merged.VITE_DEMO !== '1' && set.length > 0 && set.length < FIREBASE_KEYS.length) {
    throw new Error(`Incomplete Firebase config: missing ${FIREBASE_KEYS.filter((k) => !set.includes(k)).join(', ')}. Fill them in .env (docs/SETUP.md) or set VITE_DEMO=1.`);
  }
  if (command === 'build' && merged.VITE_DEMO !== '1' && set.length === FIREBASE_KEYS.length && !(merged.VITE_GOOGLE_CLIENT_ID ?? '').trim()) {
    throw new Error('VITE_GOOGLE_CLIENT_ID is empty. Fill it in .env (docs/SETUP.md) or set VITE_DEMO=1.');
  }
  const hashes = emailHashes(merged.VITE_ALLOWED_EMAILS ?? merged.ALLOWED_EMAILS ?? '');
  return {
  define: {
    // Only hashes reach the client; config.ts never reads VITE_ALLOWED_EMAILS.
    'import.meta.env.VITE_ALLOWED_EMAIL_HASHES': JSON.stringify(hashes),
  },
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
  },
  };
});
