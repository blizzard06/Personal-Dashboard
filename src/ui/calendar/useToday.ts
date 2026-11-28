/** Today's date (and "now") in a zone, refreshed every minute so pages roll over at midnight. */
import { useEffect, useState } from 'react';
import type { ISODate } from '../../domain/types';
import { safeTimeZone, todayISO } from '../../domain/time';

export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function useToday(zone: string): ISODate {
  const now = useNow();
  return todayISO(safeTimeZone(zone), now);
}
