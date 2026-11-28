/**
 * Delete a document (creator only): "Remove from dashboard" vs "Delete file too".
 * The Drive file can only be deleted by its owner, and only when the Drive client supports it;
 * otherwise the sheet explains why. OWNER: ui-docs-setup-builder.
 */
import { Radio, Stack, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import type { DocumentRecord } from '../../domain/types';
import { useBackend } from '../../state/useBackend';
import { useDocuments } from '../../state/useDocuments';
import { useGoogleConnect } from '../../state/useGoogleConnect';
import { useProfiles } from '../../state/useProfiles';
import { useToast } from '../../state/useToast';
import { googleSignals } from '../../state/signals';
import { userMessageFor } from '../../services/google/errors';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { canDeleteDriveFiles, deleteDriveFile } from './driveFolders';

export interface DeleteDocumentSheetProps {
  opened: boolean;
  onClose: () => void;
  doc: DocumentRecord | null;
}

/** Why "Delete file too" is not available, or null when it is. */
export function deleteFileBlocker(doc: DocumentRecord, me: string, partnerName: string, supported: boolean): string | null {
  if (!doc.driveFileId) return doc.link ? 'The dashboard only has a link to this file, so it stays wherever it is.' : null;
  if (doc.driveOwner !== me) return `The file is in ${partnerName}'s Drive, so only ${partnerName} can delete it.`;
  if (!supported) return "This version of the dashboard can't delete Drive files. Open the file in Drive and delete it there.";
  return null;
}

export function DeleteDocumentSheet({ opened, onClose, doc }: DeleteDocumentSheetProps) {
  const backend = useBackend();
  const { remove } = useDocuments();
  const { connect } = useGoogleConnect();
  const { myRole, partnerRole, nameOf } = useProfiles();
  const toast = useToast();
  const [choice, setChoice] = useState<'remove' | 'deleteFile'>('remove');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (opened) { setChoice('remove'); setBusy(false); } }, [opened, doc?.id]);

  if (!doc) return null;
  const current = doc;
  const partnerName = nameOf(partnerRole ?? (myRole === 'A' ? 'B' : 'A'));
  const blocker = deleteFileBlocker(current, myRole ?? '', partnerName, canDeleteDriveFiles(backend.drive));
  const hasFile = current.driveFileId != null;

  function onConfirm() {
    if (choice === 'deleteFile' && !blocker && current.driveFileId) {
      const fileId = current.driveFileId;
      // Drive token request first, inside the tap.
      const grant = backend.tokens.hasToken('drive') ? null : connect('drive');
      setBusy(true);
      void (async () => {
        try {
          if (grant) {
            const r = await grant;
            if (!r.ok) { toast.error(r.error.message, "Couldn't connect Google Drive"); return; }
          }
          await deleteDriveFile(backend.drive, fileId, { permanent: current.isIdentity });
          await remove(current);
          toast.show({ message: current.isIdentity ? 'Deleted from Drive for good.' : 'Deleted. The file is in your Drive bin for 30 days.', tone: 'success' });
          onClose();
        } catch (e) {
          googleSignals.report(e, 'drive');
          toast.error(userMessageFor(e), "Couldn't delete the file");
        } finally {
          setBusy(false);
        }
      })();
      return;
    }
    setBusy(true);
    void remove(current)
      .then(() => { toast.show({ message: hasFile ? 'Removed from the dashboard. The file is still in Drive.' : 'Removed from the dashboard.', tone: 'success' }); onClose(); })
      .catch((e: unknown) => toast.error(`Couldn't remove it: ${e instanceof Error ? e.message : ''}`))
      .finally(() => setBusy(false));
  }

  return (
    <ConfirmSheet
      opened={opened}
      onClose={onClose}
      title={`Delete ${current.title}?`}
      message="Its renewal to-do is removed too."
      confirmLabel={choice === 'deleteFile' ? 'Delete file and remove' : 'Remove from dashboard'}
      tone="danger"
      onConfirm={onConfirm}
      loading={busy}
    >
      {hasFile ? (
        <Radio.Group value={choice} onChange={(val) => setChoice(val as 'remove' | 'deleteFile')} label="What should happen to the file?">
          <Stack gap="xs" mt="xs">
            <Radio value="remove" label="Remove from dashboard" description="The file stays in Google Drive." />
            <Radio value="deleteFile" label="Delete file too" description={blocker ?? (current.isIdentity ? 'Deletes the scan from Google Drive for good (not to the bin, where it would stay shared).' : 'Moves it to your Drive bin, where it stays for 30 days.')} disabled={blocker != null} />
          </Stack>
        </Radio.Group>
      ) : blocker ? <Text size="sm" c="dimmed">{blocker}</Text> : null}
    </ConfirmSheet>
  );
}
