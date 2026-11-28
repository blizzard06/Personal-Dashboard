/**
 * Runs the live Health reads (only once a token exists on this device) and builds the rows.
 * OWNER: ui-docs-setup-builder.
 * - Calendar: calendarList (defaults, sharing) + a one-day listEvents probe on the partner's
 *   primary and extra calendars. Read-only, re-run on open and on "Check again".
 * - Write test on the partner's Deadlines: only on demand (runWriteTest), never on open.
 * - Drive: permissions of my own folder and every indexed file I own (drive.file allows that).
 * - Reports the red-row count to healthSignals for the status slot.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CalendarListEntry, DriveClient } from '../../services/backend';
import type { Role } from '../../domain/types';
import { useBackend } from '../../state/useBackend';
import { useProfiles } from '../../state/useProfiles';
import { useHousehold } from '../../state/useHousehold';
import { useDocuments } from '../../state/useDocuments';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useSession } from '../../state/useSession';
import { googleSignals, healthSignals } from '../../state/signals';
import { userMessageFor } from '../../services/google/errors';
import { todayISO, safeTimeZone } from '../../domain/time';
import { buildHealthRows, countRed, permissionProblems, type CalendarHealthInput, type DriveFinding, type DriveHealthInput, type HealthRow, type ProbeState } from './healthChecks';
import { writeTestBody } from './setupEvents';
import { idsFolderIdOf } from '../documents/driveFolders';

export interface UseHealthChecks {
  rows: HealthRow[];
  redCount: number;
  calendarList: CalendarListEntry[];
  calendarStatus: CalendarHealthInput['status'];
  lastCheckedAt: Date | null;
  recheck: () => void;
  /** Call after a calendar token is available (e.g. inside the tap after connect). */
  runWriteTest: () => Promise<void>;
  writeTestRunning: boolean;
}

export function useHealthChecks(): UseHealthChecks {
  const backend = useBackend();
  const { session } = useSession();
  const { me, partner, myRole, partnerRole, nameOf } = useProfiles();
  const { effective: household } = useHousehold();
  const { documents } = useDocuments();
  const google = useGoogleConnect();
  const calendarConnected = google.connected.calendar;
  const driveConnected = google.connected.drive;

  const [nonce, setNonce] = useState(0);
  const [calendar, setCalendar] = useState<CalendarHealthInput>({ status: 'no-token', list: [], error: null });
  const [partnerRead, setPartnerRead] = useState<Record<string, ProbeState>>({});
  const [writeTest, setWriteTest] = useState<ProbeState>({ state: 'unknown' });
  const [writeTestRunning, setWriteTestRunning] = useState(false);
  const [drive, setDrive] = useState<DriveHealthInput>({ status: 'no-token', findings: [], checkedCount: 0, error: null });
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const partnerCalIds = useMemo(
    () => [partner?.primaryCalendarId, ...(partner?.extraCalendarIds ?? [])].filter((x): x is string => !!x),
    [partner?.primaryCalendarId, partner?.extraCalendarIds],
  );
  const partnerCalKey = partnerCalIds.join('|');

  // Calendar reads.
  useEffect(() => {
    if (!calendarConnected) { setCalendar({ status: 'no-token', list: [], error: null }); return; }
    let cancelled = false;
    setCalendar((c) => ({ ...c, status: 'loading' }));
    void (async () => {
      try {
        const list = await backend.calendar.listCalendars();
        if (cancelled) return;
        setCalendar({ status: 'ok', list, error: null });
        const now = new Date();
        const timeMin = now.toISOString();
        const timeMax = new Date(now.getTime() + 86_400_000).toISOString();
        const results: Record<string, ProbeState> = {};
        for (const id of partnerCalIds) {
          if (!list.some((c) => c.id === id)) continue;
          try {
            await backend.calendar.listEvents(id, (partnerRole ?? 'B') as Role, timeMin, timeMax);
            results[id] = { state: 'ok', at: new Date() };
          } catch (e) {
            googleSignals.report(e, 'calendar');
            results[id] = { state: 'failed', at: new Date(), message: userMessageFor(e) };
          }
        }
        if (cancelled) return;
        setPartnerRead(results);
        setLastCheckedAt(new Date());
      } catch (e) {
        if (cancelled) return;
        googleSignals.report(e, 'calendar');
        setCalendar({ status: 'error', list: [], error: userMessageFor(e) });
        setLastCheckedAt(new Date());
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- partnerCalKey stands for partnerCalIds
  }, [backend, calendarConnected, partnerCalKey, partnerRole, nonce]);

  // Drive permission reads.
  const myDriveFiles = useMemo(
    () => documents.filter((d) => d.driveOwner === myRole && d.driveFileId).map((d) => ({ id: d.driveFileId as string, label: `"${d.title}"` })),
    [documents, myRole],
  );
  const driveKey = `${me?.docsFolderId ?? ''}|${myDriveFiles.map((f) => f.id).join(',')}`;
  useEffect(() => {
    const folderId = me?.docsFolderId ?? null;
    if (!folderId && myDriveFiles.length === 0) { setDrive({ status: 'not-used', findings: [], checkedCount: 0, error: null }); return; }
    if (!driveConnected) { setDrive({ status: 'no-token', findings: [], checkedCount: 0, error: null }); return; }
    let cancelled = false;
    setDrive((d) => ({ ...d, status: 'loading' }));
    void (async () => {
      try {
        const targets: { id: string; label: string }[] = [];
        if (folderId) targets.push({ id: folderId, label: 'Your documents folder' });
        const idsId = folderId ? await idsFolderIdOf(backend.drive as DriveClient, folderId) : null;
        if (idsId && idsId !== folderId) targets.push({ id: idsId, label: 'Your IDs folder' });
        targets.push(...myDriveFiles);
        const findings: DriveFinding[] = [];
        let checked = 0;
        for (const t of targets) {
          try {
            const perms = await backend.drive.listPermissions(t.id);
            checked++;
            const problems = permissionProblems(perms, session?.email ?? me?.email ?? '', partner?.email ?? null);
            if (problems.length) findings.push({ fileId: t.id, label: t.label, problems });
          } catch (e) {
            if (googleSignals.report(e, 'drive')) throw e;
            // A file that has gone (deleted in Drive) is not a sharing problem; skip it.
          }
        }
        if (!cancelled) setDrive({ status: 'ok', findings, checkedCount: checked, error: null });
      } catch (e) {
        if (!cancelled) setDrive({ status: 'error', findings: [], checkedCount: 0, error: userMessageFor(e) });
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- driveKey stands for the file list
  }, [backend, driveConnected, driveKey, partner?.email, session?.email, nonce]);

  const runWriteTest = useCallback(async () => {
    const target = partner?.deadlinesCalendarId;
    if (!target) return;
    setWriteTestRunning(true);
    try {
      const zone = safeTimeZone(me?.timeZone);
      const { id } = await backend.calendar.insertEvent(target, writeTestBody(todayISO(zone), zone));
      await backend.calendar.deleteEvent(target, id);
      if (mounted.current) setWriteTest({ state: 'ok', at: new Date() });
    } catch (e) {
      googleSignals.report(e, 'calendar');
      if (mounted.current) setWriteTest({ state: 'failed', at: new Date(), message: userMessageFor(e) });
    } finally {
      if (mounted.current) setWriteTestRunning(false);
    }
  }, [backend, partner?.deadlinesCalendarId, me?.timeZone]);

  const rows = useMemo(() => {
    if (!myRole) return [];
    return buildHealthRows({
      myRole, me, partner, myName: nameOf(myRole), partnerName: nameOf(partnerRole ?? (myRole === 'A' ? 'B' : 'A')),
      household, now: new Date(), calendarConnected, grantedScopes: google.grantedScopes,
      calendar, partnerRead, writeTest, drive,
    });
  }, [myRole, partnerRole, me, partner, nameOf, household, calendarConnected, google.grantedScopes, calendar, partnerRead, writeTest, drive]);

  const redCount = countRed(rows);
  useEffect(() => { healthSignals.setRedCount(redCount); }, [redCount]);

  const recheck = useCallback(() => setNonce((n) => n + 1), []);

  return { rows, redCount, calendarList: calendar.list, calendarStatus: calendar.status, lastCheckedAt, recheck, runWriteTest, writeTestRunning };
}
