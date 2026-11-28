/**
 * Global editor state (shared): one TaskEditor and one EventSheet, hosted by AppLayout's
 * EditorHost, openable from anywhere (FAB, Today, Calendar, Docs, deep links).
 *
 * The FAB calls quickAdd(kind). A route-level page may override what "+" does for a kind with
 * useQuickAddHandler(kind, handler) while it is mounted (e.g. Calendar pre-fills the selected
 * day); otherwise the global editor opens with no defaults.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CalEvent, ISODate, HHmm, ListId, MergedEvent, Role } from '../domain/types';

export interface TaskEditorDefaults {
  title: string;
  list: ListId;
  assignees: Role[];
  categoryId: string | null;
  dueDate: ISODate | null;
  dueTime: HHmm | null;
}

/** Open the editor for an existing task (taskId) or a new one (defaults). */
export interface TaskEditorRequest { taskId?: string; defaults?: Partial<TaskEditorDefaults> }

export type EventSheetRequest =
  /** View/edit an existing (merged) event. Partner's personal events are read-only. */
  | { mode: 'view'; merged: MergedEvent }
  /** Create a new event (on my primary calendar or Ours). */
  | { mode: 'create'; defaults?: { date?: ISODate; time?: HHmm; allDay?: boolean; target?: 'mine' | 'ours' } }
  /** Open the "Share with <Partner>" options for one of my events. */
  | { mode: 'share'; event: CalEvent };

export type QuickAddKind = 'task' | 'event';

export interface EditorsApi {
  taskEditor: TaskEditorRequest | null;
  eventSheet: EventSheetRequest | null;
  openTaskEditor: (req?: TaskEditorRequest) => void;
  closeTaskEditor: () => void;
  openEventSheet: (req: EventSheetRequest) => void;
  closeEventSheet: () => void;
  /** What the FAB calls. Uses a registered route handler, else opens the global editor. */
  quickAdd: (kind: QuickAddKind) => void;
  /** Internal: used by useQuickAddHandler. */
  registerQuickAdd: (kind: QuickAddKind, handler: () => void) => () => void;
}

const EditorsContext = createContext<EditorsApi | null>(null);

export function EditorsProvider({ children }: { children: ReactNode }) {
  const [taskEditor, setTaskEditor] = useState<TaskEditorRequest | null>(null);
  const [eventSheet, setEventSheet] = useState<EventSheetRequest | null>(null);
  const handlers = useRef<Record<QuickAddKind, (() => void)[]>>({ task: [], event: [] });

  const openTaskEditor = useCallback((req: TaskEditorRequest = {}) => setTaskEditor(req), []);
  const closeTaskEditor = useCallback(() => setTaskEditor(null), []);
  const openEventSheet = useCallback((req: EventSheetRequest) => setEventSheet(req), []);
  const closeEventSheet = useCallback(() => setEventSheet(null), []);
  const registerQuickAdd = useCallback((kind: QuickAddKind, handler: () => void) => {
    handlers.current[kind].push(handler);
    return () => {
      handlers.current[kind] = handlers.current[kind].filter((h) => h !== handler);
    };
  }, []);
  const quickAdd = useCallback((kind: QuickAddKind) => {
    const list = handlers.current[kind];
    const h = list[list.length - 1];
    if (h) h();
    else if (kind === 'task') setTaskEditor({});
    else setEventSheet({ mode: 'create' });
  }, []);

  const value = useMemo<EditorsApi>(
    () => ({ taskEditor, eventSheet, openTaskEditor, closeTaskEditor, openEventSheet, closeEventSheet, quickAdd, registerQuickAdd }),
    [taskEditor, eventSheet, openTaskEditor, closeTaskEditor, openEventSheet, closeEventSheet, quickAdd, registerQuickAdd],
  );
  return <EditorsContext.Provider value={value}>{children}</EditorsContext.Provider>;
}

export function useEditors(): EditorsApi {
  const ctx = useContext(EditorsContext);
  if (!ctx) throw new Error('useEditors must be used inside <EditorsProvider>');
  return ctx;
}

/** While mounted, "+ → To-do/Event" calls `handler` instead of opening the global editor. Pass null to not override. */
export function useQuickAddHandler(kind: QuickAddKind, handler: (() => void) | null): void {
  const { registerQuickAdd } = useEditors();
  const ref = useRef(handler);
  ref.current = handler;
  const enabled = handler != null;
  useEffect(() => {
    if (!enabled) return;
    return registerQuickAdd(kind, () => ref.current?.());
  }, [kind, enabled, registerQuickAdd]);
}
