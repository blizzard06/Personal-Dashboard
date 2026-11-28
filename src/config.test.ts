import { describe, expect, it } from 'vitest';
import { hashEmail, parseConfig, parseEmailList, roleForEmail, roleForEmailHash } from './config';

describe('config', () => {
  it('is demo when VITE_DEMO=1 or Firebase config is incomplete', () => {
    expect(parseConfig({}).isDemo).toBe(true);
    expect(parseConfig({}).demoReason).toBe('missing-config');
    const full = { VITE_FIREBASE_API_KEY: 'k', VITE_FIREBASE_AUTH_DOMAIN: 'd', VITE_FIREBASE_PROJECT_ID: 'p', VITE_FIREBASE_APP_ID: 'a' };
    expect(parseConfig(full).isDemo).toBe(false);
    expect(parseConfig({ ...full, VITE_DEMO: '1' }).demoReason).toBe('flag');
  });

  it('parses the allowlist and maps roles by position', () => {
    const emails = parseEmailList(' Asha@Example.com, ben@example.com ,asha@example.com');
    expect(emails).toEqual(['asha@example.com', 'ben@example.com']);
    expect(roleForEmail('BEN@example.com', emails)).toBe('B');
    expect(roleForEmail('eve@example.com', emails)).toBeNull();
  });

  it('maps roles from hashed addresses (the bundle never holds the emails)', async () => {
    const hashes = [await hashEmail('asha@example.com'), await hashEmail('ben@example.com')];
    expect(hashes[0]).toMatch(/^[0-9a-f]{64}$/);
    const cfg = parseConfig({ VITE_ALLOWED_EMAIL_HASHES: hashes.join(',') });
    expect(cfg.allowedEmailHashes).toEqual(hashes);
    expect(await roleForEmailHash(' Ben@Example.com', cfg.allowedEmailHashes)).toBe('B');
    expect(await roleForEmailHash('asha@example.com', cfg.allowedEmailHashes)).toBe('A');
    expect(await roleForEmailHash('eve@example.com', cfg.allowedEmailHashes)).toBeNull();
  });

  it('strips the trailing slash from the app URL', () => {
    expect(parseConfig({ VITE_APP_URL: 'https://duo.web.app/' }).appUrl).toBe('https://duo.web.app');
    expect(parseConfig({}, 'http://localhost:5173').appUrl).toBe('http://localhost:5173');
  });
});
