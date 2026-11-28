/**
 * Events the user just deleted, hidden while the Undo toast is up (ui-calendar-builder).
 * The Google delete runs only when the Undo window ends, so Undo never has to re-create an event.
 */
import { useSyncExternalStore } from 'react';

let hidden: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function eventRef(calendarId: string, eventId: string): string {
  return `${calendarId}|${eventId}`;
}

function set(next: ReadonlySet<string>) {
  hidden = next;
  listeners.forEach((l) => l());
}

export const pendingDeletes = {
  get: (): ReadonlySet<string> => hidden,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => { listeners.delete(l); };
  },
  hide(ref: string) { set(new Set([...hidden, ref])); },
  show(ref: string) {
    if (!hidden.has(ref)) return;
    const next = new Set(hidden);
    next.delete(ref);
    set(next);
  },
  /** Test helper. */
  reset() { set(new Set()); },
};

export function usePendingDeletes(): ReadonlySet<string> {
  return useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.get, pendingDeletes.get);
}
