/**
 * One document card: type icon, name, holder initials, expiry badge (green / amber inside the
 * lead time / red expired), Open in Drive / Open in vault, lost-or-stolen note, link to the renewal
 * to-do. Never a thumbnail or preview. OWNER: ui-docs-setup-builder.
 */
import { ActionIcon, Badge, Box, Button, Collapse, Group, Menu, Stack, Text, UnstyledButton } from '@mantine/core';
import {
  IconCar, IconChevronDown, IconChevronRight, IconDots, IconExternalLink, IconFileText, IconFirstAidKit, IconHome, IconId, IconLicense, IconReceipt, IconShieldCheck, IconTool,
  IconWorld,
} from '@tabler/icons-react';
import { useState, type ComponentType } from 'react';
import type { DocType, DocumentRecord, Household, ISODate, Role, Task } from '../../domain/types';
import { DOC_TYPE_LABELS, expiryBadge, type ExpiryBadgeState } from '../../domain/documents';
import { formatDueLabel } from '../../domain/time';
import { PersonBadge } from '../components/PersonBadge';
import { PlainText, safeHttpUrl } from '../components/PlainText';
import { v } from '../theme';

const TYPE_ICONS: Record<DocType, ComponentType<{ size?: number; stroke?: number }>> = {
  passport: IconWorld, nationalId: IconId, drivingLicence: IconLicense, insurance: IconShieldCheck, lease: IconHome,
  warranty: IconTool, medical: IconFirstAidKit, vehicle: IconCar, tax: IconReceipt, other: IconFileText,
};

const BADGE_COLOR: Record<ExpiryBadgeState, string> = { none: 'gray', ok: 'green', soon: 'yellow', expired: 'red' };

export interface DocumentCardProps {
  doc: DocumentRecord;
  me: Role;
  today: ISODate;
  household: Household;
  renewalTask: Task | null;
  holderName: string;
  onOpenTask: (taskId: string) => void;
  onMarkRenewed: (doc: DocumentRecord) => void;
  onEdit: (doc: DocumentRecord) => void;
  onDelete: (doc: DocumentRecord) => void;
}

function OpenAction({ doc }: { doc: DocumentRecord }) {
  const href = doc.link ? safeHttpUrl(doc.link) : null;
  if (doc.location === 'drive' && !doc.driveFileId && !href) {
    return <Text size="sm" c={v('warning')}>Not uploaded yet</Text>;
  }
  if (!href) {
    return <Text size="sm" c="dimmed">{doc.location === 'offline' ? 'Paper copy' : 'No link'}</Text>;
  }
  const label = doc.location === 'vault' ? 'Open in vault' : doc.location === 'drive' ? 'Open in Drive' : 'Open link';
  return (
    <Button
      component="a"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      variant="default"
      size="sm"
      mih={44}
      px="sm"
      rightSection={<IconExternalLink size={16} aria-hidden="true" />}
    >
      {label}
    </Button>
  );
}

export function DocumentCard({ doc, me, today, household, renewalTask, holderName, onOpenTask, onMarkRenewed, onEdit, onDelete }: DocumentCardProps) {
  const Icon = TYPE_ICONS[doc.docType] ?? IconFileText;
  const badge = expiryBadge(doc, today, household);
  const canDelete = doc.createdBy === me;
  const openTask = renewalTask && renewalTask.deletedAt == null ? renewalTask : null;
  const [noteOpen, setNoteOpen] = useState(false);
  const noteId = `lost-${doc.id}`;
  // Don't repeat what the name already says ("Asha – Passport" needs no "Passport · Asha").
  const inTitle = (part: string) => doc.title.toLowerCase().includes(part.toLowerCase());
  const meta = [DOC_TYPE_LABELS[doc.docType], holderName].filter((p) => p && !inTitle(p)).join(' · ');

  return (
    <Box
      component="article"
      aria-label={doc.title}
      p="sm"
      style={{ border: `1px solid ${v('border')}`, borderRadius: 8, background: v('surface') }}
    >
      <Stack gap={6}>
        {/* One title line: the name, then the open action and the menu on the right. */}
        <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
          <Group gap="sm" wrap="nowrap" align="center" style={{ minWidth: 0, flex: 1 }}>
            <Box aria-hidden="true" style={{ color: v('text-muted'), display: 'flex' }}><Icon size={20} stroke={1.6} /></Box>
            <Text fw={600} style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{doc.title}</Text>
          </Group>
          <Group gap={4} wrap="nowrap" style={{ flex: 'none' }}>
            <OpenAction doc={doc} />
            <Menu position="bottom-end" withinPortal>
              <Menu.Target>
                <ActionIcon variant="subtle" color="gray" size={44} aria-label={`More actions for ${doc.title}`}>
                  <IconDots size={20} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={() => onMarkRenewed(doc)} mih={44}>Mark renewed</Menu.Item>
                <Menu.Item onClick={() => onEdit(doc)} mih={44}>Edit details</Menu.Item>
                {canDelete ? <Menu.Item color="red" onClick={() => onDelete(doc)} mih={44}>Delete…</Menu.Item> : null}
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>

        {/* One meta line: whose / type, expiry, renewal to-do. */}
        <Group gap={6} wrap="wrap" align="center">
          <PersonBadge who={doc.holder === 'both' ? 'ours' : doc.holder} size="xs" />
          {meta ? <Text size="sm" c="dimmed">{meta}</Text> : null}
          <Badge
            color={BADGE_COLOR[badge.state]}
            variant="light"
            radius="sm"
            size="md"
            tt="none"
            fw={500}
            // Text in the body colour on the tinted background (≥4.5:1); the tint carries the state.
            styles={{ root: { color: v('text') } }}
          >
            {badge.label}
          </Badge>
          {openTask ? (
            <Button variant="subtle" size="compact-sm" mih={44} px={6} onClick={() => onOpenTask(openTask.id)}>
              {openTask.status === 'done'
                ? 'Renewal to-do done'
                : `Renewal to-do: ${openTask.dueDate ? formatDueLabel(openTask.dueDate, null, today) : 'no date'}`}
            </Button>
          ) : null}
          {badge.state === 'soon' || badge.state === 'expired' ? (
            <Button size="compact-sm" mih={44} px={6} variant="subtle" onClick={() => onMarkRenewed(doc)}>Mark renewed</Button>
          ) : null}
        </Group>

        {doc.lostOrStolenNote.trim() ? (
          <Box>
            <UnstyledButton
              onClick={() => setNoteOpen((o) => !o)}
              aria-expanded={noteOpen}
              aria-controls={noteId}
              mih={44}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: v('accent'), fontSize: 14 }}
            >
              {noteOpen ? <IconChevronDown size={16} aria-hidden="true" /> : <IconChevronRight size={16} aria-hidden="true" />}
              If it's lost or stolen
            </UnstyledButton>
            <Collapse expanded={noteOpen} id={noteId}>
              <Box p="sm" style={{ background: v('surface-muted'), borderRadius: 8 }}>
                <PlainText text={doc.lostOrStolenNote} linkify size="sm" />
              </Box>
            </Collapse>
          </Box>
        ) : null}
      </Stack>
    </Box>
  );
}
