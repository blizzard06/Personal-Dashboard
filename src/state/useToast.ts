import { showToast, showUndoToast, type ToastOptions, type UndoToastOptions } from '../ui/components/UndoToast';

export interface UseToast {
  show: (o: ToastOptions) => string;
  undo: (o: UndoToastOptions) => string;
  error: (message: string, title?: string) => string;
}

const api: UseToast = {
  show: showToast,
  undo: showUndoToast,
  error: (message, title) => showToast({ message, title, tone: 'danger', durationMs: 8000 }),
};

/** Toast + Undo helpers (stable object). */
export function useToast(): UseToast {
  return api;
}
