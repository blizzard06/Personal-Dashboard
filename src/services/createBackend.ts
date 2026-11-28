/**
 * Chooses the demo or live Backend. OWNER: data-builder.
 * The live backend is built via dynamic import so demo builds never load firebase/* or GIS.
 */
import type { Backend } from './backend';
import { config as defaultConfig, type AppConfig } from '../config';
import { createDemoBackend } from './demo/demoBackend';

export async function createBackend(cfg: AppConfig = defaultConfig): Promise<Backend> {
  if (cfg.isDemo) return createDemoBackend();
  const { createLiveBackend } = await import('./firebase/liveBackend');
  return createLiveBackend(cfg);
}
