/**
 * Drive sharing scan for the whole app (ADDENDUM 2: "checks permissions on the IDs folder and every
 * indexed ID file on each open"). Runs at app start, whenever a Drive token appears, and when my
 * Drive documents change — not only while Setup & Health is open — and feeds the health badge
 * (healthSignals.setDriveRed). Setup & Health reads the same result (useDriveHealth).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { scanDrivePermissions, type DriveHealthInput } from '../services/driveHealth';
import { userMessageFor } from '../services/google/errors';
import { BackendContext, DataContext, SessionContext } from './contexts';
import { googleSignals, healthSignals } from './signals';

export interface DriveHealthState {
  drive: DriveHealthInput;
  recheck: () => void;
}

const IDLE: DriveHealthInput = { status: 'no-token', findings: [], checkedCount: 0, error: null };
const DriveHealthContext = createContext<DriveHealthState>({ drive: IDLE, recheck: () => {} });

/** True when the scan result should turn the Drive health row red. */
export function driveIsRed(d: DriveHealthInput): boolean {
  return d.status === 'ok' && d.findings.length > 0;
}

export function DriveHealthProvider({ children }: { children: ReactNode }) {
  const backend = useContext(BackendContext);
  const { session } = useContext(SessionContext);
  const data = useContext(DataContext);
  const [drive, setDrive] = useState<DriveHealthInput>(IDLE);
  const [nonce, setNonce] = useState(0);
  const [hasDrive, setHasDrive] = useState(() => backend?.tokens.hasToken('drive') ?? false);

  useEffect(() => {
    if (!backend) return;
    setHasDrive(backend.tokens.hasToken('drive'));
    return backend.tokens.onChange(() => setHasDrive(backend.tokens.hasToken('drive')));
  }, [backend]);

  const myRole = session?.role ?? null;
  const profiles = data?.profiles.data ?? {};
  const me = myRole ? profiles[myRole] ?? null : null;
  const partner = myRole ? profiles[myRole === 'A' ? 'B' : 'A'] ?? null : null;
  const documents = data?.documents.data ?? [];
  const docsLoading = data?.documents.loading ?? true;

  const files = useMemo(
    () => documents.filter((d) => d.deletedAt == null && d.driveOwner === myRole && d.driveFileId).map((d) => ({ id: d.driveFileId as string, label: `"${d.title}"` })),
    [documents, myRole],
  );
  // Identity documents of mine added by link only (no app-created file to check).
  const linkOnly = useMemo(
    () => documents.filter((d) => d.deletedAt == null && d.isIdentity && !d.driveFileId && d.link && (d.holder === myRole || d.createdBy === myRole)).map((d) => `"${d.title}"`),
    [documents, myRole],
  );
  const folderId = me?.docsFolderId ?? null;
  const key = `${folderId ?? ''}|${files.map((f) => f.id).join(',')}|${linkOnly.join(',')}`;

  useEffect(() => {
    if (!backend || !myRole || docsLoading) return;
    if (!folderId && files.length === 0) {
      setDrive({ status: 'not-used', findings: [], checkedCount: 0, error: null, linkOnly });
      return;
    }
    if (!hasDrive) { setDrive({ ...IDLE, linkOnly }); return; }
    let cancelled = false;
    setDrive((d) => ({ ...d, status: 'loading' }));
    void scanDrivePermissions({
      drive: backend.drive, folderId, files, myEmail: session?.email ?? me?.email ?? '', partnerEmail: partner?.email ?? null, linkOnly, shareMissing: true,
    }).then(
      (r) => { if (!cancelled) setDrive(r); },
      (e: unknown) => {
        googleSignals.report(e, 'drive');
        if (!cancelled) setDrive({ status: 'error', findings: [], checkedCount: 0, error: userMessageFor(e), linkOnly });
      },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for folder + files + linkOnly
  }, [backend, myRole, docsLoading, hasDrive, key, partner?.email, session?.email, nonce]);

  const red = driveIsRed(drive);
  useEffect(() => { healthSignals.setDriveRed(red); }, [red]);

  const recheck = useCallback(() => setNonce((n) => n + 1), []);
  const value = useMemo(() => ({ drive, recheck }), [drive, recheck]);
  return <DriveHealthContext.Provider value={value}>{children}</DriveHealthContext.Provider>;
}

export function useDriveHealth(): DriveHealthState {
  return useContext(DriveHealthContext);
}
