/**
 * Chooses the demo or live Backend. OWNER: data-builder.
 * - Demo when VITE_DEMO=1 or the Firebase config is incomplete (config.isDemo).
 * - Both backends are built via dynamic import, so demo builds never load firebase/* or GIS; if
 *   that chunk cannot load (offline first visit, deploy mid-session) the error says what to do.
 */
import type { Backend } from './backend';
import { config as defaultConfig, type AppConfig } from '../config';

/**
 * Build-time constant (each env value is inlined by Vite): false in a live build, so the bundler
 * drops the demo import below and the demo seed / fakes are never emitted or precached.
 */
const DEMO_BUILD = import.meta.env.VITE_DEMO === '1' || !(import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_AUTH_DOMAIN
  && import.meta.env.VITE_FIREBASE_PROJECT_ID && import.meta.env.VITE_FIREBASE_APP_ID);

export async function createBackend(cfg: AppConfig = defaultConfig): Promise<Backend> {
  if (DEMO_BUILD && cfg.isDemo) {
    // Separate chunk: live builds never download the demo seed and fakes.
    const demo = await import('./demo/demoBackend');
    const b = demo.createDemoBackend({ settleSeedAlerts: { appUrl: cfg.appUrl } });
    await demo.demoBackendReady(b);
    return b;
  }
  let mod: typeof import('./firebase/liveBackend');
  try {
    mod = await import('./firebase/liveBackend');
  } catch (e) {
    const err = new Error("Couldn't load the app's sign-in code. Check your connection, then reload the page.");
    (err as Error & { cause?: unknown }).cause = e;
    throw err;
  }
  return mod.createLiveBackend(cfg);
}
