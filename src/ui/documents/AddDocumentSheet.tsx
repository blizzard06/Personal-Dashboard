/**
 * Add (or edit) a document. OWNER: ui-docs-setup-builder.
 * Paths (addendum: IDs live in Drive, vault only when the household chose vault mode):
 *   - ID document: upload to my IDs folder
 *   - ID document: paper copy only, or already in Drive (add by link)
 *   - ID document: stored in my vault (vault mode only)
 *   - Other document: upload to Drive
 *   - Other document: add by link
 * Identity forms have NO number field and say "Never type the document number here".
 * Links are checked with validateVaultLink (public share links are rejected with the reason).
 * Upload: the Drive token is requested inside the Save tap; my folder is ensured and shared with
 * the partner as reader; the record is created first (so appProperties carry its id), then the
 * resumable upload runs with progress / cancel / retry; the expiry (and so the renewal to-do) is
 * applied once the file is in Drive. Giving up removes the half-made record.
 */
import { Alert, Button, FileInput, Group, SegmentedControl, Select, Stack, Text, TextInput, Textarea, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconCloudUpload, IconId, IconLink, IconLock, IconFileText } from '@tabler/icons-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DocType, DocumentRecord, ISODate, Role } from '../../domain/types';
import type { DriveFileInfo, NewDocumentInput } from '../../services/backend';
import { driveAppProperties, driveFileName, isIdentityType, leadDaysFor, renewalSync, validateVaultLink, type LinkCheck } from '../../domain/documents';
import { useBackend } from '../../state/useBackend';
import { useSession } from '../../state/useSession';
import { startCalendarGestureIfNeeded } from '../../state/googleGrant';
import { findDocumentsCategoryId } from '../../domain/categories';
import { isValidISODate } from '../../domain/time';
import { useDocuments } from '../../state/useDocuments';
import { useProfiles } from '../../state/useProfiles';
import { useHousehold } from '../../state/useHousehold';
import { useCategories } from '../../state/useCategories';
import { useToast } from '../../state/useToast';
import { ResponsiveSheet, SheetFooter } from '../components/ResponsiveSheet';
import { DateField } from '../components/DateField';
import { defaultTitle, docTypeOptions, looksLikeNumber } from './documentUi';
import { useDriveUpload } from './useDriveUpload';
import { UploadProgress } from './UploadProgress';
import { v } from '../theme';

export type AddPath = 'id-upload' | 'id-link' | 'id-vault' | 'upload' | 'link';

export interface AddDocumentSheetProps {
  opened: boolean;
  onClose: () => void;
  /** Edit an existing record instead of adding one. */
  editing?: DocumentRecord | null;
  /** Start on a path (skips the chooser). */
  initialPath?: AddPath | null;
}

const NUMBER_WARNING = 'Never type the document number here.';

function isDriveUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'drive.google.com' || h === 'docs.google.com';
  } catch {
    return false;
  }
}

function PathOption({ icon, title, description, onClick }: { icon: ReactNode; title: string; description: string; onClick: () => void }) {
  return (
    <UnstyledButton
      onClick={onClick}
      mih={56}
      p="sm"
      style={{ border: `1px solid ${v('border')}`, borderRadius: 8, display: 'flex', gap: 12, alignItems: 'flex-start' }}
    >
      <span aria-hidden="true" style={{ color: v('accent'), paddingTop: 2 }}>{icon}</span>
      <span>
        <Text fw={600} size="sm" component="span" display="block">{title}</Text>
        <Text size="sm" c="dimmed" component="span" display="block">{description}</Text>
      </span>
    </UnstyledButton>
  );
}

interface FormState {
  docType: DocType;
  holder: Role | 'both';
  title: string;
  titleTouched: boolean;
  expiryDate: string;
  note: string;
  link: string;
  file: File | null;
}

export function AddDocumentSheet({ opened, onClose, editing = null, initialPath = null }: AddDocumentSheetProps) {
  const docs = useDocuments();
  const docsRef = useRef(docs);
  docsRef.current = docs;
  const backend = useBackend();
  const { myRole, partnerRole, nameOf, byRole, me: myProfile } = useProfiles();
  const { session } = useSession();
  const { effective: household } = useHousehold();
  const { categories } = useCategories();
  const toast = useToast();
  const up = useDriveUpload();
  const vaultMode = household.idStorageMode === 'vault';

  const [path, setPath] = useState<AddPath | null>(initialPath);
  const [form, setForm] = useState<FormState | null>(null);
  const [errors, setErrors] = useState<Partial<Record<'title' | 'expiryDate' | 'link' | 'file', string>>>({});
  const [saving, setSaving] = useState(false);
  const [pendingDoc, setPendingDoc] = useState<DocumentRecord | null>(null);
  const [lastFolder, setLastFolder] = useState<{ targetId: string; ids: boolean } | null>(null);
  /** The file already in Drive for pendingDoc: Retry after a failed save must not upload it again. */
  const uploadedRef = useRef<{ docId: string; info: DriveFileInfo } | null>(null);

  const me: Role = myRole ?? 'A';
  const partner: Role = partnerRole ?? (me === 'A' ? 'B' : 'A');

  function choosePath(p: AddPath | null) {
    setPath(p);
    setErrors({});
    if (!p) { setForm(null); return; }
    const isId = p.startsWith('id-');
    const docType: DocType = isId ? 'passport' : 'insurance';
    const holder: Role | 'both' = isId ? me : 'both';
    setForm({ docType, holder, title: defaultTitle(docType, holder, nameOf), titleTouched: false, expiryDate: '', note: '', link: '', file: null });
  }

  // Reset whenever the sheet opens.
  useEffect(() => {
    if (!opened) return;
    up.reset();
    setSaving(false);
    setPendingDoc(null);
    setLastFolder(null);
    uploadedRef.current = null;
    if (editing) {
      setErrors({});
      setPath(editing.location === 'drive' && editing.driveFileId ? (editing.isIdentity ? 'id-upload' : 'upload') : editing.isIdentity ? (editing.location === 'vault' ? 'id-vault' : 'id-link') : 'link');
      setForm({
        docType: editing.docType, holder: editing.holder, title: editing.title, titleTouched: true,
        expiryDate: editing.expiryDate ?? '', note: editing.lostOrStolenNote, link: editing.link ?? '', file: null,
      });
    } else {
      choosePath(initialPath);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open
  }, [opened, editing?.id]);

  const identity = path ? path.startsWith('id-') : false;
  const isUpload = path === 'id-upload' || path === 'upload';
  const isEdit = editing != null;
  const fileAlreadyInDrive = isEdit && !!editing?.driveFileId;

  const patchForm = (p: Partial<FormState>) => setForm((f) => {
    if (!f) return f;
    const next = { ...f, ...p };
    if (!next.titleTouched && (p.docType || p.holder)) next.title = defaultTitle(next.docType, next.holder, nameOf);
    return next;
  });

  const linkCheck: LinkCheck | null = useMemo(() => {
    if (!form || isUpload || !form.link.trim()) return null;
    return validateVaultLink(form.link, { isIdentity: identity });
  }, [form, isUpload, identity]);

  const lead = form ? leadDaysFor({ docType: form.docType, renewalLeadDays: editing?.renewalLeadDays ?? null }, household) : 0;

  function validate(f: FormState): boolean {
    const e: typeof errors = {};
    if (!f.title.trim()) e.title = 'Give it a name, for example "Asha\'s passport".';
    else if (looksLikeNumber(f.title)) e.title = `This looks like it contains a number. ${NUMBER_WARNING}`;
    if (f.expiryDate && !isValidISODate(f.expiryDate)) e.expiryDate = 'Pick a valid date.';
    if (isUpload && !fileAlreadyInDrive && !f.file) e.file = 'Choose the file to upload.';
    if (!isUpload) {
      const needLink = path === 'id-vault' || path === 'link';
      if (!f.link.trim() && needLink) e.link = path === 'id-vault' ? 'Paste the link to the item in your vault.' : 'Paste the link to the document.';
      else if (f.link.trim()) {
        const c = validateVaultLink(f.link, { isIdentity: identity });
        if (!c.ok) e.link = c.reason ?? "This link can't be saved.";
      }
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function baseInput(f: FormState): NewDocumentInput {
    const link = f.link.trim() || null;
    // 'vault' only for the explicit vault path; any other non-Drive link is 'offline' + link
    // (the card then says "Open link", not "Open in vault").
    const location: DocumentRecord['location'] = isUpload ? 'drive' : path === 'id-vault' ? 'vault' : link && isDriveUrl(link) ? 'drive' : 'offline';
    return {
      title: f.title.trim(), docType: f.docType, isIdentity: isIdentityType(f.docType), holder: f.holder,
      categoryId: findDocumentsCategoryId(categories), location, link: isUpload ? null : link,
      driveFileId: null, driveOwner: isUpload ? me : null,
      expiryDate: f.expiryDate ? (f.expiryDate as ISODate) : null, renewalLeadDays: null, renewalTaskId: null,
      lostOrStolenNote: f.note.trim(),
    };
  }

  async function finishUpload(doc: DocumentRecord, file: File, folder: { targetId: string; ids: boolean }, expiry: ISODate | null) {
    const holderName = doc.holder === 'both' ? 'Shared' : nameOf(doc.holder);
    const already = uploadedRef.current?.docId === doc.id ? uploadedRef.current.info : null;
    const info = already ?? await up.upload(file, {
      folderId: folder.targetId,
      name: driveFileName(doc, holderName, new Date().getFullYear()),
      appProperties: driveAppProperties(doc),
    });
    if (!info) return false;
    uploadedRef.current = { docId: doc.id, info };
    up.setPhase('saving');
    try {
      // The record is brand new, so it has no renewal to-do yet: apply the file + expiry, then
      // create the one renewal to-do (domain renewalSync) without relying on a fresh snapshot.
      const patch: Partial<DocumentRecord> = { driveFileId: info.id, link: info.webViewLink, driveOwner: me, location: 'drive', expiryDate: expiry };
      await backend.store.updateDocument(doc.id, patch);
      const plan = renewalSync({ ...doc, ...patch }, null, household, byRole, categories);
      if (plan.kind === 'create') {
        const task = await backend.store.createTask(plan.input);
        await backend.store.updateDocument(doc.id, { renewalTaskId: task.id });
      }
    } catch (e) {
      up.setPhase('error', {
        kind: 'failed',
        title: "The file is in Drive, but the dashboard couldn't save it",
        message: `${e instanceof Error ? e.message : 'Something went wrong.'} Tap Try again; the file won't be uploaded twice.`,
      });
      return false;
    }
    uploadedRef.current = null;
    up.setPhase('done');
    toast.show({ message: `Uploaded to your ${folder.ids ? 'IDs' : 'documents'} folder in Drive.`, tone: 'success' });
    setPendingDoc(null);
    onClose();
    return true;
  }

  /** Save is the token gesture for anything with a due date: a renewal to-do needs a calendar token for its alert. */
  function calendarGesture(expiry: string) {
    return expiry ? startCalendarGestureIfNeeded(backend, { sessionEmail: session?.email ?? null, myProfile }) : null;
  }

  // Save tap. The Drive / Calendar token requests happen synchronously inside this handler.
  function onSave() {
    if (!form || !path) return;
    if (!validate(form)) return;
    const f = form;

    if (isEdit && editing) {
      const patch: Partial<DocumentRecord> = {
        title: f.title.trim(), docType: f.docType, holder: f.holder, isIdentity: isIdentityType(f.docType),
        expiryDate: f.expiryDate ? f.expiryDate : null, lostOrStolenNote: f.note.trim(),
      };
      if (!fileAlreadyInDrive) {
        const b = baseInput(f);
        patch.link = b.link;
        patch.location = b.location;
      }
      if (f.expiryDate && f.expiryDate !== (editing.expiryDate ?? '')) void calendarGesture(f.expiryDate);
      setSaving(true);
      void docs.update(editing.id, patch)
        .then(() => { toast.show({ message: 'Saved.', tone: 'success' }); onClose(); })
        .catch((e: unknown) => toast.error(`Couldn't save: ${e instanceof Error ? e.message : ''}`))
        .finally(() => setSaving(false));
      return;
    }

    if (!isUpload) {
      void calendarGesture(f.expiryDate);
      setSaving(true);
      void docs.create(baseInput(f))
        .then(() => { toast.show({ message: 'Document added.', tone: 'success' }); onClose(); })
        .catch((e: unknown) => toast.error(`Couldn't add the document: ${e instanceof Error ? e.message : ''}`))
        .finally(() => setSaving(false));
      return;
    }

    const file = f.file;
    if (!file) return;
    // One popup per tap: with no Drive token, the Drive popup also asks for the calendar scopes;
    // with a Drive token, the calendar popup (if needed) is this tap's popup.
    const needCalendar = !!f.expiryDate && !backend.tokens.hasToken('calendar');
    if (needCalendar && backend.tokens.hasToken('drive')) void calendarGesture(f.expiryDate);
    const folderP = up.begin({ identity: isIdentityType(f.docType), alsoCalendar: needCalendar });
    void (async () => {
      const folder = await folderP;
      if (!folder) return;
      const target = { targetId: folder.targetId, ids: folder.usedIdsSubfolder };
      setLastFolder(target);
      const expiry = f.expiryDate ? (f.expiryDate as ISODate) : null;
      let doc = pendingDoc;
      if (!doc) {
        try {
          // Expiry is applied after the upload so no renewal to-do exists for a file that never arrived.
          doc = await docs.create({ ...baseInput(f), expiryDate: null });
          setPendingDoc(doc);
        } catch (e) {
          up.reset();
          toast.error(`Couldn't add the document: ${e instanceof Error ? e.message : ''}`);
          return;
        }
      }
      await finishUpload(doc, file, target, expiry);
    })();
  }

  // Retry tap after a failed upload (reconnects inside the tap when needed).
  function onRetry() {
    if (!form?.file || !pendingDoc) { onSave(); return; }
    const file = form.file;
    const doc = pendingDoc;
    const expiry = form.expiryDate ? (form.expiryDate as ISODate) : null;
    const alreadyUploaded = uploadedRef.current?.docId === doc.id;
    const needsBegin = !alreadyUploaded && (!lastFolder || !up.state.issue || up.state.issue.kind === 'signed-out');
    const folderP = needsBegin ? up.begin({ identity: doc.isIdentity }) : Promise.resolve(null);
    void (async () => {
      let target = lastFolder;
      if (needsBegin) {
        const folder = await folderP;
        if (!folder) return;
        target = { targetId: folder.targetId, ids: folder.usedIdsSubfolder };
        setLastFolder(target);
      }
      if (target) await finishUpload(doc, file, target, expiry);
      else if (alreadyUploaded) await finishUpload(doc, file, { targetId: '', ids: doc.isIdentity }, expiry);
    })();
  }

  async function giveUp() {
    up.reset();
    const doc = pendingDoc;
    setPendingDoc(null);
    if (doc && uploadedRef.current?.docId === doc.id) {
      // The file made it to Drive; keep the record pointing at it rather than orphaning the file.
      const info = uploadedRef.current.info;
      uploadedRef.current = null;
      try { await backend.store.updateDocument(doc.id, { driveFileId: info.id, link: info.webViewLink, driveOwner: me, location: 'drive' }); } catch { /* card shows it */ }
      return;
    }
    if (doc) {
      try { await docsRef.current.remove(doc); } catch { /* the card shows "File not uploaded" with Remove */ }
    }
  }

  function handleClose() {
    if (up.state.phase === 'uploading') up.abort();
    if (pendingDoc) void giveUp();
    onClose();
  }

  const title = isEdit ? 'Edit document' : path ? 'Add document' : 'Add a document';
  // Anything typed or chosen beyond the defaults (an upload in progress is guarded too).
  const dirty = opened && form != null && !saving && (
    up.busy || (isEdit && editing
      ? form.title !== editing.title || form.expiryDate !== (editing.expiryDate ?? '') || form.note !== editing.lostOrStolenNote || form.link !== (editing.link ?? '') || form.file != null
      : form.titleTouched || form.expiryDate !== '' || form.note !== '' || form.link !== '' || form.file != null));
  const holderChoices = (() => {
    const base = [{ value: me, label: nameOf(me) }, { value: partner, label: nameOf(partner) }];
    if (path === 'id-upload' && !isEdit) return [{ value: me, label: nameOf(me) }];
    return identity ? base : [...base, { value: 'both', label: 'Ours' }];
  })();

  return (
    <ResponsiveSheet
      opened={opened}
      onClose={handleClose}
      title={title}
      dirty={dirty}
      discardTitle={isEdit ? 'Discard your changes to this document?' : 'Discard this document?'}
    >
      {!path ? (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">What are you adding?</Text>
          <PathOption icon={<IconId size={22} />} title="ID document: upload to my IDs folder" description={`Passport, national ID or driving licence. The scan goes into your own Drive folder, shared only with ${nameOf(partner)}.`} onClick={() => choosePath('id-upload')} />
          <PathOption icon={<IconFileText size={22} />} title="ID document: paper copy, or already in Drive" description="Add the details and expiry date, with a Drive link if there is one." onClick={() => choosePath('id-link')} />
          {vaultMode ? <PathOption icon={<IconLock size={22} />} title="ID document: stored in my vault" description="Keep the scan in your encrypted vault and save only a link to the item." onClick={() => choosePath('id-vault')} /> : null}
          <PathOption icon={<IconCloudUpload size={22} />} title="Other document: upload to Drive" description="Lease, insurance, warranty and so on. Goes into your own Drive folder." onClick={() => choosePath('upload')} />
          <PathOption icon={<IconLink size={22} />} title="Other document: add by link" description="For a file that's already in Drive or elsewhere." onClick={() => choosePath('link')} />
        </Stack>
      ) : form ? (
        <Stack gap="md">
          {identity ? (
            <Alert color="yellow" variant="light" icon={<IconAlertTriangle size={18} />} title={NUMBER_WARNING} styles={{ title: { color: v('text') } }}>
              The dashboard keeps only the type, whose it is, the expiry date and where it's kept. Reminders never include numbers.
            </Alert>
          ) : null}

          <Select
            label="Type"
            data={docTypeOptions(identity)}
            value={form.docType}
            onChange={(val) => { if (val) patchForm({ docType: val as DocType }); }}
            allowDeselect={false}
            comboboxProps={{ withinPortal: true }}
          />

          <div>
            <Text size="sm" fw={500} mb={4} id="doc-holder-label">Whose is it?</Text>
            {holderChoices.length > 1 ? (
              <SegmentedControl
                aria-labelledby="doc-holder-label"
                fullWidth
                data={holderChoices}
                value={form.holder}
                onChange={(val) => patchForm({ holder: val as Role | 'both' })}
              />
            ) : (
              <Text size="sm" aria-labelledby="doc-holder-label">{holderChoices[0]?.label}</Text>
            )}
            {path === 'id-upload' && !isEdit ? (
              <Text size="xs" c="dimmed" mt={4}>{`${nameOf(partner)} adds their own IDs from their phone, so each scan stays in its owner's Drive.`}</Text>
            ) : null}
          </div>

          <TextInput
            label="Name"
            value={form.title}
            onChange={(e) => patchForm({ title: e.currentTarget.value, titleTouched: true })}
            error={errors.title}
            description={identity ? 'For example "Asha\'s passport". No numbers.' : undefined}
            maxLength={120}
          />

          <DateField
            label="Expiry date (optional)"
            value={form.expiryDate}
            onChange={(d) => patchForm({ expiryDate: d })}
            clearable
            error={errors.expiryDate}
            description={form.expiryDate ? `A renewal to-do will be due ${lead} days before it expires.` : 'Add one to get a renewal to-do.'}
          />

          {isUpload && !fileAlreadyInDrive ? (
            <Stack gap={4}>
              <FileInput
                label="File"
                placeholder="Choose a PDF or photo"
                accept="application/pdf,image/*,.heic,.heif"
                value={form.file}
                onChange={(file) => { patchForm({ file }); setErrors((e) => ({ ...e, file: undefined })); }}
                error={errors.file}
                clearable
                disabled={up.busy || pendingDoc != null}
              />
              <Text size="xs" c="dimmed">Several pages? Combine them into one PDF with the Drive app's Scan button (+ → Scan), then upload that.</Text>
              <Text size="xs" c="dimmed">The dashboard never shows previews of your files.</Text>
            </Stack>
          ) : null}

          {!isUpload && !fileAlreadyInDrive ? (
            <TextInput
              label={path === 'id-vault' ? 'Link to the item in your vault' : path === 'id-link' ? 'Drive link (optional)' : 'Link'}
              placeholder="https://"
              value={form.link}
              onChange={(e) => patchForm({ link: e.currentTarget.value })}
              error={errors.link ?? (linkCheck && !linkCheck.ok ? linkCheck.reason : undefined)}
              description={path === 'id-link' ? 'Leave empty for a paper copy only.' : 'Never paste a public "share with anyone" link.'}
              inputMode="url"
              autoComplete="off"
            />
          ) : null}
          {linkCheck && linkCheck.ok && linkCheck.severity === 'warn' ? (
            <Alert color="yellow" variant="light" role="status">{linkCheck.reason}</Alert>
          ) : null}

          <Textarea
            label="If it's lost or stolen (optional)"
            placeholder="Who to call and what to do"
            value={form.note}
            // Warn, don't block: a helpline phone number is legitimate here, a document number isn't.
            description={identity && looksLikeNumber(form.note) ? `This looks like it contains a number. ${NUMBER_WARNING} A phone number to call is fine.` : undefined}
            styles={identity && looksLikeNumber(form.note) ? { description: { color: v('warning') } } : undefined}
            onChange={(e) => patchForm({ note: e.currentTarget.value })}
            autosize
            minRows={2}
            maxLength={1000}
          />

          <UploadProgress
            state={up.state}
            onAbort={up.abort}
            onRetry={pendingDoc || up.state.issue ? onRetry : undefined}
            onGiveUp={pendingDoc ? () => { void giveUp(); } : undefined}
          />

          {identity && isUpload ? (
            <Text size="xs" c="dimmed">{`Only you and ${nameOf(partner)} can open it. Never turn on "Make available offline" for ID files.`}</Text>
          ) : null}
          <SheetFooter>
            {!isEdit && !initialPath ? (
              <Button variant="subtle" color="gray" mih={44} mr="auto" onClick={() => choosePath(null)} disabled={up.busy || saving || pendingDoc != null}>Back</Button>
            ) : null}
            <Button variant="default" mih={44} onClick={handleClose}>Cancel</Button>
            <Button mih={44} onClick={onSave} loading={saving || up.busy} disabled={up.state.phase === 'error' && pendingDoc != null}>
              {isEdit ? 'Save changes' : isUpload ? 'Upload and save' : 'Save document'}
            </Button>
          </SheetFooter>
        </Stack>
      ) : null}
    </ResponsiveSheet>
  );
}

