/** The hosting predeploy check refuses a Report-Only CSP unless Phase 0 is declared. */
import { describe, expect, it } from 'vitest';
import firebaseJson from '../firebase.json?raw';
import { cspProblem } from '../scripts/check-csp.mjs';

const withKey = (key: string) => JSON.stringify({ hosting: { headers: [{ source: '**', headers: [{ key, value: "default-src 'self'" }] }] } });

describe('check-csp (predeploy)', () => {
  it('fails while the CSP is Report-Only, unless ALLOW_CSP_REPORT_ONLY=1', () => {
    expect(cspProblem(withKey('Content-Security-Policy-Report-Only'))).toMatch(/Report-Only/);
    expect(cspProblem(withKey('Content-Security-Policy-Report-Only'), { ALLOW_CSP_REPORT_ONLY: '1' })).toBeNull();
    expect(cspProblem(withKey('Content-Security-Policy'))).toBeNull();
    expect(cspProblem(withKey('X-Other'))).toMatch(/no Content-Security-Policy/);
  });

  it('is wired into firebase.json as the hosting predeploy step', () => {
    const cfg = JSON.parse(firebaseJson) as { hosting: { predeploy?: string[] } };
    expect(cfg.hosting.predeploy).toContain('node scripts/check-csp.mjs');
  });
});
