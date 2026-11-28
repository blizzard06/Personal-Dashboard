/**
 * Permanent Health rows: green / amber / red (or "Not checked") with a text label as well as
 * colour, "How to fix" and an optional action. OWNER: ui-docs-setup-builder.
 */
import { Anchor, Box, Button, Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconChevronDown, IconChevronRight, IconCircleCheck, IconCircleDashed, IconCircleX } from '@tabler/icons-react';
import { useState, type ComponentType } from 'react';
import type { HealthRow, HealthState } from './healthChecks';
import { v } from '../theme';

const STATE_META: Record<HealthState, { label: string; color: string; Icon: ComponentType<{ size?: number; stroke?: number }> }> = {
  green: { label: 'OK', color: v('success'), Icon: IconCircleCheck },
  amber: { label: 'Due', color: v('warning'), Icon: IconAlertTriangle },
  red: { label: 'Needs fixing', color: v('danger'), Icon: IconCircleX },
  unknown: { label: 'Not checked', color: v('text-muted'), Icon: IconCircleDashed },
};

export const ACTION_LABELS: Record<NonNullable<HealthRow['action']>, string> = {
  'connect-calendar': 'Connect Google Calendar',
  'connect-drive': 'Check Drive sharing',
  'write-test': 'Run the write test',
  'test-popup': 'Send a test pop-up',
  export: 'Export a backup',
  recheck: 'Check again',
};

export interface HealthRowsProps {
  rows: HealthRow[];
  onAction: (row: HealthRow) => void;
  busyRowId?: string | null;
}

function Row({ row, onAction, busy }: { row: HealthRow; onAction: (row: HealthRow) => void; busy: boolean }) {
  // Red rows start expanded (also when a row turns red after a check), until the person toggles it.
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? row.state === 'red';
  const meta = STATE_META[row.state];
  const fixId = `fix-${row.id}`;
  return (
    <Box component="li" py="sm" style={{ borderBottom: `1px solid ${v('border')}`, listStyle: 'none' }} data-state={row.state}>
      <Group align="flex-start" gap="sm" wrap="nowrap">
        <Box aria-hidden="true" style={{ color: meta.color, paddingTop: 2, flex: 'none' }}><meta.Icon size={20} stroke={1.8} /></Box>
        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
          <Group gap={8} wrap="wrap">
            <Text fw={600} size="sm">{row.title}</Text>
            <Text size="xs" fw={600} c={meta.color}>{meta.label}</Text>
          </Group>
          <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{row.detail}</Text>
          {row.fix ? (
            <>
              <UnstyledButton
                onClick={() => setUserOpen(!open)}
                aria-expanded={open}
                aria-controls={fixId}
                mih={44}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: v('accent'), fontSize: 14 }}
              >
                {open ? <IconChevronDown size={16} aria-hidden="true" /> : <IconChevronRight size={16} aria-hidden="true" />}
                How to fix
              </UnstyledButton>
              <Collapse expanded={open} id={fixId}>
                <Stack gap={4} pb={4}>
                  <Text size="sm">{row.fix.text}</Text>
                  {row.fix.link ? (
                    <Anchor href={row.fix.link.href} target="_blank" rel="noopener noreferrer" size="sm" className="duo-tap-link">{row.fix.link.label}</Anchor>
                  ) : null}
                </Stack>
              </Collapse>
            </>
          ) : null}
          {row.action && row.state !== 'green' ? (
            <Group mt={4}>
              <Button size="sm" mih={44} variant="light" loading={busy} onClick={() => onAction(row)}>{ACTION_LABELS[row.action]}</Button>
            </Group>
          ) : row.action === 'write-test' ? (
            <Group mt={4}>
              <Button size="sm" mih={44} variant="subtle" loading={busy} onClick={() => onAction(row)}>Run again</Button>
            </Group>
          ) : null}
        </Stack>
      </Group>
    </Box>
  );
}

export function HealthRows({ rows, onAction, busyRowId }: HealthRowsProps) {
  const order: Record<HealthState, number> = { red: 0, amber: 1, unknown: 2, green: 3 };
  const sorted = [...rows].sort((a, b) => order[a.state] - order[b.state]);
  return (
    <Box component="ul" p={0} m={0} aria-label="Health checks">
      {sorted.map((r) => <Row key={r.id} row={r} onAction={onAction} busy={busyRowId === r.id} />)}
    </Box>
  );
}
