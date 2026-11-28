/**
 * Calendar data (shared). One CalendarProvider fetches for the whole app while at least one
 * useCalendar() consumer is mounted. Events live in memory only — never persisted.
 * - Window: 30 days back → 120 days ahead (domain/time.calendarWindow), singleEvents=true.
 * - Refetch: on first consumer mount, window focus / tab visible (throttled), view change, token
 *   change, calendar-id changes, and every household.pollSeconds while visible.
 * - Needs a calendar token: otherwise status 'needs-token' (inline "Load calendar" placeholder;
 *   call connect() inside a tap).
 * - Series-parent showOnShared flags fetched by recurringEventId and cached in memory.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useBackend } from './useBackend';
import { useSession } from './useSession';
import { useDataState } from './useData';
import { googleSignals } from './signals';
import { requestGrant, type ConnectResult } from './googleGrant';
import type { CalEvent, CalendarSource, Household, MergedEvent, Role, UserProfile } from '../domain/types';
import {
  filterView, mergeEvents, needsParentFlag, parentFlagKey, type CalendarView, type ShowOnSharedFlag,
} from '../domain/calendarMerge';
import { browserTimeZone, calendarWindow } from '../domain/time';
import { DEFAULT_POLL_SECONDS } from '../domain/defaults';

export type { CalendarView };

export interface CalendarSourceRef { calendarId: string; source: CalendarSource }
export interface CalendarFailure { calendarId: string; source: CalendarSource; error: Error }
export type CalendarStatus = 'idle' | 'needs-token' | 'loading' | 'ready' | 'error';

/** Personal + Ours calendars to read (never Deadlines). Pure; exported for tests and the Setup page. */
export function calendarSources(profiles: Partial<Record<Role, UserProfile>>, household: Household | null): CalendarSourceRef[] {
  const out: CalendarSourceRef[] = [];
  const seen = new Set<string>();
  const add = (calendarId: string | null | undefined, source: CalendarSource) => {
    if (!calendarId || seen.has(calendarId)) return;
    seen.add(calendarId);
    out.push({ calendarId, source });
  };
  add(household?.oursCalendarId, 'ours');
  for (const r of ['A', 'B'] as const) {
    const p = profiles[r];
    if (!p) continue;
    add(p.primaryCalendarId, r);
    p.extraCalendarIds.forEach((id) => { if (id !== p.deadlinesCalendarId) add(id, r); });
  }
  return out;
}

interface CalendarData {
  status: CalendarStatus;
  eventsBySource: Partial<Record<CalendarSource, CalEvent[]>>;
  failures: CalendarFailure[];
  error: Error | null;
  lastLoadedAt: Date | null;
  refreshing: boolean;
  flagsVersion: number;
}

interface CalendarCtx {
  data: CalendarData;
  parentFlags: ReadonlyMap<string, ShowOnSharedFlag>;
  sources: CalendarSourceRef[];
  window: { timeMin: string; timeMax: string };
  acquire: () => () => void;
  refetch: () => Promise<void>;
  invalidateParentFlag: (calendarId: string, recurringEventId: string) => void;
}

const initialData: CalendarData = { status: 'idle', eventsBySource: {}, failures: [], error: null, lastLoadedAt: null, refreshing: false, flagsVersion: 0 };
const CalendarContext = createContext<CalendarCtx | null>(null);
const FOCUS_THROTTLE_MS = 15_000;

export function CalendarProvider({ children }: { children: ReactNode }) {
  const backend = useBackend();
  const { session } = useSession();
  const { profiles, household } = useDataState();
  const [data, setData] = useState<CalendarData>(initialData);
  const [consumers, setConsumers] = useState(0);
  const flagsRef = useRef(new Map<string, ShowOnSharedFlag>());
  const seqRef = useRef(0);
  const lastFetchRef = useRef(0);

  const sources = useMemo(() => calendarSources(profiles.data, household.data), [profiles.data, household.data]);
  const sourcesKey = useMemo(() => JSON.stringify(sources), [sources]);
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;
  const [win, setWin] = useState(() => calendarWindow(new Date()));

  const refetch = useCallback(async () => {
    if (!session?.role) return;
    const seq = ++seqRef.current;
    lastFetchRef.current = Date.now();
    if (!backend.tokens.hasToken('calendar')) {
      setData((d) => ({ ...d, status: 'needs-token', refreshing: false }));
      return;
    }
    const srcs = sourcesRef.current;
    const w = calendarWindow(new Date());
    setWin(w);
    setData((d) => ({ ...d, status: d.lastLoadedAt ? d.status : 'loading', refreshing: true }));
    const results = await Promise.allSettled(srcs.map((s) => backend.calendar.listEvents(s.calendarId, s.source, w.timeMin, w.timeMax)));
    if (seq !== seqRef.current) return;
    const eventsBySource: Partial<Record<CalendarSource, CalEvent[]>> = {};
    const failures: CalendarFailure[] = [];
    results.forEach((r, i) => {
      const s = srcs[i];
      if (!s) return;
      if (r.status === 'fulfilled') {
        (eventsBySource[s.source] ??= []).push(...r.value);
      } else {
        const error = r.reason instanceof Error ? r.reason : new Error(String(r.reason));
        googleSignals.report(error, 'calendar');
        failures.push({ calendarId: s.calendarId, source: s.source, error });
      }
    });
    // Series-parent flags (cached in memory for the session).
    const needed = new Map<string, { calendarId: string; recurringEventId: string; source: CalendarSource }>();
    for (const list of Object.values(eventsBySource)) {
      for (const ev of list ?? []) {
        if (!needsParentFlag(ev) || !ev.recurringEventId) continue;
        const key = parentFlagKey(ev.calendarId, ev.recurringEventId);
        if (!flagsRef.current.has(key)) needed.set(key, { calendarId: ev.calendarId, recurringEventId: ev.recurringEventId, source: ev.source });
      }
    }
    await Promise.allSettled(
      [...needed.entries()].map(async ([key, n]) => {
        const parent = await backend.calendar.getEvent(n.calendarId, n.recurringEventId, n.source);
        flagsRef.current.set(key, parent?.showOnShared ?? null);
      }),
    );
    if (seq !== seqRef.current) return;
    const allFailed = srcs.length > 0 && failures.length === srcs.length;
    setData((d) => ({
      status: allFailed ? 'error' : 'ready',
      eventsBySource,
      failures,
      error: allFailed ? failures[0]?.error ?? null : null,
      lastLoadedAt: allFailed ? d.lastLoadedAt : new Date(),
      refreshing: false,
      flagsVersion: d.flagsVersion + 1,
    }));
  }, [backend, session?.role]);

  const active = consumers > 0 && session?.role != null;

  // Initial fetch + refetch when calendar ids change.
  useEffect(() => {
    if (active) void refetch();
  }, [active, sourcesKey, refetch]);

  // Token changes.
  useEffect(() => {
    if (!active) return;
    return backend.tokens.onChange(() => { void refetch(); });
  }, [active, backend, refetch]);

  // Focus / visibility + polling while visible.
  const pollSeconds = household.data?.pollSeconds ?? DEFAULT_POLL_SECONDS;
  useEffect(() => {
    if (!active) return;
    const maybe = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchRef.current > FOCUS_THROTTLE_MS) void refetch();
    };
    window.addEventListener('focus', maybe);
    document.addEventListener('visibilitychange', maybe);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refetch();
    }, Math.max(30, pollSeconds) * 1000);
    return () => {
      window.removeEventListener('focus', maybe);
      document.removeEventListener('visibilitychange', maybe);
      window.clearInterval(timer);
    };
  }, [active, refetch, pollSeconds]);

  // Reset on sign-out / person switch.
  useEffect(() => {
    flagsRef.current.clear();
    seqRef.current++;
    setData(initialData);
  }, [session?.uid]);

  const acquire = useCallback(() => {
    setConsumers((n) => n + 1);
    return () => setConsumers((n) => n - 1);
  }, []);

  const invalidateParentFlag = useCallback((calendarId: string, recurringEventId: string) => {
    flagsRef.current.delete(parentFlagKey(calendarId, recurringEventId));
  }, []);

  const value = useMemo<CalendarCtx>(
    () => ({ data, parentFlags: flagsRef.current, sources, window: win, acquire, refetch, invalidateParentFlag }),
    [data, sources, win, acquire, refetch, invalidateParentFlag],
  );
  return <CalendarContext.Provider value={value}>{children}</CalendarContext.Provider>;
}

export interface UseCalendar {
  status: CalendarStatus;
  /** True while status is 'needs-token': render the inline "Load calendar" placeholder. */
  needsToken: boolean;
  /** All merged rows (A + B + Ours, deduped; Deadlines never included). */
  merged: MergedEvent[];
  /** `merged` filtered by the view. */
  events: MergedEvent[];
  view: CalendarView;
  failures: CalendarFailure[];
  error: Error | null;
  lastLoadedAt: Date | null;
  refreshing: boolean;
  sources: CalendarSourceRef[];
  window: { timeMin: string; timeMax: string };
  /** Zone used for display (my profile's timeZone, else the browser's). */
  timeZone: string;
  refetch: () => Promise<void>;
  /** Call DIRECTLY in a tap handler: grants the calendar scope; data loads automatically afterwards. */
  connect: () => Promise<ConnectResult>;
  /** After changing a series' flag: drop the cached parent flag, then refetch(). */
  invalidateParentFlag: (calendarId: string, recurringEventId: string) => void;
}

export function useCalendar(view: CalendarView = 'everything'): UseCalendar {
  const ctx = useContext(CalendarContext);
  if (!ctx) throw new Error('useCalendar must be used inside <BackendProvider>');
  const backend = useBackend();
  const { session } = useSession();
  const { profiles } = useDataState();
  const me = session?.role ? profiles.data[session.role] ?? null : null;
  const timeZone = me?.timeZone ?? browserTimeZone();
  const { acquire, refetch } = ctx;

  useEffect(() => acquire(), [acquire]);

  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) { firstView.current = false; return; }
    void refetch();
  }, [view, refetch]);

  const { data, parentFlags } = ctx;
  const mergedResult = useMemo((): { list: MergedEvent[]; error: Error | null } => {
    const hasEvents = Object.values(data.eventsBySource).some((l) => (l?.length ?? 0) > 0);
    if (!hasEvents) return { list: [], error: null };
    try {
      return { list: mergeEvents(data.eventsBySource, { parentFlags, timeZone, viewer: session?.role ?? null }), error: null };
    } catch (e) {
      return { list: [], error: e instanceof Error ? e : new Error(String(e)) };
    }
    // data.flagsVersion is a dependency because the parent-flag cache is mutable.
  }, [data.eventsBySource, data.flagsVersion, parentFlags, timeZone, session?.role]);

  const filtered = useMemo((): { list: MergedEvent[]; error: Error | null } => {
    if (mergedResult.list.length === 0) return { list: [], error: null };
    try {
      return { list: filterView(mergedResult.list, view), error: null };
    } catch (e) {
      return { list: [], error: e instanceof Error ? e : new Error(String(e)) };
    }
  }, [mergedResult.list, view]);

  const connect = useCallback(
    () => requestGrant(backend, { sessionEmail: session?.email ?? null, myProfile: me }, 'calendar'),
    [backend, session?.email, me],
  );

  const error = mergedResult.error ?? filtered.error ?? data.error;
  return {
    status: mergedResult.error || filtered.error ? 'error' : data.status,
    needsToken: data.status === 'needs-token',
    merged: mergedResult.list,
    events: filtered.list,
    view,
    failures: data.failures,
    error,
    lastLoadedAt: data.lastLoadedAt,
    refreshing: data.refreshing,
    sources: ctx.sources,
    window: ctx.window,
    timeZone,
    refetch,
    connect,
    invalidateParentFlag: ctx.invalidateParentFlag,
  };
}
