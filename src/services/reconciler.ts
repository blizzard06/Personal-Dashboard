/**
 * Executes the alerts.ts plan against CalendarClient + DataStore. OWNER: alerts-builder.
 * - Never runs concurrently with itself (in-process mutex): a run requested while one is in flight
 *   is coalesced into ONE follow-up run with the latest tasks.
 * - Skips (skipped:'no-token') unless tokens.hasToken('calendar').
 * - Lists existing alert events on BOTH Deadlines calendars via
 *   calendar.listByPrivateProperty(calId, source, 'hdKind', 'deadline'). A calendar whose listing
 *   fails is left completely alone this run (no inserts, patches or deletes there).
 * - insert → on 409: getEvent; confirmed & matches → mark ok; confirmed & differs → patch → ok;
 *   cancelled → bump version and insert the new id ('recreate'); mark ok only after a confirmed
 *   read-back (or a successful write response).
 * - delete candidates: re-read with store.getTaskFromServer; delete only when the server confirms
 *   (done/deleted/missing/unassigned/undated/superseded); on read error skip. Max
 *   MAX_DELETIONS_PER_RUN; when exceeded, stop deleting, log 'paused', report paused. While paused,
 *   automatic runs delete nothing until a manual run (`run(tasks, {manual:true})`) or until no
 *   candidates are left.
 * - Recipient not set up (no deadlinesCalendarId) → alert state 'pending'; flushed automatically
 *   by the first run after the calendar appears.
 * - Loop breakers: the same calendar call failing 3 runs in a row is not retried (alert state
 *   'error') until the spec changes or a manual run; the same event patched to the same content 3
 *   times in a session (two devices fighting) stops; at most 200 Calendar writes per session
 *   (manual runs reset these).
 * - 'sharingRevoked' / 'forbidden' on a calendar: reported in `calendarProblems`, that calendar is
 *   skipped for 10 minutes (or until a manual run / the calendar id changes).
 * - Auth / scope errors abort the run and reject (BackendProvider reports them to googleSignals).
 * - Writes task alert state via store.setTaskAlert; logs every insert/patch/delete/recreate/paused
 *   via store.appendReconcilerLog (log failures never fail the run).
 */
import type { CalendarClient, DataStore, TokenBroker, Unsub } from './backend';
import type { CalEvent, CalendarSource, Household, ISOTimestamp, Role, Task, TaskAlert, UserProfile } from '../domain/types';
import {
  MAX_DELETIONS_PER_RUN, buildAlertEventBody, buildAlertPatch, alertMatchesSpec, desiredAlerts, okAlert, planReconcile,
  serverConfirmsOrphan, specWithVersion, type AlertSpec, type ReconcileAction,
} from '../domain/alerts';
import { ROLES } from '../domain/defaults';
import { classifyGoogleError, isAuthProblem, type GoogleErrorKind } from './google/errors';

export interface ReconcileError { taskId: string | null; recipient: Role | null; message: string }

export type ReconcileLogEntry = Parameters<DataStore['appendReconcilerLog']>[0];

/** An alert event that looks orphaned (shown on Setup & Health while clean-up is paused). */
export interface DeleteCandidate { calendarId: string; eventId: string; summary: string; taskId: string | null; recipient: Role | null; reason: string }

/** Plain copy for an alert that can't be written because the Deadlines calendar isn't usable. */
export function calendarAccessMessage(recipient: Role, me: Role, profiles: Partial<Record<Role, UserProfile>>): string {
  if (recipient === me) return "Your Deadlines calendar can't be changed by the dashboard. Open Setup & Health and run the Deadlines step again.";
  const name = profiles[recipient]?.displayName || 'Your partner';
  return `${name}'s Deadlines calendar isn't shared with you any more — ask ${name} to share it with you as "Make changes to events".`;
}

/** A Deadlines calendar this run could not use. */
export interface CalendarProblem { recipient: Role; calendarId: string; kind: GoogleErrorKind; message: string }

export interface ReconcileReport {
  startedAt: ISOTimestamp;
  finishedAt: ISOTimestamp;
  /** Set when the run did nothing. */
  skipped: 'no-token' | 'no-session' | null;
  inserted: number;
  patched: number;
  deleted: number;
  recreated: number;
  markedOk: number;
  /** Alerts left pending (e.g. partner not set up). */
  pending: number;
  errors: ReconcileError[];
  /**
   * Non-null when orphan clean-up stopped at the cap: "Alert clean-up paused (N look orphaned)".
   * `candidates` lists what a resumed (manual) run would look at, so a person can check first.
   */
  paused: { orphanCount: number; candidates?: DeleteCandidate[] } | null;
  /** Recipients whose alerts wait for them to finish setup (no Deadlines calendar yet). */
  waitingForSetup?: Role[];
  /** Calendars skipped this run (sharing removed/changed, network, …). */
  calendarProblems?: CalendarProblem[];
  /** Delete candidates left alone because the server read failed or could not be done. */
  skippedDeletes?: number;
  /** Everything this run wrote to Google, in order (same entries as the reconciler log). */
  log?: ReconcileLogEntry[];
}

export interface ReconcilerDeps {
  store: DataStore;
  calendar: CalendarClient;
  tokens: TokenBroker;
  /** Current role (null = no session; run is skipped). */
  me: () => Role | null;
  getProfiles: () => Partial<Record<Role, UserProfile>>;
  getHousehold: () => Household | null;
  appUrl: string;
  now?: () => Date;
}

export interface ReconcileRunOptions {
  /** A person asked for this run ("Fix alerts"): resets loop breakers and lifts a clean-up pause. */
  manual?: boolean;
}

export interface Reconciler {
  /** Runs (or queues one follow-up run) for `tasks`; resolves with that run's report. */
  run(tasks: Task[], opts?: ReconcileRunOptions): Promise<ReconcileReport>;
  isRunning(): boolean;
  lastReport(): ReconcileReport | null;
  /** Called after every finished run. */
  onReport(cb: (r: ReconcileReport) => void): Unsub;
}

/** Same call failing this many runs in a row → stop retrying it. */
export const MAX_CONSECUTIVE_FAILURES = 3;
/** Same event patched to the same content this many times in a session → stop (devices fighting). */
export const MAX_REPEAT_PATCHES = 3;
/** Calendar writes per session (loop breaker). */
export const MAX_WRITES_PER_SESSION = 200;
/** Cancelled-tombstone version bumps tried per alert per run. */
export const MAX_VERSION_BUMPS = 3;
/** How long a calendar with a sharing problem is skipped. */
export const CALENDAR_PROBLEM_BACKOFF_MS = 10 * 60_000;

const sourceFor = (role: Role): CalendarSource => (role === 'A' ? 'deadlinesA' : 'deadlinesB');

/**
 * A Deadlines calendar id is written by its owner but used by BOTH reconcilers (they insert into
 * it and delete hdKind=deadline events from it). Each device trusts the id its OWN person wrote
 * (the setup picker only offers calendars they own); it is refused only when it points at that
 * person's own primary / extra calendars or Ours (their own misconfiguration). The OTHER person's
 * id is refused when it points at my primary, extra or Deadlines calendar, or Ours (e.g. a
 * partner setting theirs to my primary or my Deadlines calendar): their alerts then wait as if not
 * set up on this device, and nothing is deleted there. So the partner's profile can never switch
 * off my own reconciliation.
 */
export function safeDeadlineIds(
  profiles: Partial<Record<Role, UserProfile>>,
  household: Household | null,
  me: Role,
): Partial<Record<Role, UserProfile>> {
  const idsOf = (p: UserProfile | undefined, withDeadlines: boolean) => {
    const out = new Set<string>();
    if (!p) return out;
    for (const id of [p.email, p.primaryCalendarId, ...(p.extraCalendarIds ?? []), withDeadlines ? p.deadlinesCalendarId : null]) {
      if (id) out.add(id.toLowerCase());
    }
    return out;
  };
  const ours = household?.oursCalendarId?.toLowerCase() ?? null;
  const partner: Role = me === 'A' ? 'B' : 'A';
  const out: Partial<Record<Role, UserProfile>> = { ...profiles };
  const refuse = (r: Role, taken: Set<string>) => {
    const p = profiles[r];
    const id = p?.deadlinesCalendarId?.toLowerCase();
    if (p && id && (taken.has(id) || id === ours)) out[r] = { ...p, deadlinesCalendarId: null };
  };
  refuse(me, idsOf(profiles[me], false));
  refuse(partner, idsOf(profiles[me], true));
  return out;
}

function candidateOf(d: Extract<ReconcileAction, { type: 'delete' }>): DeleteCandidate {
  return { calendarId: d.event.calendarId, eventId: d.event.id, summary: d.event.summary, taskId: d.taskId, recipient: d.recipient, reason: d.reason };
}

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e);
}

function specKey(spec: AlertSpec): string {
  return [spec.calendarId, spec.eventId, spec.summary, spec.description, spec.start.dateTime, spec.start.timeZone, spec.end.dateTime].join('|');
}

/** Thrown inside a run to abort it (auth/scope problems). */
class AbortRun extends Error {
  readonly inner: unknown;
  constructor(inner: unknown) {
    super('reconcile aborted');
    this.inner = inner;
  }
}

export function createReconciler(deps: ReconcilerDeps): Reconciler {
  const now = deps.now ?? (() => new Date());
  const listeners = new Set<(r: ReconcileReport) => void>();
  let running = false;
  let last: ReconcileReport | null = null;
  let queued: { tasks: Task[]; opts: ReconcileRunOptions; waiters: { resolve: (r: ReconcileReport) => void; reject: (e: unknown) => void }[] } | null = null;

  // Session state (loop breakers, pause).
  const failures = new Map<string, number>();
  const patchRepeats = new Map<string, number>();
  const calendarProblemsUntil = new Map<string, number>();
  let writes = 0;
  let cleanupPaused = false;

  function emit(r: ReconcileReport) {
    for (const l of [...listeners]) {
      try {
        l(r);
      } catch (e) {
        console.warn('Reconcile report listener failed:', e);
      }
    }
  }

  function run(tasks: Task[], opts: ReconcileRunOptions = {}): Promise<ReconcileReport> {
    if (running) {
      if (!queued) queued = { tasks, opts: { ...opts }, waiters: [] };
      else queued = { ...queued, tasks, opts: { manual: queued.opts.manual === true || opts.manual === true } };
      const q = queued;
      return new Promise((resolve, reject) => q.waiters.push({ resolve, reject }));
    }
    return start(tasks, opts);
  }

  async function start(tasks: Task[], opts: ReconcileRunOptions): Promise<ReconcileReport> {
    running = true;
    try {
      const report = await execute(tasks, opts);
      last = report;
      emit(report);
      return report;
    } finally {
      running = false;
      const q = queued;
      queued = null;
      if (q) {
        start(q.tasks, q.opts).then(
          (r) => q.waiters.forEach((w) => w.resolve(r)),
          (e: unknown) => q.waiters.forEach((w) => w.reject(e)),
        );
      }
    }
  }

  async function execute(tasks: Task[], opts: ReconcileRunOptions): Promise<ReconcileReport> {
    const startedAt = now().toISOString();
    const report: ReconcileReport = {
      startedAt, finishedAt: startedAt, skipped: null,
      inserted: 0, patched: 0, deleted: 0, recreated: 0, markedOk: 0, pending: 0,
      errors: [], paused: null, waitingForSetup: [], calendarProblems: [], skippedDeletes: 0, log: [],
    };
    const finish = () => {
      report.finishedAt = now().toISOString();
      return report;
    };
    const me = deps.me();
    if (!me) {
      report.skipped = 'no-session';
      return finish();
    }
    if (!deps.tokens.hasToken('calendar')) {
      report.skipped = 'no-token';
      return finish();
    }
    const manual = opts.manual === true;
    if (manual) {
      failures.clear();
      patchRepeats.clear();
      calendarProblemsUntil.clear();
      writes = 0;
    }
    const household = deps.getHousehold();
    const profiles = safeDeadlineIds(deps.getProfiles(), household, me);
    const appUrl = deps.appUrl;
    const tasksById = new Map(tasks.map((t) => [t.id, t] as const));
    const roleOfCalendar = new Map<string, Role>();
    const unavailable = new Set<string>();

    const err = (taskId: string | null, recipient: Role | null, message: string) => report.errors.push({ taskId, recipient, message });

    const log = async (entry: Omit<ReconcileLogEntry, 'at' | 'by'>) => {
      const full: ReconcileLogEntry = { at: now().toISOString(), by: me, ...entry };
      report.log?.push(full);
      try {
        await deps.store.appendReconcilerLog(full);
      } catch (e) {
        console.warn('Reconciler log write failed:', e);
      }
    };

    const calendarProblem = (recipient: Role, calendarId: string, e: unknown) => {
      const kind = classifyGoogleError(e);
      unavailable.add(calendarId);
      if (kind === 'sharingRevoked' || kind === 'forbidden') calendarProblemsUntil.set(calendarId, now().getTime() + CALENDAR_PROBLEM_BACKOFF_MS);
      if (!report.calendarProblems?.some((p) => p.calendarId === calendarId)) {
        report.calendarProblems?.push({ recipient, calendarId, kind, message: messageOf(e) });
      }
    };

    /** Classifies a failed Google call; auth/scope abort the whole run. */
    const handleGoogleError = (e: unknown, calendarId: string, recipient: Role) => {
      if (isAuthProblem(e)) throw new AbortRun(e);
      const kind = classifyGoogleError(e);
      if (kind === 'sharingRevoked' || kind === 'forbidden') calendarProblem(recipient, calendarId, e);
      return kind;
    };

    try {
      // 1. Existing alert events on both Deadlines calendars.
      const existing: CalEvent[] = [];
      for (const role of ROLES) {
        const calId = profiles[role]?.deadlinesCalendarId;
        if (!calId) continue;
        roleOfCalendar.set(calId, role);
        const blockedUntil = calendarProblemsUntil.get(calId);
        if (blockedUntil != null && blockedUntil > now().getTime()) {
          unavailable.add(calId);
          report.calendarProblems?.push({ recipient: role, calendarId: calId, kind: 'sharingRevoked', message: 'Skipped: sharing of this calendar was removed or changed.' });
          continue;
        }
        try {
          const events = await deps.calendar.listByPrivateProperty(calId, sourceFor(role), 'hdKind', 'deadline');
          for (const e of events) if (e.calendarId === calId && e.hdKind === 'deadline' && e.status !== 'cancelled') existing.push(e);
        } catch (e) {
          if (isAuthProblem(e)) throw new AbortRun(e);
          calendarProblem(role, calId, e);
          err(null, role, `Couldn't read alerts on ${role === me ? 'your' : "your partner's"} Deadlines calendar: ${messageOf(e)}`);
        }
      }

      // 2. Plan.
      const plan = planReconcile({ tasks, profiles, household, existing, appUrl, now: startedAt });
      const waiting = new Set<Role>();
      for (const t of tasksById.values()) {
        const d = desiredAlerts(t, profiles, household, { appUrl });
        report.pending += d.blocked.length;
        d.blocked.forEach((b) => waiting.add(b.recipient));
        report.pending += d.specs.filter((s) => unavailable.has(s.calendarId)).length;
      }
      report.waitingForSetup = ROLES.filter((r) => waiting.has(r));

      const setAlert = async (taskId: string, recipient: Role, alert: TaskAlert): Promise<boolean> => {
        try {
          await deps.store.setTaskAlert(taskId, recipient, alert);
          return true;
        } catch (e) {
          err(taskId, recipient, `Couldn't save the alert state: ${messageOf(e)}`);
          return false;
        }
      };

      const markError = async (spec: AlertSpec, message: string) => {
        const cur = tasksById.get(spec.taskId)?.alerts[spec.recipient];
        if (cur?.state === 'error' && cur.lastError === message) return;
        await setAlert(spec.taskId, spec.recipient, {
          calendarId: spec.calendarId, eventId: cur?.eventId ?? null, version: spec.version, state: 'error', lastError: message, syncedAt: cur?.syncedAt ?? null,
        });
      };

      const markOk = async (spec: AlertSpec) => {
        const cur = tasksById.get(spec.taskId)?.alerts[spec.recipient];
        const next = okAlert(spec, now().toISOString());
        if (cur && cur.state === 'ok' && cur.eventId === next.eventId && cur.calendarId === next.calendarId && cur.version === next.version && cur.lastError == null) return;
        if (await setAlert(spec.taskId, spec.recipient, next)) report.markedOk++;
      };

      /** Loop breaker gate for a Calendar write. Returns false when the call must not be made. */
      const gate = async (key: string, spec: AlertSpec | null, taskId: string | null, recipient: Role | null): Promise<boolean> => {
        if ((failures.get(key) ?? 0) >= MAX_CONSECUTIVE_FAILURES) {
          const message = `Stopped retrying after ${MAX_CONSECUTIVE_FAILURES} failures. Tap Fix alerts to try again.`;
          err(taskId, recipient, message);
          if (spec) await markError(spec, message);
          return false;
        }
        if (writes >= MAX_WRITES_PER_SESSION) {
          err(taskId, recipient, `Paused: more than ${MAX_WRITES_PER_SESSION} calendar changes this session. Tap Fix alerts to continue.`);
          return false;
        }
        return true;
      };
      const failed = (key: string) => failures.set(key, (failures.get(key) ?? 0) + 1);
      const succeeded = (key: string) => failures.delete(key);

      /** A failed write: transient errors keep 'pending'; permanent ones mark 'error'. */
      const writeFailed = async (spec: AlertSpec, key: string, e: unknown) => {
        failed(key);
        const kind = handleGoogleError(e, spec.calendarId, spec.recipient);
        err(spec.taskId, spec.recipient, messageOf(e));
        if (kind === 'sharingRevoked' || kind === 'forbidden') {
          await markError(spec, calendarAccessMessage(spec.recipient, me, profiles));
          return;
        }
        if (kind === 'network' || kind === 'server' || kind === 'rateLimit') return;
        await markError(spec, messageOf(e));
      };

      const doPatch = async (spec: AlertSpec, eventId: string): Promise<'ok' | 'gone' | 'failed'> => {
        const key = `patch:${specKey(spec)}`;
        const repeatKey = `${spec.calendarId}|${eventId}|${specKey(spec)}`;
        if ((patchRepeats.get(repeatKey) ?? 0) >= MAX_REPEAT_PATCHES) {
          const message = 'This alert keeps being changed back, so the dashboard stopped updating it. Tap Fix alerts to try again.';
          err(spec.taskId, spec.recipient, message);
          await markError(spec, message);
          return 'failed';
        }
        if (!(await gate(key, spec, spec.taskId, spec.recipient))) return 'failed';
        try {
          writes++;
          await deps.calendar.patchEvent(spec.calendarId, eventId, buildAlertPatch(spec));
        } catch (e) {
          const k = classifyGoogleError(e);
          if (k === 'notFound' || k === 'gone') return 'gone';
          await writeFailed(spec, key, e);
          return 'failed';
        }
        succeeded(key);
        patchRepeats.set(repeatKey, (patchRepeats.get(repeatKey) ?? 0) + 1);
        report.patched++;
        await log({ action: 'patch', taskId: spec.taskId, recipient: spec.recipient, eventId, detail: `Updated alert to ${spec.start.dateTime} ${spec.start.timeZone}` });
        await markOk(spec);
        return 'ok';
      };

      const doInsert = async (initial: AlertSpec) => {
        let spec = initial;
        for (let bump = 0; bump <= MAX_VERSION_BUMPS; bump++) {
          if (unavailable.has(spec.calendarId)) return;
          const key = `insert:${specKey(spec)}`;
          if (!(await gate(key, spec, spec.taskId, spec.recipient))) return;
          try {
            writes++;
            await deps.calendar.insertEvent(spec.calendarId, buildAlertEventBody(spec));
            succeeded(key);
            if (bump > 0) {
              report.recreated++;
              await log({
                action: 'recreate', taskId: spec.taskId, recipient: spec.recipient, eventId: spec.eventId,
                detail: `Old alert was deleted in Google Calendar; created version ${spec.version}`,
              });
            } else {
              report.inserted++;
              await log({ action: 'insert', taskId: spec.taskId, recipient: spec.recipient, eventId: spec.eventId, detail: `Created alert for ${spec.start.dateTime} ${spec.start.timeZone}` });
            }
            await markOk(spec);
            return;
          } catch (e) {
            if (classifyGoogleError(e) !== 'conflict') {
              await writeFailed(spec, key, e);
              return;
            }
          }
          // 409: the id exists. Read it back before deciding anything.
          let found: CalEvent | null;
          try {
            found = await deps.calendar.getEvent(spec.calendarId, spec.eventId, sourceFor(spec.recipient));
          } catch (e) {
            await writeFailed(spec, `get:${specKey(spec)}`, e);
            return;
          }
          if (!found) {
            failed(key);
            err(spec.taskId, spec.recipient, 'Google said the alert exists but it could not be read back. Will retry.');
            return;
          }
          succeeded(key);
          if (found.status === 'cancelled') {
            spec = specWithVersion(spec, spec.version + 1);
            continue;
          }
          if (alertMatchesSpec(found, spec)) {
            await markOk(spec); // another device created it: confirmed by the read-back
            return;
          }
          const r = await doPatch(spec, found.id);
          if (r === 'gone') {
            spec = specWithVersion(spec, spec.version + 1);
            continue;
          }
          return;
        }
        err(initial.taskId, initial.recipient, 'Too many deleted versions of this alert; will try again later.');
      };

      /** Alerts on a calendar whose sharing was removed: say so on the row (not a silent "syncing"). */
      const accessProblem = (calendarId: string) => report.calendarProblems?.find((p) => p.calendarId === calendarId && (p.kind === 'sharingRevoked' || p.kind === 'forbidden'));
      const skipUnavailable = async (spec: AlertSpec) => {
        if (accessProblem(spec.calendarId)) await markError(spec, calendarAccessMessage(spec.recipient, me, profiles));
      };

      const deletes: Extract<ReconcileAction, { type: 'delete' }>[] = [];
      for (const action of plan) {
        switch (action.type) {
          case 'insert':
            if (unavailable.has(action.spec.calendarId)) { await skipUnavailable(action.spec); break; }
            await doInsert(action.spec);
            break;
          case 'patch': {
            if (unavailable.has(action.spec.calendarId)) { await skipUnavailable(action.spec); break; }
            const r = await doPatch(action.spec, action.event.id);
            if (r === 'gone') await doInsert(specWithVersion(action.spec, action.spec.version + 1));
            break;
          }
          case 'markOk':
            if (action.alert.calendarId && unavailable.has(action.alert.calendarId)) break;
            if (await setAlert(action.taskId, action.recipient, action.alert)) report.markedOk++;
            break;
          case 'markPending': {
            const cur = tasksById.get(action.taskId)?.alerts[action.recipient];
            await setAlert(action.taskId, action.recipient, {
              calendarId: null, eventId: null, version: cur?.version ?? 1, state: 'pending', lastError: null, syncedAt: null,
            });
            break;
          }
          case 'delete':
            if (!unavailable.has(action.event.calendarId)) deletes.push(action);
            break;
        }
      }

      // 3. Orphan clean-up (server-confirmed, capped).
      if (deletes.length === 0) {
        cleanupPaused = false;
      } else if (cleanupPaused && !manual) {
        report.paused = { orphanCount: deletes.length, candidates: deletes.map(candidateOf) };
      } else {
        let processed = 0;
        let deleted = 0;
        for (const d of deletes) {
          if (deleted >= MAX_DELETIONS_PER_RUN) break;
          processed++;
          const recipient = d.recipient ?? roleOfCalendar.get(d.event.calendarId) ?? null;
          if (!d.taskId) {
            report.skippedDeletes = (report.skippedDeletes ?? 0) + 1;
            continue;
          }
          let serverTask: Task | null;
          try {
            serverTask = await deps.store.getTaskFromServer(d.taskId);
          } catch (e) {
            report.skippedDeletes = (report.skippedDeletes ?? 0) + 1;
            err(d.taskId, recipient, `Skipped removing an old alert: couldn't check the to-do (${messageOf(e)})`);
            continue;
          }
          if (!serverConfirmsOrphan(d.event, serverTask, profiles, household, { appUrl })) continue;
          const key = `delete:${d.event.calendarId}|${d.event.id}`;
          if (!(await gate(key, null, d.taskId, recipient))) continue;
          try {
            writes++;
            await deps.calendar.deleteEvent(d.event.calendarId, d.event.id);
          } catch (e) {
            const k = classifyGoogleError(e);
            if (k !== 'notFound' && k !== 'gone') {
              failed(key);
              if (recipient) handleGoogleError(e, d.event.calendarId, recipient);
              else if (isAuthProblem(e)) throw new AbortRun(e);
              err(d.taskId, recipient, `Couldn't remove an old alert: ${messageOf(e)}`);
              continue;
            }
          }
          succeeded(key);
          deleted++;
          report.deleted++;
          await log({ action: 'delete', taskId: d.taskId, recipient, eventId: d.event.id, detail: `Removed alert (${d.reason})` });
          // The deleted id is now a tombstone: point the stored alert at the next version.
          if (serverTask && recipient) {
            const cur = serverTask.alerts[recipient];
            if (cur && cur.eventId === d.event.id) {
              await setAlert(serverTask.id, recipient, {
                calendarId: null, eventId: null, version: cur.version + 1, state: 'pending', lastError: null, syncedAt: null,
              });
            }
          }
        }
        const remaining = deletes.length - processed;
        if (remaining > 0) {
          report.paused = { orphanCount: remaining, candidates: deletes.slice(processed).map(candidateOf) };
          if (!cleanupPaused) {
            await log({
              action: 'paused', taskId: null, recipient: null, eventId: null,
              detail: `Alert clean-up paused after ${deleted} deletions (${remaining} more look orphaned)`,
            });
          }
          cleanupPaused = true;
        } else {
          cleanupPaused = false;
        }
      }
    } catch (e) {
      if (e instanceof AbortRun) throw e.inner;
      throw e;
    }
    return finish();
  }

  return {
    run,
    isRunning: () => running,
    lastReport: () => last,
    onReport(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
