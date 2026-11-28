import { useContext } from 'react';
import { ReconcilerContext, type ReconcilerState } from './contexts';

/** Reconciler status (last report, running) and a manual trigger. */
export function useReconciler(): ReconcilerState {
  return useContext(ReconcilerContext);
}
