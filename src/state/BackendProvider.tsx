/**
 * Creates (or receives) the Backend and provides session + live data to the whole app (shared).
 * One listener per collection; hooks read from context. Order:
 * BackendContext → SessionProvider → DataProvider → ReconcilerProvider → CalendarProvider.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Center, Loader, Stack, Text, Title } from '@mantine/core';
import type { Backend, Session, SnapshotMeta } from '../services/backend';
import { createBackend as defaultCreateBackend } from '../services/createBackend';
import { createReconciler, type Reconciler, type ReconcileLogEntry, type ReconcileReport } from '../services/reconciler';

/** How many of this session's alert changes Setup & Health can show. */
const RECENT_LOG_MAX = 30;
import { config } from '../config';
import { RECONCILE_DEBOUNCE_MS } from '../domain/defaults';
import {
  BackendContext, DataContext, ReconcilerContext, SessionContext, type DataState, type Live, type ReconcilerState, type SessionState,
} from './contexts';
import { CalendarProvider } from './useCalendar';
import { DriveHealthProvider } from './useDriveHealth';
import { googleSignals } from './signals';
import { localDataFlags } from '../services/localDataFlags';

export interface BackendProviderProps {
  /** Use this backend (tests, stories). When omitted, `create` builds one. */
  backend?: Backend;
  /** Factory; defaults to services/createBackend (demo vs live). */
  create?: () => Promise<Backend>;
  children: ReactNode;
}

export function BackendProvider({ backend, create = defaultCreateBackend, children }: BackendProviderProps) {
  const [state, setState] = useState<{ backend: Backend | null; error: Error | null }>({ backend: backend ?? null, error: null });
  const promiseRef = useRef<Promise<Backend> | null>(null);

  useEffect(() => {
    if (backend) {
      setState({ backend, error: null });
      return;
    }
    let cancelled = false;
    promiseRef.current ??= create();
    promiseRef.current.then(
      (b) => { if (!cancelled) setState({ backend: b, error: null }); },
      (e: unknown) => { if (!cancelled) setState({ backend: null, error: e instanceof Error ? e : new Error(String(e)) }); },
    );
    return () => { cancelled = true; };
  }, [backend, create]);

  if (state.error) return <StartupError error={state.error} />;
  if (!state.backend) return <FullScreenLoader />;
  return (
    <BackendContext.Provider value={state.backend}>
      <SessionProvider>
        <DataProvider>
          <ReconcilerProvider>
            <CalendarProvider>
              <DriveHealthProvider>{children}</DriveHealthProvider>
            </CalendarProvider>
          </ReconcilerProvider>
        </DataProvider>
      </SessionProvider>
    </BackendContext.Provider>
  );
}

function FullScreenLoader() {
  return (
    <Center h="100dvh" aria-busy="true" aria-label="Loading">
      <Loader size="sm" />
    </Center>
  );
}

function StartupError({ error }: { error: Error }) {
  return (
    <Center h="100dvh" p="md">
      <Stack maw={420} gap="sm">
        <Title order={2}>The dashboard couldn't start</Title>
        <Text c="dimmed">{error.message}</Text>
        <Text c="dimmed" size="sm">Reload the page. If it keeps happening, check the app configuration in docs/SETUP.md.</Text>
        <Button onClick={() => window.location.reload()} w="fit-content">Reload</Button>
      </Stack>
    </Center>
  );
}

function useBackendInternal(): Backend {
  const b = useContext(BackendContext);
  if (!b) throw new Error('missing backend');
  return b;
}

function SessionProvider({ children }: { children: ReactNode }) {
  const backend = useBackendInternal();
  const [state, setState] = useState<SessionState>(() => ({ session: backend.auth.current(), ready: false }));
  useEffect(() => {
    // Google tokens belong to the session they were checked against. When the Firebase session
    // ends or changes by ANY route (sign-out in another tab, expiry, another person signing in),
    // drop them so nothing runs under the new session with the old person's Google token.
    // (Demo tokens are already kept per person.)
    let lastUid = backend.auth.current()?.uid ?? null;
    return backend.auth.onChange((s: Session | null) => {
      const uid = s?.uid ?? null;
      if (backend.mode === 'live' && lastUid != null && uid !== lastUid) {
        backend.tokens.disconnect().catch(() => { /* memory is cleared even if revoke fails */ });
      }
      lastUid = uid;
      setState({ session: s, ready: true });
      if (!s) googleSignals.clear();
    });
  }, [backend]);
  // A fresh calendar token clears a stale auth/scope problem.
  useEffect(
    () => backend.tokens.onChange(() => {
      const p = googleSignals.get();
      if (p && p.kind !== 'wrong-account' && backend.tokens.hasToken('calendar')) googleSignals.clear();
    }),
    [backend],
  );
  return <SessionContext.Provider value={state}>{children}</SessionContext.Provider>;
}

const emptyMeta: SnapshotMeta = { fromCache: true, hasPendingWrites: false };
function live<T>(data: T): Live<T> {
  return { data, loading: true, error: null };
}
function initialData(): DataState {
  return {
    profiles: live({}),
    household: live(null),
    categories: live([]),
    tasks: { ...live([]), meta: emptyMeta },
    documents: live([]),
  };
}
const toError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));
/** Firestore 'permission-denied' (also the StoreError code). */
export const isPermissionDenied = (e: unknown) => typeof e === 'object' && e != null && (e as { code?: unknown }).code === 'permission-denied';

function DataProvider({ children }: { children: ReactNode }) {
  const backend = useBackendInternal();
  const { session } = useContext(SessionContext);
  const [data, setData] = useState<DataState>(initialData);
  const uid = session?.uid ?? null;
  const member = session?.role != null;

  useEffect(() => {
    setData(initialData());
    if (!member) return;
    const s = backend.store;
    const unsubs: (() => void)[] = [];
    const guard = (fn: () => () => void, key: keyof DataState) => {
      try {
        unsubs.push(fn());
      } catch (e) {
        setData((d) => ({ ...d, [key]: { ...d[key], loading: false, error: toError(e) } }));
      }
    };
    guard(() => s.watchProfiles(
      (p) => setData((d) => ({ ...d, profiles: { data: p, loading: false, error: null } })),
      (e) => {
        setData((d) => ({ ...d, profiles: { ...d.profiles, loading: false, error: e } }));
        // Profiles need only a valid member session, so a refusal here means this session was
        // revoked ("Sign out other devices" on the other device). Sign out properly: that drops
        // the Google tokens and wipes the offline cache, instead of leaving them usable here.
        if (backend.mode === 'live' && isPermissionDenied(e)) {
          localDataFlags.setSignedOutReason('revoked');
          backend.auth.signOut().catch((err: unknown) => console.warn('Sign-out after revocation failed:', err));
        }
      },
    ), 'profiles');
    guard(() => s.watchHousehold(
      (h) => setData((d) => ({ ...d, household: { data: h, loading: false, error: null } })),
      (e) => setData((d) => ({ ...d, household: { ...d.household, loading: false, error: e } })),
    ), 'household');
    guard(() => s.watchCategories(
      (c) => setData((d) => ({ ...d, categories: { data: c, loading: false, error: null } })),
      (e) => setData((d) => ({ ...d, categories: { ...d.categories, loading: false, error: e } })),
    ), 'categories');
    guard(() => s.watchTasks(
      (t, meta) => setData((d) => ({ ...d, tasks: { data: t, meta, loading: d.tasks.loading && meta.fromCache, error: null } })),
      (e) => setData((d) => ({ ...d, tasks: { ...d.tasks, loading: false, error: e } })),
    ), 'tasks');
    guard(() => s.watchDocuments(
      (docs) => setData((d) => ({ ...d, documents: { data: docs, loading: false, error: null } })),
      (e) => setData((d) => ({ ...d, documents: { ...d.documents, loading: false, error: e } })),
    ), 'documents');
    return () => unsubs.forEach((u) => u());
  }, [backend, uid, member]);

  return <DataContext.Provider value={data}>{children}</DataContext.Provider>;
}

function ReconcilerProvider({ children }: { children: ReactNode }) {
  const backend = useBackendInternal();
  const { session } = useContext(SessionContext);
  const data = useContext(DataContext);
  const dataRef = useRef(data);
  dataRef.current = data;
  const role = session?.role ?? null;
  const roleRef = useRef(role);
  roleRef.current = role;
  const [lastReport, setLastReport] = useState<ReconcileReport | null>(null);
  const [recentLog, setRecentLog] = useState<ReconcileLogEntry[]>([]);
  const [running, setRunning] = useState(false);

  const reconciler = useMemo((): Reconciler | null => {
    if (!role) return null;
    try {
      return createReconciler({
        store: backend.store,
        calendar: backend.calendar,
        tokens: backend.tokens,
        me: () => roleRef.current,
        getProfiles: () => dataRef.current?.profiles.data ?? {},
        getHousehold: () => dataRef.current?.household.data ?? null,
        appUrl: config.appUrl,
      });
    } catch (e) {
      console.warn('Reconciler unavailable:', e);
      return null;
    }
  }, [backend, role, session?.uid]);

  const ready = data != null && !data.profiles.loading && !data.household.loading && !data.tasks.loading;
  const readyRef = useRef(ready);
  readyRef.current = ready;

  const runNow = useCallback((opts?: { manual?: boolean }) => {
    const d = dataRef.current;
    if (!reconciler || !d || !readyRef.current || !backend.tokens.hasToken('calendar')) return;
    setRunning(true);
    reconciler
      .run(d.tasks.data, { manual: opts?.manual === true })
      .then((r) => {
        setLastReport(r);
        if (r.log?.length) setRecentLog((cur) => [...[...r.log!].reverse(), ...cur].slice(0, RECENT_LOG_MAX));
      })
      .catch((e: unknown) => {
        if (!googleSignals.report(e, 'calendar')) console.warn('Reconciler run failed:', e);
      })
      .finally(() => setRunning(reconciler.isRunning()));
  }, [reconciler, backend]);

  // Debounced run after task / profile / household changes.
  const tasksData = data?.tasks.data;
  const profilesData = data?.profiles.data;
  const householdData = data?.household.data;
  useEffect(() => {
    if (!ready) return;
    const t = window.setTimeout(() => runNow(), RECONCILE_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [ready, tasksData, profilesData, householdData, runNow]);

  // Run as soon as a calendar token becomes available.
  useEffect(
    () => backend.tokens.onChange(() => {
      if (backend.tokens.hasToken('calendar')) runNow();
    }),
    [backend, runNow],
  );

  const value = useMemo<ReconcilerState>(() => ({ lastReport, running, runNow, recentLog }), [lastReport, running, runNow, recentLog]);
  return <ReconcilerContext.Provider value={value}>{children}</ReconcilerContext.Provider>;
}
