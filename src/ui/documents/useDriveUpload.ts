/**
 * Drive upload flow for the document sheets. OWNER: ui-docs-setup-builder.
 * begin() MUST be called synchronously inside the tap: it requests the Drive token first (GIS
 * popup) when there is none, then ensures my folder(s) and returns a context for upload().
 * upload() reports progress, can be aborted, and maps failures to the sheet's states
 * (interrupted / signed out mid-upload / storage full / cancelled).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DriveFileInfo } from '../../services/backend';
import { useBackend } from '../../state/useBackend';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useProfiles } from '../../state/useProfiles';
import { googleSignals } from '../../state/signals';
import { userMessageFor } from '../../services/google/errors';
import { ensureMyFolders, partnerEmailFor, type FolderResult } from './driveFolders';
import { uploadIssueFor, type UploadIssue } from './documentUi';

export type UploadPhase = 'idle' | 'connecting' | 'preparing' | 'uploading' | 'saving' | 'done' | 'error';

export interface UploadState {
  phase: UploadPhase;
  progress: number;
  issue: UploadIssue | null;
  fileName: string | null;
}

const IDLE: UploadState = { phase: 'idle', progress: 0, issue: null, fileName: null };

export interface UseDriveUpload {
  state: UploadState;
  /** Call synchronously in the tap. Resolves with my folders, or null (state shows why). */
  /** alsoCalendar: when Drive needs a popup, ask for the calendar scopes in it too (renewal alert). */
  begin: (opts: { identity: boolean; alsoCalendar?: boolean }) => Promise<FolderResult | null>;
  upload: (file: File, opts: { folderId: string; name: string; appProperties: Record<string, string> }) => Promise<DriveFileInfo | null>;
  setPhase: (phase: UploadPhase, issue?: UploadIssue) => void;
  abort: () => void;
  reset: () => void;
  busy: boolean;
}

export function useDriveUpload(): UseDriveUpload {
  const backend = useBackend();
  const { connect } = useGoogleConnect();
  const { me, partner, partnerRole, myRole, nameOf, updateMine } = useProfiles();
  const [state, setState] = useState<UploadState>(IDLE);
  const controller = useRef<AbortController | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; controller.current?.abort(); }, []);
  const set = useCallback((s: Partial<UploadState>) => { if (alive.current) setState((cur) => ({ ...cur, ...s })); }, []);

  const begin = useCallback((opts: { identity: boolean; alsoCalendar?: boolean }): Promise<FolderResult | null> => {
    // First statement: the token request must stay inside the user's tap.
    const grant = backend.tokens.hasToken('drive') ? null : connect('drive', opts.alsoCalendar ? { alsoFor: ['calendar'] } : undefined);
    set({ phase: grant ? 'connecting' : 'preparing', issue: null, progress: 0 });
    return (async () => {
      if (grant) {
        const r = await grant;
        if (!r.ok) {
          set({ phase: 'error', issue: { kind: 'failed', title: "Couldn't connect Google Drive", message: r.error.message } });
          return null;
        }
      }
      if (!me || !myRole) {
        set({ phase: 'error', issue: { kind: 'failed', title: 'Your profile is still loading', message: 'Wait a moment and try again.' } });
        return null;
      }
      set({ phase: 'preparing' });
      try {
        return await ensureMyFolders({
          drive: backend.drive, me, myName: nameOf(myRole), partnerEmail: partnerEmailFor(partnerRole, partner), identity: opts.identity,
          saveFolderId: (id) => updateMine({ docsFolderId: id }),
        });
      } catch (e) {
        googleSignals.report(e, 'drive');
        const issue = uploadIssueFor(e);
        set({ phase: 'error', issue: issue.kind === 'failed' ? { ...issue, title: "Couldn't prepare your Drive folder", message: userMessageFor(e) } : issue });
        return null;
      }
    })();
  }, [backend, connect, me, myRole, partner, partnerRole, nameOf, updateMine, set]);

  const upload = useCallback(async (file: File, opts: { folderId: string; name: string; appProperties: Record<string, string> }) => {
    const ac = new AbortController();
    controller.current = ac;
    set({ phase: 'uploading', progress: 0, issue: null, fileName: file.name });
    try {
      const info = await backend.drive.upload(file, { ...opts, signal: ac.signal, onProgress: (f) => set({ progress: Math.max(0, Math.min(1, f)) }) });
      set({ progress: 1 });
      return info;
    } catch (e) {
      googleSignals.report(e, 'drive');
      set({ phase: 'error', issue: uploadIssueFor(e) });
      return null;
    } finally {
      if (controller.current === ac) controller.current = null;
    }
  }, [backend, set]);

  const abort = useCallback(() => { controller.current?.abort(); }, []);
  const reset = useCallback(() => { controller.current?.abort(); set(IDLE); }, [set]);
  const setPhase = useCallback((phase: UploadPhase, issue?: UploadIssue) => set(issue ? { phase, issue } : { phase }), [set]);
  const busy = state.phase === 'connecting' || state.phase === 'preparing' || state.phase === 'uploading' || state.phase === 'saving';

  return { state, begin, upload, setPhase, abort, reset, busy };
}
