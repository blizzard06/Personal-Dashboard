/**
 * "Mark renewed": new expiry date, optional replacement file, completes the current renewal
 * to-do and creates the next one (useDocuments().markRenewed). OWNER: ui-docs-setup-builder.
 * A replacement file goes into MY Drive folder (the Drive token is requested inside the tap).
 */
import { Button, Checkbox, FileInput, Group, Stack, Text, TextInput } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import type { DocumentRecord, ISODate } from '../../domain/types';
import { driveAppProperties, driveFileName } from '../../domain/documents';
import { isValidISODate } from '../../domain/time';
import { useDocuments } from '../../state/useDocuments';
import { useProfiles } from '../../state/useProfiles';
import { useBackend } from '../../state/useBackend';
import { useToast } from '../../state/useToast';
import { ResponsiveSheet } from '../components/ResponsiveSheet';
import { useDriveUpload } from './useDriveUpload';
import { UploadProgress } from './UploadProgress';

export interface MarkRenewedSheetProps {
  opened: boolean;
  onClose: () => void;
  doc: DocumentRecord | null;
}

export function MarkRenewedSheet({ opened, onClose, doc }: MarkRenewedSheetProps) {
  const docs = useDocuments();
  const docsRef = useRef(docs);
  docsRef.current = docs;
  const backend = useBackend();
  const { myRole, nameOf } = useProfiles();
  const toast = useToast();
  const up = useDriveUpload();
  const [expiry, setExpiry] = useState('');
  const [noExpiry, setNoExpiry] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setExpiry(''); setNoExpiry(false); setFile(null); setError(null); setSaving(false); up.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open
  }, [opened, doc?.id]);

  if (!doc) return <ResponsiveSheet opened={false} onClose={onClose} title="Mark renewed"><span /></ResponsiveSheet>;
  const current = doc;

  async function complete(next: DocumentRecord, newExpiry: ISODate | null) {
    try {
      await docsRef.current.markRenewed(next, newExpiry);
      toast.show({ message: newExpiry ? 'Marked renewed. The next renewal to-do is set.' : 'Marked renewed.', tone: 'success' });
      onClose();
    } catch (e) {
      toast.error(`Couldn't mark it renewed: ${e instanceof Error ? e.message : ''}`);
    } finally {
      setSaving(false);
    }
  }

  function onSave() {
    if (!noExpiry && !isValidISODate(expiry)) { setError('Pick the new expiry date, or tick "No expiry date".'); return; }
    if (!noExpiry && current.expiryDate && expiry <= current.expiryDate) { setError('The new expiry date should be after the old one.'); return; }
    setError(null);
    const newExpiry = noExpiry ? null : (expiry as ISODate);
    if (!file) { setSaving(true); void complete(current, newExpiry); return; }
    // Replacement file: token request first, inside the tap.
    const folderP = up.begin({ identity: current.isIdentity });
    setSaving(true);
    void (async () => {
      const folder = await folderP;
      if (!folder) { setSaving(false); return; }
      const holderName = current.holder === 'both' ? 'Shared' : nameOf(current.holder);
      const info = await up.upload(file, {
        folderId: folder.targetId,
        name: driveFileName(current, holderName, new Date().getFullYear()),
        appProperties: driveAppProperties(current),
      });
      if (!info) { setSaving(false); return; }
      up.setPhase('saving');
      const patch: Partial<DocumentRecord> = { driveFileId: info.id, link: info.webViewLink, driveOwner: myRole, location: 'drive' };
      try {
        await backend.store.updateDocument(current.id, patch);
      } catch (e) {
        setSaving(false);
        toast.error(`The new file is in Drive, but the dashboard couldn't save it: ${e instanceof Error ? e.message : ''}`);
        return;
      }
      up.setPhase('done');
      await complete({ ...current, ...patch }, newExpiry);
    })();
  }

  return (
    <ResponsiveSheet opened={opened} onClose={() => { up.abort(); onClose(); }} title={`Mark ${current.title} renewed`}>
      <Stack gap="md">
        <Text size="sm" c="dimmed">This ticks off the current renewal to-do and sets up the next one from the new expiry date.</Text>
        <TextInput
          label="New expiry date"
          type="date"
          value={expiry}
          onChange={(e) => setExpiry(e.currentTarget.value)}
          disabled={noExpiry}
          error={error}
        />
        <Checkbox label="No expiry date" checked={noExpiry} onChange={(e) => setNoExpiry(e.currentTarget.checked)} />
        <Stack gap={4}>
          <FileInput
            label="Replace the file (optional)"
            placeholder="Choose the new scan"
            accept="application/pdf,image/*,.heic,.heif"
            value={file}
            onChange={setFile}
            clearable
            disabled={up.busy}
          />
          <Text size="xs" c="dimmed">It goes into your own Drive folder. The old file stays in Drive until you delete it there.</Text>
        </Stack>
        <UploadProgress state={up.state} onAbort={up.abort} onRetry={up.state.phase === 'error' ? onSave : undefined} />
        <Group justify="flex-end" gap="sm">
          <Button variant="default" mih={44} onClick={() => { up.abort(); onClose(); }}>Cancel</Button>
          <Button mih={44} onClick={onSave} loading={saving || up.busy}>Mark renewed</Button>
        </Group>
      </Stack>
    </ResponsiveSheet>
  );
}
