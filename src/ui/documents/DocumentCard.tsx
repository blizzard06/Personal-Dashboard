/**
 * One document card: type icon, name, holder initials, expiry badge (green / amber inside the
 * lead time / red expired), Open in Drive / Open in vault, lost-or-stolen note, link to the renewal
 * to-do. Never a thumbnail or preview. OWNER: ui-docs-setup-builder.
 */
import { ActionIcon, Anchor, Badge, Box, Button, Group, Menu, Stack, Text } from '@mantine/core';
import {
  IconCar, IconDots, IconExternalLink, IconFileText, IconFirstAidKit, IconHome, IconId, IconLicense, IconReceipt, IconShieldCheck, IconTool,
  IconWorld,
} from '@tabler/icons-react';
import type { ComponentType } from 'react';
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
    return <Text size="sm" c={v('warning')}>File not uploaded yet</Text>;
  }
  if (!href) {
    return <Text size="sm" c="dimmed">{doc.location === 'offline' ? 'Paper copy only' : 'Link unavailable'}</Text>;
  }
  const label = doc.location === 'vault' ? 'Open in vault' : doc.location === 'drive' ? 'Open in Drive' : 'Open link';
  return (
    <Button
      component="a"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      variant="light"
      size="sm"
      mih={44}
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

  return (
    <Box
      component="article"
      aria-label={doc.title}
      p="md"
      style={{ border: `1px solid ${v('border')}`, borderRadius: 8, background: v('surface') }}
    >
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
          <Group gap="sm" wrap="nowrap" align="flex-start" style={{ minWidth: 0 }}>
            <Box aria-hidden="true" style={{ color: v('text-muted'), paddingTop: 2 }}><Icon size={22} stroke={1.6} /></Box>
            <Stack gap={2} style={{ minWidth: 0 }}>
              <Text fw={600} style={{ overflowWrap: 'anywhere' }}>{doc.title}</Text>
              <Group gap={6} wrap="wrap">
                <PersonBadge who={doc.holder === 'both' ? 'ours' : doc.holder} size="xs" />
                <Text size="sm" c="dimmed">{`${DOC_TYPE_LABELS[doc.docType]} · ${holderName}`}</Text>
              </Group>
            </Stack>
          </Group>
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon variant="subtle" color="gray" size={44} aria-label={`More actions for ${doc.title}`}>
                <IconDots size={20} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => onMarkRenewed(doc)}>Mark renewed</Menu.Item>
              <Menu.Item onClick={() => onEdit(doc)}>Edit details</Menu.Item>
              {canDelete ? <Menu.Item color="red" onClick={() => onDelete(doc)}>Delete…</Menu.Item> : null}
            </Menu.Dropdown>
          </Menu>
        </Group>

        <Group gap="xs" wrap="wrap">
          <Badge color={BADGE_COLOR[badge.state]} variant="light" radius="sm" size="lg" tt="none" fw={500}>{badge.label}</Badge>
          {badge.state === 'soon' || badge.state === 'expired' ? (
            <Button size="compact-sm" variant="subtle" onClick={() => onMarkRenewed(doc)}>Mark renewed</Button>
          ) : null}
        </Group>

        {openTask ? (
          <Anchor component="button" type="button" size="sm" onClick={() => onOpenTask(openTask.id)} ta="left">
            {openTask.status === 'done'
              ? `Renewal to-do done`
              : `Renewal to-do: ${openTask.dueDate ? formatDueLabel(openTask.dueDate, null, today) : 'no date'}`}
          </Anchor>
        ) : null}

        <OpenAction doc={doc} />

        {doc.lostOrStolenNote.trim() ? (
          <Box p="sm" style={{ background: v('surface-muted'), borderRadius: 8 }}>
            <Text size="xs" fw={600} c="dimmed" mb={2}>If it's lost or stolen</Text>
            <PlainText text={doc.lostOrStolenNote} linkify size="sm" />
          </Box>
        ) : null}
      </Stack>
    </Box>
  );
}
