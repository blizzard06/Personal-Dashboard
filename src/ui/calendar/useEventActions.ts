/**
 * Calendar writes for the event sheets (ui-calendar-builder).
 * EVERY function here must be called DIRECTLY in a tap handler (no await before it): when there
 * is no calendar token it starts the Google grant synchronously (GIS needs the user gesture), then
 * waits for it before writing. Writes go through useBackend().calendar only (sendUpdates=none is
 * added by the client). Errors are reported to the status slot when they are auth/scope problems.
 */
import { useCallback, useMemo } from 'react';
import type { CalEvent, MergedEvent } from '../../domain/types';
import type { GoogleEventBody } from '../../services/backend';
import { useBackend } from '../../state/useBackend';
import { useSession } from '../../state/useSession';
import { useProfiles } from '../../state/useProfiles';
import { useHousehold } from '../../state/useHousehold';
import { useCalendar } from '../../state/useCalendar';
import { startCalendarGestureIfNeeded } from '../../state/googleGrant';
import { googleSignals } from '../../state/signals';
import { useToast } from '../../state/useToast';
import { userMessageFor } from '../../services/google/errors';
import { UNDO_MS } from '../../domain/defaults';
import { buildEventInsertBody, buildEventPatch, flagTargets, showOnSharedPatch, type EventForm, type ShareScope } from './calendarUi';
import { eventRef, pendingDeletes } from './pendingDeletes';

export type ActionResult = { ok: true } | { ok: false; message: string };

export interface EventActions {
  /** Calendar id for "mine" (my primary) and "ours" (null when Ours isn't set up). */
  targets: { mine: string | null; ours: string | null };
  create: (form: EventForm) => Promise<ActionResult>;
  update: (event: CalEvent, form: EventForm) => Promise<ActionResult>;
  setShowInOurs: (event: CalEvent, flag: '1' | '0', scope: ShareScope) => Promise<ActionResult>;
  moveToOurs: (event: CalEvent) => Promise<ActionResult>;
  /** Hides the event, shows an Undo toast, deletes in Google when the toast ends. */
  remove: (merged: MergedEvent, label: string) => Promise<ActionResult>;
}

export function useEventActions(): EventActions {
  const backend = useBackend();
  const { session } = useSession();
  const { me } = useProfiles();
  const { household } = useHousehold();
  const { refetch, invalidateParentFlag, timeZone } = useCalendar();
  const toast = useToast();

  const mine = me?.primaryCalendarId ?? session?.email ?? null;
  const ours = household?.oursCalendarId ?? null;

  /** Starts the gesture synchronously, then runs `write` once a token exists. */
  const run = useCallback(
    (write: () => Promise<void>): Promise<ActionResult> => {
      const grantP = startCalendarGestureIfNeeded(backend, { sessionEmail: session?.email ?? null, myProfile: me });
      return (async (): Promise<ActionResult> => {
        if (grantP) {
          const g = await grantP;
          if (!g.ok) return { ok: false, message: g.error.message };
        }
        try {
          await write();
        } catch (e) {
          googleSignals.report(e, 'calendar');
          return { ok: false, message: userMessageFor(e) };
        }
        void refetch();
        return { ok: true };
      })();
    },
    [backend, session?.email, me, refetch],
  );

  const create = useCallback(
    (form: EventForm) => {
      const calendarId = form.target === 'ours' ? ours : mine;
      const body = buildEventInsertBody(form, timeZone);
      return run(async () => {
        if (!calendarId) throw new Error(form.target === 'ours' ? 'The Ours calendar isn’t set up yet. Finish it in Setup & Health.' : 'Your calendar isn’t connected yet.');
        await backend.calendar.insertEvent(calendarId, body);
      });
    },
    [run, ours, mine, timeZone, backend],
  );

  const update = useCallback(
    (event: CalEvent, form: EventForm) => {
      const patch = buildEventPatch(form, timeZone);
      return run(() => backend.calendar.patchEvent(event.calendarId, event.id, patch));
    },
    [run, timeZone, backend],
  );

  const setShowInOurs = useCallback(
    (event: CalEvent, flag: '1' | '0', scope: ShareScope) => {
      const patch: GoogleEventBody = showOnSharedPatch(flag);
      const ids = flagTargets(event, scope);
      return run(async () => {
        for (const id of ids) await backend.calendar.patchEvent(event.calendarId, id, patch);
        if (event.recurringEventId) invalidateParentFlag(event.calendarId, event.recurringEventId);
      });
    },
    [run, backend, invalidateParentFlag],
  );

  const moveToOurs = useCallback(
    (event: CalEvent) =>
      run(async () => {
        if (!ours) throw new Error('The Ours calendar isn’t set up yet. Finish it in Setup & Health.');
        await backend.calendar.moveEvent(event.calendarId, event.id, ours);
      }),
    [run, backend, ours],
  );

  const remove = useCallback(
    (merged: MergedEvent, label: string) => {
      const ev = merged.event;
      const ref = eventRef(ev.calendarId, ev.id);
      let undone = false;
      let resolveWindow: () => void = () => {};
      const windowP = new Promise<void>((r) => { resolveWindow = r; });
      pendingDeletes.hide(ref);
      const timer = window.setTimeout(resolveWindow, UNDO_MS);
      toast.undo({
        message: `Deleted “${label}”`,
        durationMs: UNDO_MS,
        onUndo: () => {
          undone = true;
          window.clearTimeout(timer);
          pendingDeletes.show(ref);
          resolveWindow();
        },
      });
      return run(async () => {
        await windowP;
        if (undone) return;
        try {
          await backend.calendar.deleteEvent(ev.calendarId, ev.id);
          await refetch();
        } finally {
          pendingDeletes.show(ref);
        }
      }).then((r) => {
        if (!r.ok) {
          pendingDeletes.show(ref);
          toast.error(`${r.message}`, 'Couldn’t delete the event');
        }
        return r;
      });
    },
    [run, backend, refetch, toast],
  );

  return useMemo(
    () => ({ targets: { mine, ours }, create, update, setShowInOurs, moveToOurs, remove }),
    [mine, ours, create, update, setShowInOurs, moveToOurs, remove],
  );
}
