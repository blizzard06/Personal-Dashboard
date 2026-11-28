import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTokenBroker, EXPIRY_MARGIN_MS, type GisOauth2, type GisTokenClientConfig, type GisTokenResponse } from '../tokenBroker';
import { SCOPES } from '../scopes';

const CAL_SCOPES = SCOPES.calendar.join(' ');
const DRIVE_SCOPES = SCOPES.drive.join(' ');

class FakeGis implements GisOauth2 {
  configs: GisTokenClientConfig[] = [];
  requests: { set: string; override: unknown }[] = [];
  revoked: string[] = [];
  /** What the next requestAccessToken answers with (called synchronously-later via microtask). */
  answer: (cfg: GisTokenClientConfig) => void = () => {};
  initTokenClient(cfg: GisTokenClientConfig) {
    this.configs.push(cfg);
    return {
      requestAccessToken: (override?: unknown) => {
        this.requests.push({ set: cfg.scope, override });
        queueMicrotask(() => this.answer(cfg));
      },
    };
  }
  hasGrantedAllScopes(resp: GisTokenResponse, first: string, ...rest: string[]) {
    const granted = (resp.scope ?? '').split(' ');
    return [first, ...rest].every((s) => granted.includes(s));
  }
  revoke(token: string, done?: (r: unknown) => void) {
    this.revoked.push(token);
    done?.({ successful: true });
  }
}

let gis: FakeGis;
let clock = 1_000_000;

beforeEach(() => {
  gis = new FakeGis();
  vi.stubGlobal('google', { accounts: { oauth2: gis } });
  clock = 1_000_000;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const broker = () => createTokenBroker({ clientId: 'cid.apps.googleusercontent.com', loginHint: () => 'asha@example.com', loadGis: async () => {}, now: () => clock });

describe('tokenBroker', () => {
  it('opens the GIS popup synchronously inside the call, with incremental scopes and login_hint', async () => {
    const b = broker();
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok-1', expires_in: 3599, scope: `openid email ${CAL_SCOPES}` });
    const p = b.getToken('calendar', { interactive: true });
    // Synchronous: the popup request happened before any await.
    expect(gis.requests).toHaveLength(1);
    expect(gis.configs[0]).toMatchObject({ client_id: 'cid.apps.googleusercontent.com', include_granted_scopes: true, login_hint: 'asha@example.com' });
    expect(gis.configs[0]!.scope).toBe(`openid email ${CAL_SCOPES}`);
    expect(gis.requests[0]!.override).toMatchObject({ login_hint: 'asha@example.com', prompt: '' });
    await expect(p).resolves.toBe('tok-1');
    // Held unverified until the account check confirms it.
    expect(b.hasToken('calendar')).toBe(false);
    await expect(b.getToken('calendar', { interactive: false })).rejects.toMatchObject({ kind: 'auth' });
    b.confirm('tok-1');
    expect(b.hasToken('calendar')).toBe(true);
    expect(b.hasToken('drive')).toBe(false);
    expect(b.grantedScopes()).toEqual(expect.arrayContaining(SCOPES.calendar as string[]));
    await expect(b.getToken('calendar', { interactive: false })).resolves.toBe('tok-1');
  });

  it('non-interactive without a token rejects with auth and never opens a popup', async () => {
    const b = broker();
    await expect(b.getToken('calendar', { interactive: false })).rejects.toMatchObject({ kind: 'auth' });
    expect(gis.requests).toHaveLength(0);
  });

  it('a token that covers both sets (include_granted_scopes) serves both', async () => {
    const b = broker();
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok-both', expires_in: 3600, scope: `${CAL_SCOPES} ${DRIVE_SCOPES} openid email` });
    await b.getToken('drive', { interactive: true });
    b.confirm('tok-both');
    expect(b.hasToken('calendar')).toBe(true);
    expect(b.hasToken('drive')).toBe(true);
  });

  it('resolves even when some scopes were unticked, but hasToken stays false (caller reports the missing ones)', async () => {
    const b = broker();
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok-partial', expires_in: 3600, scope: `openid email ${SCOPES.calendar[0]}` });
    await expect(b.getToken('calendar', { interactive: true })).resolves.toBe('tok-partial');
    expect(b.scopesOf('tok-partial')).toContain(SCOPES.calendar[0]);
    b.confirm('tok-partial');
    expect(b.hasToken('calendar')).toBe(false);
    expect(b.grantedScopes()).toContain(SCOPES.calendar[0]);
  });

  it('maps popup closed and access denied', async () => {
    const b = broker();
    gis.answer = (cfg) => cfg.error_callback?.({ type: 'popup_closed' });
    await expect(b.getToken('calendar', { interactive: true })).rejects.toMatchObject({ kind: 'popupClosed' });
    gis.answer = (cfg) => cfg.callback({ error: 'access_denied' });
    await expect(b.getToken('calendar', { interactive: true })).rejects.toMatchObject({ kind: 'scope' });
  });

  it('shares one in-flight popup per scope set', async () => {
    const b = broker();
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok', expires_in: 3600, scope: CAL_SCOPES });
    const [x, y] = await Promise.all([b.getToken('calendar', { interactive: true }), b.getToken('calendar', { interactive: true })]);
    expect(x).toBe('tok');
    expect(y).toBe('tok');
    expect(gis.requests).toHaveLength(1);
  });

  it('tracks expiry and fires onChange when the token expires', async () => {
    vi.useFakeTimers();
    const b = broker();
    const changes = vi.fn();
    b.onChange(changes);
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok', expires_in: 3600, scope: CAL_SCOPES });
    const p = b.getToken('calendar', { interactive: true });
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(changes).toHaveBeenCalledTimes(0);
    b.confirm('tok');
    expect(changes).toHaveBeenCalledTimes(1);
    clock += 3600_000 - EXPIRY_MARGIN_MS;
    await vi.advanceTimersByTimeAsync(3600_000 - EXPIRY_MARGIN_MS);
    expect(b.hasToken('calendar')).toBe(false);
    expect(changes).toHaveBeenCalledTimes(2);
  });

  it('invalidate drops a token Google rejected', async () => {
    const b = broker();
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok', expires_in: 3600, scope: CAL_SCOPES });
    await b.getToken('calendar', { interactive: true });
    b.confirm('tok');
    b.invalidate('tok');
    expect(b.hasToken('calendar')).toBe(false);
  });

  it('disconnect revokes, clears memory and asks to pick the account next time', async () => {
    const b = broker();
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok', expires_in: 3600, scope: CAL_SCOPES });
    await b.getToken('calendar', { interactive: true });
    const changes = vi.fn();
    b.onChange(changes);
    await b.disconnect();
    expect(gis.revoked).toEqual(['tok']);
    expect(b.hasToken('calendar')).toBe(false);
    expect(b.grantedScopes()).toEqual([]);
    expect(changes).toHaveBeenCalled();
    void b.getToken('calendar', { interactive: true });
    expect(gis.requests.at(-1)?.override).toMatchObject({ prompt: 'select_account' });
  });

  it('loads GIS first when it is not ready yet', async () => {
    vi.unstubAllGlobals();
    const g = new FakeGis();
    g.answer = (cfg) => cfg.callback({ access_token: 'late', expires_in: 3600, scope: CAL_SCOPES });
    const loadGis = vi.fn(async () => {
      vi.stubGlobal('google', { accounts: { oauth2: g } });
    });
    const b = createTokenBroker({ clientId: 'cid', loginHint: () => null, loadGis, now: () => clock });
    await expect(b.getToken('calendar', { interactive: true })).resolves.toBe('late');
    expect(loadGis).toHaveBeenCalled();
    expect(g.configs[0]).not.toHaveProperty('login_hint');
  });

  it('an unverified grant never fires onChange and reject(revoke) forgets and revokes it', async () => {
    const b = broker();
    const changes = vi.fn();
    b.onChange(changes);
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok-wrong', expires_in: 3600, scope: CAL_SCOPES });
    await b.getToken('calendar', { interactive: true });
    expect(changes).not.toHaveBeenCalled();
    expect(b.grantedScopes()).toEqual([]);
    await b.reject('tok-wrong', { revoke: true });
    expect(gis.revoked).toEqual(['tok-wrong']);
    expect(b.scopesOf('tok-wrong')).toEqual([]);
    b.confirm('tok-wrong'); // too late: it is gone
    expect(b.hasToken('calendar')).toBe(false);
    expect(changes).not.toHaveBeenCalled();
    void b.getToken('calendar', { interactive: true });
    expect(gis.requests.at(-1)?.override).toMatchObject({ prompt: 'select_account' });
  });

  it('a confirmed Drive token does not replace a still-valid calendar token', async () => {
    const b = broker();
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok-cal', expires_in: 3600, scope: CAL_SCOPES });
    await b.getToken('calendar', { interactive: true });
    b.confirm('tok-cal');
    gis.answer = (cfg) => cfg.callback({ access_token: 'tok-drive', expires_in: 3600, scope: DRIVE_SCOPES });
    await b.getToken('drive', { interactive: true });
    expect(b.hasToken('drive')).toBe(false);
    b.confirm('tok-drive');
    await expect(b.getToken('calendar', { interactive: false })).resolves.toBe('tok-cal');
    await expect(b.getToken('drive', { interactive: false })).resolves.toBe('tok-drive');
  });

  it('never stores tokens outside memory', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const b = broker();
    gis.answer = (cfg) => cfg.callback({ access_token: 'secret', expires_in: 3600, scope: CAL_SCOPES });
    await b.getToken('calendar', { interactive: true });
    expect(setItem).not.toHaveBeenCalled();
    expect(document.cookie).not.toContain('secret');
  });
});
