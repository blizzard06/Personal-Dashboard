/**
 * Docs — route /docs. OWNER: ui-docs-setup-builder.
 * Cards grouped by holder with an Identity section first; Add document (sheet with the paths);
 * Mark renewed; Edit; Delete (creator only). Loading skeleton, empty state, offline card, error.
 */
import { Button, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { IconFilePlus, IconFiles } from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import type { DocumentRecord } from '../../domain/types';
import { safeTimeZone, todayISO } from '../../domain/time';
import { useDocuments } from '../../state/useDocuments';
import { useProfiles } from '../../state/useProfiles';
import { useHousehold } from '../../state/useHousehold';
import { useTasks } from '../../state/useTasks';
import { useOnline } from '../../state/useOnline';
import { useEditors } from '../../state/editors';
import { EmptyState } from '../components/EmptyState';
import { ErrorCard } from '../components/ErrorCard';
import { ListSkeleton } from '../components/ListSkeleton';
import { OfflineCard } from '../components/OfflineCard';
import { DocumentCard } from '../documents/DocumentCard';
import { AddDocumentSheet } from '../documents/AddDocumentSheet';
import { MarkRenewedSheet } from '../documents/MarkRenewedSheet';
import { DeleteDocumentSheet } from '../documents/DeleteDocumentSheet';
import { groupDocuments } from '../documents/documentUi';

type SheetState =
  | { kind: 'none' }
  | { kind: 'add' }
  | { kind: 'edit'; doc: DocumentRecord }
  | { kind: 'renew'; doc: DocumentRecord }
  | { kind: 'delete'; doc: DocumentRecord };

export function DocumentsPage() {
  const { documents, loading, error } = useDocuments();
  const { me, myRole, nameOf } = useProfiles();
  const { effective: household } = useHousehold();
  const { byId } = useTasks();
  const online = useOnline();
  const { openTaskEditor } = useEditors();
  const [sheet, setSheet] = useState<SheetState>({ kind: 'none' });

  const role = myRole ?? 'A';
  const today = todayISO(safeTimeZone(me?.timeZone));
  const groups = useMemo(() => groupDocuments(documents, role, nameOf), [documents, role, nameOf]);
  const close = () => setSheet({ kind: 'none' });
  // Keep the latest record in open sheets (e.g. after an upload finishes).
  const live = (d: DocumentRecord) => documents.find((x) => x.id === d.id) ?? d;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="center" wrap="nowrap">
        <Title order={1}>Docs</Title>
        <Button leftSection={<IconFilePlus size={18} aria-hidden="true" />} mih={44} onClick={() => setSheet({ kind: 'add' })}>
          Add document
        </Button>
      </Group>

      {!online ? <OfflineCard detail="Showing what's saved on this device. Opening files and uploading need a connection." /> : null}

      {error ? (
        <ErrorCard
          title="Couldn't load your documents"
          message={`${error.message || 'Something went wrong.'} Check your connection, then try again.`}
          onRetry={() => window.location.reload()}
          retryLabel="Reload"
        />
      ) : loading ? (
        <ListSkeleton rows={3} label="Loading documents" />
      ) : documents.length === 0 ? (
        <EmptyState
          icon={<IconFiles size={32} />}
          title="No documents yet"
          description="Add passports, insurance, the lease… The dashboard reminds you before anything expires. It never shows previews of your files."
          action={{ label: 'Add a document', onClick: () => setSheet({ kind: 'add' }) }}
        />
      ) : (
        groups.map((g) => (
          <section key={g.key} aria-labelledby={`docs-${g.key}`}>
            <Title order={2} fz={16} mb="xs" id={`docs-${g.key}`}>
              {g.title}
              <Text span c="dimmed" fz={13} fw={400} ml={6}>{g.documents.length}</Text>
            </Title>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              {g.documents.map((d) => (
                <DocumentCard
                  key={d.id}
                  doc={d}
                  me={role}
                  today={today}
                  household={household}
                  renewalTask={d.renewalTaskId ? byId(d.renewalTaskId) ?? null : null}
                  holderName={d.holder === 'both' ? 'Both of us' : nameOf(d.holder)}
                  onOpenTask={(taskId) => openTaskEditor({ taskId })}
                  onMarkRenewed={(doc) => setSheet({ kind: 'renew', doc })}
                  onEdit={(doc) => setSheet({ kind: 'edit', doc })}
                  onDelete={(doc) => setSheet({ kind: 'delete', doc })}
                />
              ))}
            </SimpleGrid>
          </section>
        ))
      )}

      {household.idStorageMode === 'drive' && documents.length > 0 ? (
        <Text size="xs" c="dimmed">ID scans live in each person's own Drive folder, shared only with each other. Never turn on "Make available offline" for them.</Text>
      ) : null}

      <AddDocumentSheet opened={sheet.kind === 'add' || sheet.kind === 'edit'} onClose={close} editing={sheet.kind === 'edit' ? live(sheet.doc) : null} />
      <MarkRenewedSheet opened={sheet.kind === 'renew'} onClose={close} doc={sheet.kind === 'renew' ? live(sheet.doc) : null} />
      <DeleteDocumentSheet opened={sheet.kind === 'delete'} onClose={close} doc={sheet.kind === 'delete' ? live(sheet.doc) : null} />
    </Stack>
  );
}
