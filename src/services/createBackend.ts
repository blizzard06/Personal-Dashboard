/**
 * Chooses the demo or live Backend. OWNER: data-builder.
 * - Demo when VITE_DEMO=1 or the Firebase config is incomplete (config.isDemo).
 * - Both backends are built via dynamic import, so demo builds never load firebase/* or GIS; if
 *   that chunk cannot load (offline first visit, deploy mid-session) the error says what to do.
 */
import type { Backend } from './backend';
import { config as defaultConfig, type AppConfig } from '../config';

export async function createBackend(cfg: AppConfig = defaultConfig): Promise<Backend> {
  if (cfg.isDemo) {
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
