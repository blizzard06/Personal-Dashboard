/** Small hooks for the To-dos screens. OWNER: ui-todos-builder. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { SnapshotMeta } from '../../services/backend';
import type { Task } from '../../domain/types';
import { useBackend } from '../../state/useBackend';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useReconciler } from '../../state/useReconciler';
import { useToast } from '../../state/useToast';

/** Current time, refreshed every `intervalMs` (relative labels, overdue state). */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Live "is there a calendar token in memory" flag. */
export function useHasCalendarToken(): boolean {
  const { tokens } = useBackend();
  return useSyncExternalStore(
    useCallback((cb: () => void) => tokens.onChange(cb), [tokens]),
    () => tokens.hasToken('calendar'),
    () => false,
  );
}

/**
 * "Alert not set — tap to fix". The returned function MUST be called directly in the tap
 * handler: without a calendar token it opens the Google grant synchronously, then runs the
 * reconciler once the grant succeeds; with a token it just re-runs the reconciler.
 */
export function useFixAlert(): () => void {
  const { connect } = useGoogleConnect();
  const { tokens } = useBackend();
  const { runNow } = useReconciler();
  const toast = useToast();
  return useCallback(() => {
    if (!tokens.hasToken('calendar')) {
      const p = connect('calendar');
      void p.then((r) => {
        if (r.ok) {
          runNow({ manual: true });
          toast.show({ message: 'Connected to Google. Setting the reminder now.', tone: 'success' });
        } else if (r.error.kind !== 'popup-closed') {
          toast.error(r.error.message, 'Alert not set');
        }
      });
      return;
    }
    runNow({ manual: true });
    toast.show({ message: 'Trying to set the reminder again.' });
  }, [tokens, connect, runNow, toast]);
}

/** Writes made within this many ms before the snapshot turned pending count as unsynced. */
const PENDING_SLACK_MS = 5_000;

/**
 * Exact when the store reports pendingIds (Firestore: doc.metadata.hasPendingWrites). Otherwise
 * the store only reports pending writes per snapshot, not per task. Approximate per row: while
 * the snapshot has pending writes, a task counts as "Not synced yet" when it was updated after
 * the moment the snapshot first became pending (minus a small slack).
 */
export function usePendingSync(meta: SnapshotMeta): (task: Task) => boolean {
  const pending = meta.hasPendingWrites;
  const ids = meta.pendingIds;
  const exact = useMemo(() => (ids ? new Set(ids) : null), [ids]);
  const [since, setSince] = useState<number | null>(() => (pending ? Date.now() - PENDING_SLACK_MS : null));
  useEffect(() => {
    setSince(pending ? Date.now() - PENDING_SLACK_MS : null);
  }, [pending]);
  return useCallback(
    (task: Task) => {
      if (exact) return exact.has(task.id);
      if (!pending) return false;
      if (since == null) return true;
      const t = Date.parse(task.updatedAt);
      return Number.isNaN(t) || t >= since;
    },
    [pending, since, exact],
  );
}
