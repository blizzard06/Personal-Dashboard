/**
 * requestGrant with the REAL token broker and calendar client (scripted fetch + fake GIS):
 * a just-granted token must be checked (whoAmI with THAT bearer) before anything can use it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTokenBroker, type GisOauth2, type GisTokenClientConfig, type GisTokenResponse } from '../../services/google/tokenBroker';
import { createCalendarClient } from '../../services/google/calendarClient';
import { SCOPES } from '../../services/google/scopes';
import type { Backend, Session } from '../../services/backend';
import { requestGrant } from '../googleGrant';
import { googleSignals } from '../signals';

const CAL = SCOPES.calendar.join(' ');
const DRIVE = SCOPES.drive.join(' ');

class FakeGis implements GisOauth2 {
  revoked: string[] = [];
  next: GisTokenResponse = {};
  initTokenClient(cfg: GisTokenClientConfig) {
    return { requestAccessToken: () => queueMicrotask(() => cfg.callback(this.next)) };
  }
  revoke(token: string, done?: (r: unknown) => void) {
    this.revoked.push(token);
    done?.({});
  }
}

const accounts: Record<string, { email: string; sub: string }> = {
  'tok-asha-cal': { email: 'asha@example.com', sub: 'sub-asha' },
  'tok-asha-drive': { email: 'asha@example.com', sub: 'sub-asha' },
  'tok-work': { email: 'asha@work.example', sub: 'sub-work' },
  'tok-ben': { email: 'ben@example.com', sub: 'sub-ben' },
};

let gis: FakeGis;
let requests: { url: string; method: string; bearer: string }[];

function setup() {
  const tokens = createTokenBroker({ clientId: 'cid', loginHint: () => 'asha@example.com', loadGis: async () => {} });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const bearer = (headers.Authorization ?? '').replace('Bearer ', '');
    const url = String(input);
    requests.push({ url, method: init?.method ?? 'GET', bearer });
    if (url.includes('/userinfo')) return new Response(JSON.stringify(accounts[bearer] ?? {}), { status: 200 });
    return new Response(JSON.stringify({ id: 'x' }), { status: 200 });
  }) as typeof fetch;
  const calendar = createCalendarClient({ tokens, fetchImpl, sleep: async () => {}, random: () => 0 });
  const updateMyProfile = vi.fn(async () => {});
  const auth = { session: { uid: 'uid-asha', email: 'asha@example.com', role: 'A', authTime: 1 } as Session | null, current() { return auth.session; } };
  const backend = { tokens, calendar, store: { updateMyProfile }, auth } as unknown as Backend;
  return { tokens, calendar, backend, auth };
}

const ctx = { sessionEmail: 'asha@example.com', myProfile: null };

beforeEach(() => {
  gis = new FakeGis();
  requests = [];
  vi.stubGlobal('google', { accounts: { oauth2: gis } });
  googleSignals.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('requestGrant', () => {
  it('right account: the token becomes usable only after the check', async () => {
    const { tokens, backend } = setup();
    const changes: boolean[] = [];
    tokens.onChange(() => changes.push(tokens.hasToken('calendar')));
    gis.next = { access_token: 'tok-asha-cal', expires_in: 3600, scope: `openid email ${CAL}` };
    const r = await requestGrant(backend, ctx, 'calendar');
    expect(r).toEqual({ ok: true });
    expect(tokens.hasToken('calendar')).toBe(true);
    // onChange fired once, after the check, with the token already usable.
    expect(changes).toEqual([true]);
    expect(requests.map((q) => q.bearer)).toEqual(['tok-asha-cal']);
  });

  it('wrong account (partner picked in the popup): no listener fires and no Calendar call is made', async () => {
    const { tokens, backend } = setup();
    const seen: boolean[] = [];
    tokens.onChange(() => seen.push(tokens.hasToken('calendar')));
    gis.next = { access_token: 'tok-ben', expires_in: 3600, scope: `openid email ${CAL}` };
    const r = await requestGrant(backend, ctx, 'calendar');
    expect(r).toMatchObject({ ok: false, error: { kind: 'wrong-account', gotEmail: 'ben@example.com' } });
    expect(tokens.hasToken('calendar')).toBe(false);
    expect(gis.revoked).toContain('tok-ben');
    // Only the userinfo check ever used the token: zero CalendarClient reads or writes.
    expect(requests.filter((q) => !q.url.includes('/userinfo'))).toEqual([]);
    // A listener (reconciler, calendar fetch) never saw a usable calendar token.
    expect(seen.every((usable) => !usable)).toBe(true);
  });

  it('calendar right, Drive popup answered with another account: checks the Drive token itself and drops both', async () => {
    const { tokens, backend } = setup();
    gis.next = { access_token: 'tok-asha-cal', expires_in: 3600, scope: `openid email ${CAL}` };
    expect(await requestGrant(backend, ctx, 'calendar')).toEqual({ ok: true });
    gis.next = { access_token: 'tok-work', expires_in: 3600, scope: `openid email ${DRIVE}` };
    const r = await requestGrant(backend, ctx, 'drive');
    expect(r).toMatchObject({ ok: false, error: { kind: 'wrong-account', gotEmail: 'asha@work.example' } });
    const userinfo = requests.filter((q) => q.url.includes('/userinfo')).map((q) => q.bearer);
    expect(userinfo).toEqual(['tok-asha-cal', 'tok-work']);
    expect(tokens.hasToken('drive')).toBe(false);
    expect(tokens.hasToken('calendar')).toBe(false);
    await expect(tokens.getToken('drive', { interactive: false })).rejects.toMatchObject({ kind: 'auth' });
  });

  it('Drive with the right account keeps the calendar token and adds Drive', async () => {
    const { tokens, backend } = setup();
    gis.next = { access_token: 'tok-asha-cal', expires_in: 3600, scope: `openid email ${CAL}` };
    await requestGrant(backend, ctx, 'calendar');
    gis.next = { access_token: 'tok-asha-drive', expires_in: 3600, scope: `openid email ${DRIVE}` };
    expect(await requestGrant(backend, ctx, 'drive')).toEqual({ ok: true });
    await expect(tokens.getToken('drive', { interactive: false })).resolves.toBe('tok-asha-drive');
    await expect(tokens.getToken('calendar', { interactive: false })).resolves.toBe('tok-asha-cal');
  });

  it("scope check uses the new token's own scopes", async () => {
    const { backend } = setup();
    gis.next = { access_token: 'tok-asha-cal', expires_in: 3600, scope: `openid email ${CAL}` };
    await requestGrant(backend, ctx, 'calendar');
    gis.next = { access_token: 'tok-asha-drive', expires_in: 3600, scope: 'openid email' };
    const r = await requestGrant(backend, ctx, 'drive');
    expect(r).toMatchObject({ ok: false, error: { kind: 'scope-missing', missing: SCOPES.drive } });
  });

  it('P8: no session email to compare with → the token is refused (fail closed)', async () => {
    const { tokens, backend } = setup();
    gis.next = { access_token: 'tok-work', expires_in: 3600, scope: `openid email ${CAL}` };
    const r = await requestGrant(backend, { sessionEmail: null, myProfile: null }, 'calendar');
    expect(r).toMatchObject({ ok: false, error: { kind: 'failed' } });
    expect(tokens.hasToken('calendar')).toBe(false);
    expect(gis.revoked).toContain('tok-work');
  });

  it('P5: a popup still open when the session is disconnected is rejected and its token dropped', async () => {
    const { tokens, backend } = setup();
    // Hold the GIS answer until after the disconnect.
    let answer: (() => void) | null = null;
    gis.initTokenClient = (cfg: GisTokenClientConfig) => ({
      requestAccessToken: () => { answer = () => cfg.callback({ access_token: 'tok-asha-cal', expires_in: 3600, scope: `openid email ${CAL}` }); },
    });
    const pending = requestGrant(backend, ctx, 'calendar');
    await tokens.disconnect();
    answer!();
    const r = await pending;
    expect(r.ok).toBe(false);
    expect(tokens.hasToken('calendar')).toBe(false);
    expect(gis.revoked).toContain('tok-asha-cal');
  });

  it('P5b: the Firebase session changed while the popup was open → refused even for the right Google account', async () => {
    const { tokens, backend, auth } = setup();
    let answer: (() => void) | null = null;
    gis.initTokenClient = (cfg: GisTokenClientConfig) => ({
      requestAccessToken: () => { answer = () => cfg.callback({ access_token: 'tok-asha-cal', expires_in: 3600, scope: `openid email ${CAL}` }); },
    });
    const pending = requestGrant(backend, ctx, 'calendar');
    auth.session = { uid: 'uid-ben', email: 'ben@example.com', role: 'B', authTime: 2 };
    answer!();
    const r = await pending;
    expect(r).toMatchObject({ ok: false, error: { kind: 'failed' } });
    expect(tokens.hasToken('calendar')).toBe(false);
  });
});
