/**
 * In-memory demo Backend, seeded with visibly-marked example data. OWNER: data-builder.
 * - Implements every interface; state persisted to localStorage (every access in try/catch) under
 *   DEMO_STORAGE_KEY so a reload keeps it. demo.reset() restores the seed; demo.viewAs(role)
 *   switches the signed-in person (auth.onChange fires, tokens switch to that person's).
 * - People: A "Asha", B "Ben" (DEMO_NAMES). Session starts as Asha, signed in.
 * - Tokens: hasToken false until getToken(..., {interactive:true}) is called (simulates the Google
 *   popup inside a tap). Tokens live in memory only (never persisted), one set per person.
 * - Calendar (demoCalendar.ts): A primary + work, B primary, Ours, Deadlines·A, Deadlines·B, incl. a
 *   joint invitation, a recurring series with one flagged instance and a Private event on Ben's
 *   calendar; alert events are created by the REAL reconciler against this fake. insertEvent throws
 *   GoogleApiError(409) for an existing id; deletes leave cancelled tombstones.
 * - Drive (demoDrive.ts): in-memory files; uploads keep the File's name/size only.
 * - Simulated latency (~150 ms) on every call and before each listener's first snapshot.
 */
import type { AuthService, Backend, GoogleScopeSet, Session, TokenBroker, Unsub } from '../backend';
import type { Role } from '../../domain/types';
import { SCOPES } from '../google/scopes';
import { GoogleApiError } from '../google/errors';
import { StoreError } from '../firebase/storeLogic';
import { createDemoCalendarClient } from './demoCalendar';
import { createDemoDriveClient } from './demoDrive';
import { createDemoStore, type DemoTopic } from './demoStore';
import { createReconciler } from '../reconciler';
import { DEMO_PEOPLE, seedDemoState, type DemoState } from './seed';

export const DEMO_STORAGE_KEY = 'duo-demo-v2'; // v2: Drive ID storage + Ben's Gym calendar (addendum)

export interface DemoBackendOptions {
  /** Storage to persist to; null disables persistence (tests). Default: window.localStorage when available. */
  storage?: Storage | null;
  now?: () => Date;
  /** Simulated network latency in ms (default ~150; tests pass 0). */
  latencyMs?: number;
  /**
   * When the state is freshly seeded (first visit or Reset), run the REAL reconciler once against
   * the demo calendar so the example to-dos start in their everyday state (alerts set) instead of
   * a wall of "Alert not set". Needs the app URL the UI's reconciler uses (alert descriptions
   * link to it), or the UI would re-patch every event. Off by default (tests start empty).
   */
  settleSeedAlerts?: { appUrl: string };
}

const settlePromises = new WeakMap<Backend, Promise<void>>();
/** Resolves once a demo backend created with settleSeedAlerts has finished its first settle. */
export function demoBackendReady(b: Backend): Promise<void> {
  return settlePromises.get(b) ?? Promise.resolve();
}

const DEFAULT_LATENCY_MS = 150;
const IDENTITY_SCOPES = ['openid', 'email'];

function defaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function looksLikeState(x: unknown): x is DemoState {
  if (!x || typeof x !== 'object') return false;
  const s = x as Partial<DemoState>;
  return s.version === 1
    && (s.viewAs === 'A' || s.viewAs === 'B')
    && typeof s.signedIn === 'boolean'
    && !!s.profiles?.A && !!s.profiles?.B && !!s.household
    && Array.isArray(s.categories) && Array.isArray(s.tasks) && Array.isArray(s.documents) && Array.isArray(s.log)
    && !!s.calendar && Array.isArray(s.calendar.calendars) && !!s.calendar.events
    && !!s.drive && Array.isArray(s.drive.files)
    && !!s.authTime;
}

function load(storage: Storage | null): DemoState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return looksLikeState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function createDemoBackend(opts?: DemoBackendOptions): Backend {
  const storage = opts?.storage === undefined ? defaultStorage() : opts.storage;
  const now = opts?.now ?? (() => new Date());
  const latency = Math.max(0, opts?.latencyMs ?? DEFAULT_LATENCY_MS);
  const delay = (): Promise<void> => (latency > 0 && !settling ? new Promise((r) => setTimeout(r, latency)) : Promise.resolve());

  const loaded = load(storage);
  let state: DemoState = loaded ?? seedDemoState(now());
  /** True while the seed's alerts are being settled (calendar calls skip the token check). */
  let settling = false;

  function persist() {
    if (!storage) return;
    try {
      storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage full or blocked: the demo keeps working in memory */
    }
  }
  persist();

  // ---------- change notification ----------
  const topicListeners = new Map<DemoTopic, Set<() => void>>();
  const authListeners = new Set<(s: Session | null) => void>();
  const tokenListeners = new Set<() => void>();
  const ALL_TOPICS: DemoTopic[] = ['profiles', 'household', 'categories', 'tasks', 'documents'];

  const notify = (topics: readonly DemoTopic[]) => {
    for (const t of topics) topicListeners.get(t)?.forEach((fn) => fn());
  };
  const notifyAuth = () => {
    const s = auth.current();
    authListeners.forEach((cb) => {
      try {
        cb(s);
      } catch (e) {
        console.error('Auth listener failed', e);
      }
    });
  };
  const notifyTokens = () => tokenListeners.forEach((cb) => {
    try {
      cb();
    } catch (e) {
      console.error('Token listener failed', e);
    }
  });

  const viewer = (): Role => state.viewAs;

  // ---------- auth ----------
  function session(): Session | null {
    if (!state.signedIn) return null;
    const role = state.viewAs;
    return { uid: DEMO_PEOPLE[role].uid, email: state.profiles[role].email, role, authTime: state.authTime[role] };
  }

  const auth: AuthService = {
    current: session,
    onChange(cb): Unsub {
      authListeners.add(cb);
      cb(session());
      return () => { authListeners.delete(cb); };
    },
    async signIn() {
      await delay();
      state.signedIn = true;
      state.authTime = { ...state.authTime, [state.viewAs]: Math.floor(now().getTime() / 1000) };
      persist();
      notifyAuth();
    },
    async signOut() {
      state.signedIn = false;
      granted.A.clear();
      granted.B.clear();
      persist();
      notifyAuth();
      notifyTokens();
    },
  };

  // ---------- tokens (memory only, per person) ----------
  const granted: Record<Role, Set<string>> = { A: new Set(), B: new Set() };
  const has = (set: GoogleScopeSet) => state.signedIn && SCOPES[set].every((s) => granted[viewer()].has(s));

  const tokens: TokenBroker = {
    hasToken: has,
    getToken(set, { interactive, alsoFor = [] }) {
      const extra = alsoFor.filter((a) => !has(a));
      if (has(set) && extra.length === 0) return Promise.resolve(`demo-token-${set}`);
      if (!interactive || !state.signedIn) {
        return Promise.reject(new GoogleApiError(401, 'Not connected to Google yet. Tap Load calendar or Reconnect Google.', 'no_token', 'auth'));
      }
      const who = viewer();
      // The "popup": the person grants every scope of the set after a short pause.
      return delay().then(() => {
        for (const s of [...SCOPES[set], ...extra.flatMap((a) => SCOPES[a]), ...IDENTITY_SCOPES]) granted[who].add(s);
        notifyTokens();
        return `demo-token-${set}`;
      });
    },
    grantedScopes: () => (state.signedIn ? [...granted[viewer()]] : []),
    // Demo grants can't pick a wrong account, so they are visible at once; confirm is a no-op.
    confirm() {},
    async reject(token) {
      const set = (['calendar', 'drive'] as const).find((s) => token === `demo-token-${s}`);
      if (!set) return;
      for (const s of SCOPES[set]) granted[viewer()].delete(s);
      notifyTokens();
    },
    scopesOf: (token) => (state.signedIn && token.startsWith('demo-token-') ? [...granted[viewer()]] : []),
    onChange(cb): Unsub {
      tokenListeners.add(cb);
      return () => { tokenListeners.delete(cb); };
    },
    async disconnect() {
      granted[viewer()].clear();
      notifyTokens();
    },
  };

  // ---------- store ----------
  const store = createDemoStore({
    state: () => state,
    mutate(topics, fn) {
      fn(state);
      persist();
      notify(topics);
    },
    subscribe(topic, fn) {
      let set = topicListeners.get(topic);
      if (!set) {
        set = new Set();
        topicListeners.set(topic, set);
      }
      set.add(fn);
      return () => { set.delete(fn); };
    },
    me() {
      if (!state.signedIn) throw new StoreError('unauthenticated', 'You are signed out. Sign in again.');
      return state.viewAs;
    },
    delay,
    firstEmitMs: latency,
    now,
  });

  // ---------- Google fakes ----------
  const calendar = createDemoCalendarClient({
    state: () => state.calendar,
    mutate(fn) {
      fn(state.calendar);
      persist();
    },
    viewer,
    viewerEmail: () => state.profiles[viewer()].email,
    hasToken: () => settling || has('calendar'),
    hasAnyToken: () => settling || has('calendar') || has('drive'),
    delay,
    now,
  });

  const drive = createDemoDriveClient({
    state: () => state.drive,
    mutate(fn) {
      fn(state.drive);
      persist();
    },
    viewer,
    emailOf: (r) => state.profiles[r].email,
    hasToken: () => has('drive'),
    delay,
    now,
    progressStepMs: latency > 0 ? 120 : 0,
  });

  /** Runs the real reconciler once over the seeded to-dos (see DemoBackendOptions.settleSeedAlerts). */
  async function settleAlerts(appUrl: string): Promise<void> {
    if (!state.signedIn) return;
    settling = true;
    try {
      const settleTokens: TokenBroker = {
        hasToken: () => true,
        getToken: () => Promise.resolve('demo-token-settle'),
        grantedScopes: () => [...SCOPES.calendar],
        onChange: () => () => {},
        disconnect: async () => {},
        confirm: () => {},
        reject: async () => {},
        scopesOf: () => [...SCOPES.calendar],
      };
      const reconciler = createReconciler({
        store, calendar, tokens: settleTokens, appUrl, now,
        me: () => (state.signedIn ? state.viewAs : null),
        getProfiles: () => state.profiles,
        getHousehold: () => state.household,
      });
      await reconciler.run(state.tasks.filter((t) => t.deletedAt == null));
    } catch (e) {
      console.warn('Demo: could not pre-set the example alerts', e);
    } finally {
      settling = false;
    }
  }

  const backend: Backend = {
    mode: 'demo',
    auth,
    store,
    tokens,
    calendar,
    drive,
    demo: {
      viewAs(role: Role) {
        if (role !== 'A' && role !== 'B') return;
        state.viewAs = role;
        state.signedIn = true;
        persist();
        notifyAuth();
        notifyTokens();
      },
      reset() {
        const fresh = seedDemoState(now());
        fresh.viewAs = state.viewAs;
        fresh.signedIn = state.signedIn;
        state = fresh;
        persist();
        notify(ALL_TOPICS);
        notifyTokens();
        if (opts?.settleSeedAlerts) void settleAlerts(opts.settleSeedAlerts.appUrl);
      },
    },
  };
  if (opts?.settleSeedAlerts && !loaded) settlePromises.set(backend, settleAlerts(opts.settleSeedAlerts.appUrl));
  return backend;
}
