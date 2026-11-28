import { useContext } from 'react';
import { BackendContext } from './contexts';
import type { Backend } from '../services/backend';

/** The active Backend (demo or live). The ONLY way UI code reaches Firebase/Google. */
export function useBackend(): Backend {
  const b = useContext(BackendContext);
  if (!b) throw new Error('useBackend must be used inside <BackendProvider>');
  return b;
}
