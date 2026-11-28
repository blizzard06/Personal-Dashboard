import { useSyncExternalStore } from 'react';

function subscribe(cb: () => void): () => void {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}
const get = () => (typeof navigator === 'undefined' ? true : navigator.onLine);

/** navigator.onLine, live. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, get, () => true);
}
