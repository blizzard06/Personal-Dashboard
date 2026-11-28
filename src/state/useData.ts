import { useContext } from 'react';
import { DataContext, type DataState } from './contexts';

/** Internal: the shared live data (one listener per collection for the whole app). */
export function useDataState(): DataState {
  const d = useContext(DataContext);
  if (!d) throw new Error('state hooks must be used inside <BackendProvider>');
  return d;
}
