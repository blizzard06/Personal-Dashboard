/**
 * The ONE status slot (shared). Priority (brief): Reconnect Google > Alert not set > Health red.
 * ("Load calendar" is NOT here — it is an inline placeholder in the events area.)
 * "Alert clean-up paused" ranks after Alert not set. Everything below the top item is a count
 * badge on the avatar.
 */
import { useMemo } from 'react';
import { useDataState } from './useData';
import { useSession } from './useSession';
import { useGoogleProblem, useHealthRedCount } from './signals';
import { useReconciler } from './useReconciler';
import type { Role, Task, UserProfile } from '../domain/types';
import { calendarAccessMessage } from '../services/reconciler';

export type StatusKind = 'reconnect-google' | 'wrong-account' | 'alert-not-set' | 'cleanup-paused' | 'calendar-access' | 'health-red';

export interface StatusItem {
  kind: StatusKind;
  tone: 'danger' | 'warning';
  /** Plain, specific copy, e.g. "2 alerts not set — tap to fix". */
  message: string;
  /** Button label, e.g. "Reconnect Google". */
  actionLabel: string;
  /**
   * What the action does. 'connect-calendar' MUST be handled by calling
   * useGoogleConnect().connect('calendar') directly in the click handler.
   */
  action: { type: 'connect-calendar' } | { type: 'navigate'; to: string } | { type: 'run-reconciler' };
  count?: number;
}

export interface UseStatus {
  top: StatusItem | null;
  others: StatusItem[];
  /** Number of items besides `top` (avatar badge). */
  otherCount: number;
}

/** Open, dated task alerts that are not set for a recipient who IS set up (has a Deadlines calendar). */
export function countAlertsNotSet(tasks: Task[], profiles: Partial<Record<Role, UserProfile>>): number {
  let n = 0;
  for (const t of tasks) {
    if (t.status !== 'open' || t.deletedAt != null || t.dueDate == null) continue;
    const bad = t.assignees.some((r) => {
      const a = t.alerts[r];
      if (a?.state === 'error') return true;
      return (a == null || a.state === 'pending') && profiles[r]?.deadlinesCalendarId != null;
    });
    if (bad) n++;
  }
  return n;
}

export function useStatus(): UseStatus {
  const { session } = useSession();
  const { tasks, profiles } = useDataState();
  const google = useGoogleProblem();
  const healthRed = useHealthRedCount();
  const { lastReport, running } = useReconciler();

  return useMemo(() => {
    const items: StatusItem[] = [];
    if (!session?.role) return { top: null, others: [], otherCount: 0 };
    if (google?.kind === 'wrong-account') {
      items.push({ kind: 'wrong-account', tone: 'danger', message: `Wrong Google account selected — pick ${google.expectedEmail}`, actionLabel: 'Try again', action: { type: 'connect-calendar' } });
    } else if (google) {
      items.push({
        kind: 'reconnect-google', tone: 'danger',
        message: google.kind === 'scope' ? 'Google permission is missing, so calendar and alerts are paused.' : 'Your Google connection expired, so calendar and alerts are paused.',
        actionLabel: 'Reconnect Google', action: { type: 'connect-calendar' },
      });
    }
    const notSet = running || tasks.loading ? 0 : countAlertsNotSet(tasks.data, profiles.data);
    if (notSet > 0) {
      items.push({
        kind: 'alert-not-set', tone: 'danger', count: notSet,
        message: notSet === 1 ? 'Alert not set for 1 to-do — tap to fix' : `Alerts not set for ${notSet} to-dos — tap to fix`,
        actionLabel: 'Fix alerts', action: { type: 'run-reconciler' },
      });
    }
    if (lastReport?.paused) {
      items.push({
        kind: 'cleanup-paused', tone: 'warning', count: lastReport.paused.orphanCount,
        message: `Alert clean-up paused (${lastReport.paused.orphanCount} look orphaned)`,
        // A manual run lifts the pause (connecting first, inside the tap, when there is no token).
        // Setup & Health lists what would be removed.
        actionLabel: 'Resume clean-up', action: { type: 'run-reconciler' },
      });
    }
    const access = (lastReport?.calendarProblems ?? []).find((p) => p.kind === 'sharingRevoked' || p.kind === 'forbidden');
    if (access) {
      items.push({
        kind: 'calendar-access', tone: 'warning',
        message: calendarAccessMessage(access.recipient, session.role, profiles.data),
        actionLabel: 'Open Setup & Health', action: { type: 'navigate', to: '/setup' },
      });
    }
    if (healthRed > 0) {
      items.push({
        kind: 'health-red', tone: 'warning', count: healthRed,
        message: healthRed === 1 ? '1 setup check needs attention' : `${healthRed} setup checks need attention`,
        actionLabel: 'Open Setup & Health', action: { type: 'navigate', to: '/setup' },
      });
    }
    const [top = null, ...others] = items;
    return { top, others, otherCount: others.length };
  }, [session?.role, google, tasks.loading, tasks.data, profiles.data, running, lastReport, healthRed]);
}
