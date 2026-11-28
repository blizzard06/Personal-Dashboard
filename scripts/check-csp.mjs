#!/usr/bin/env node
// Hosting predeploy check (firebase.json "predeploy"). A Report-Only CSP protects nothing, so a
// deploy with it fails unless you say you are still in the Phase 0 tests:
//   ALLOW_CSP_REPORT_ONLY=1 firebase deploy --only hosting      (Phase 0 / T3 only)
// After T3, rename the header to Content-Security-Policy (docs/SETUP.md) and this passes.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/** Pure: firebase.json text → a problem message, or null when the CSP is enforcing. */
export function cspProblem(firebaseJsonText, env = {}) {
  const cfg = JSON.parse(firebaseJsonText);
  const headers = (cfg.hosting?.headers ?? []).flatMap((h) => h.headers ?? []);
  const enforcing = headers.some((h) => h.key === 'Content-Security-Policy');
  const reportOnly = headers.some((h) => h.key === 'Content-Security-Policy-Report-Only');
  if (enforcing) return null;
  if (!reportOnly) return 'firebase.json sends no Content-Security-Policy header at all.';
  if (env.ALLOW_CSP_REPORT_ONLY === '1') return null;
  return 'The CSP in firebase.json is still Report-Only, which protects nothing. Finish the Phase 0 sign-in test (T3), '
    + 'rename the header key to Content-Security-Policy and deploy again (docs/SETUP.md). '
    + 'For a Phase 0 test deploy only, run it with ALLOW_CSP_REPORT_ONLY=1.';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const problem = cspProblem(readFileSync(join(root, 'firebase.json'), 'utf8'), process.env);
  if (problem) {
    console.error(`\n✖ ${problem}\n`);
    process.exit(1);
  }
  if (process.env.ALLOW_CSP_REPORT_ONLY === '1') console.warn('⚠ Deploying with a Report-Only CSP (Phase 0 only).');
}
