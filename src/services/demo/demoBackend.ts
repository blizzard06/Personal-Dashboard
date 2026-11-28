/**
 * In-memory demo Backend, seeded with visibly-marked example data. OWNER: data-builder.
 * - Implements every interface; state persisted to localStorage (every access in try/catch) under
 *   DEMO_STORAGE_KEY so a reload keeps it. demo.reset() restores the seed; demo.viewAs(role)
 *   switches the signed-in person (auth.onChange fires).
 * - People: A "Asha", B "Ben" (DEMO_NAMES). Session starts as A, signed in.
 * - Tokens: hasToken false until getToken(..., {interactive:true}) is called (simulates a tap).
 * - Calendar: events on A primary, B primary, Ours, Deadlines·A, Deadlines·B, incl. one joint
 *   invitation on both primaries (same iCalUID), one recurring series with one flagged instance,
 *   one private event on B's calendar; alert events are created by the REAL reconciler against
 *   this fake. insertEvent throws GoogleApiError(409) for an existing id.
 * - Drive: in-memory files; uploads read the File's name/size only (progress simulated).
 */
import type { Backend } from '../backend';

export const DEMO_STORAGE_KEY = 'duo-demo-v1';

export interface DemoBackendOptions {
  /** Storage to persist to; null disables persistence (tests). Default: window.localStorage when available. */
  storage?: Storage | null;
  now?: () => Date;
  /** Simulated network latency in ms (default ~150; tests pass 0). */
  latencyMs?: number;
}

export function createDemoBackend(opts?: DemoBackendOptions): Backend {
  throw new Error('not implemented: createDemoBackend');
}
