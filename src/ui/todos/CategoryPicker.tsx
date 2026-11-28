/**
 * Two-level category picker for the TaskEditor. OWNER: ui-todos-builder.
 * Shows the current choice as a breadcrumb; "Change" expands, inline (works inside a bottom
 * sheet): recently used first, then the tree (top-level → sub-categories), "Uncategorised",
 * an inline "New sub-category" under each top-level category and "New category" at the end.
 * A third level is never offered: sub-categories have no "New sub-category" action.
 */
import { Button, Collapse, Group, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconCheck, IconPlus } from '@tabler/icons-react';
import { useId, useMemo, useState, type ReactNode } from 'react';
import type { Category } from '../../domain/types';
import { canSetParent } from '../../domain/categories';
import { useCategories } from '../../state/useCategories';
import { useToast } from '../../state/useToast';
import { v } from '../theme';
import { readRecentCategories } from './prefs';

export interface CategoryPickerProps {
  value: string | null;
  onChange: (id: string | null) => void;
  /** Read-only (partner's list): shows the breadcrumb only. */
  disabled?: boolean;
  /** Tells the editor when the list is open (Escape then closes the list, not the sheet). */
  onOpenChange?: (open: boolean) => void;
}

function label(c: Pick<Category, 'name' | 'emoji'>): string {
  return c.emoji ? `${c.emoji} ${c.name}` : c.name;
}

function Option({ selected, onSelect, children, indent = 0, muted, radio = true }: { selected: boolean; onSelect: () => void; children: ReactNode; indent?: number; muted?: boolean; radio?: boolean }) {
  return (
    <UnstyledButton
      role={radio ? 'radio' : undefined}
      aria-checked={radio ? selected : undefined}
      onClick={onSelect}
      mih={44}
      pl={12 + indent}
      pr={12}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%', borderRadius: 8,
        background: selected ? v('surface-muted') : undefined,
        color: muted ? v('text-muted') : undefined,
        fontWeight: selected ? 600 : 400,
      }}
    >
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{children}</span>
      {selected ? <IconCheck size={16} aria-hidden="true" /> : null}
    </UnstyledButton>
  );
}

function InlineCreate({ placeholder, buttonLabel, onCreate, onCancel }: { placeholder: string; buttonLabel: string; onCreate: (name: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    void onCreate(n).finally(() => setBusy(false));
  };
  return (
    <Group gap="xs" wrap="nowrap" align="flex-end" px={12} py={4}>
      <TextInput
        aria-label={placeholder}
        placeholder={placeholder}
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          }
        }}
        maxLength={60}
        data-autofocus
        autoFocus
        style={{ flex: 1 }}
      />
      <Button onClick={submit} loading={busy} disabled={!name.trim()} mih={44}>{buttonLabel}</Button>
      <Button variant="subtle" color="gray" onClick={onCancel} mih={44}>Cancel</Button>
    </Group>
  );
}

export function CategoryPicker({ value, onChange, disabled, onOpenChange }: CategoryPickerProps) {
  const { tree, categories, byId, breadcrumbFor, partsFor, create } = useCategories();
  const toast = useToast();
  const [open, setOpenState] = useState(false);
  const setOpen = (next: boolean | ((o: boolean) => boolean)) => setOpenState((o) => {
    const n = typeof next === 'function' ? next(o) : next;
    if (n !== o) onOpenChange?.(n);
    return n;
  });
  /** Parent id for the inline "New sub-category" form, 'top' for "New category", null = closed. */
  const [creating, setCreating] = useState<string | 'top' | null>(null);
  const groupId = useId();

  const current = partsFor(value);
  const currentText = current.length === 0
    ? 'Uncategorised'
    : current.map((c, i) => (i === 0 ? label(c) : c.name)).join(' › ');

  const recents = useMemo(() => {
    if (!open) return [];
    return readRecentCategories()
      .map((id) => byId.get(id))
      .filter((c): c is Category => c != null && c.archivedAt == null);
  }, [open, byId]);

  const choose = (id: string | null) => {
    onChange(id);
    setOpen(false);
    setCreating(null);
  };

  const createUnder = async (parentId: string | null, name: string) => {
    const check = canSetParent(categories, null, parentId);
    if (!check.ok) {
      toast.error(check.reason, "Couldn't add the category");
      return;
    }
    try {
      const id = await create({ name, emoji: null, parentId });
      choose(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Please try again.', "Couldn't add the category");
    }
  };

  if (disabled) {
    return (
      <Stack gap={2}>
        <Text size="sm" fw={500}>Category</Text>
        <Text size="sm">{currentText}</Text>
      </Stack>
    );
  }

  return (
    <Stack
      gap={4}
      // Escape anywhere in the picker (list or the Done button) closes the list only, never the editor.
      onKeyDown={(e) => { if (open && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); } }}
    >
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Stack gap={0} style={{ minWidth: 0 }}>
          <Text size="sm" fw={500} id={`${groupId}-label`}>Category</Text>
          <Text size="sm" style={{ overflowWrap: 'anywhere' }}>{currentText}</Text>
        </Stack>
        <Button variant="default" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={`${groupId}-panel`} mih={44}>
          {open ? 'Done' : 'Change'}
        </Button>
      </Group>
      <Collapse expanded={open} id={`${groupId}-panel`}>
        <Stack
          gap={0}
          role="radiogroup"
          aria-labelledby={`${groupId}-label`}
          p={4}
          style={{ border: `1px solid ${v('border')}`, borderRadius: 8, maxHeight: 360, overflowY: 'auto' }}
        >
          {recents.length > 0 ? (
            <>
              <Text size="xs" c="dimmed" fw={600} px={12} pt={6} pb={2} tt="uppercase">Recent</Text>
              {recents.map((c) => (
                <Option key={`recent-${c.id}`} radio={false} selected={false} onSelect={() => choose(c.id)}>{breadcrumbFor(c.id)}</Option>
              ))}
              <Text size="xs" c="dimmed" fw={600} px={12} pt={10} pb={2} tt="uppercase">All categories</Text>
            </>
          ) : null}
          <Option selected={value == null} onSelect={() => choose(null)} muted>Uncategorised</Option>
          {tree.map(({ category, children }) => (
            <div key={category.id}>
              <Option selected={value === category.id} onSelect={() => choose(category.id)}>{label(category)}</Option>
              {children.map((c) => (
                <Option key={c.id} selected={value === c.id} onSelect={() => choose(c.id)} indent={20}>{label(c)}</Option>
              ))}
              {creating === category.id ? (
                <div style={{ paddingLeft: 20 }}>
                  <InlineCreate
                    placeholder={`New sub-category in ${category.name}`}
                    buttonLabel="Add"
                    onCreate={(name) => createUnder(category.id, name)}
                    onCancel={() => setCreating(null)}
                  />
                </div>
              ) : (
                <UnstyledButton
                  onClick={() => setCreating(category.id)}
                  mih={44}
                  pl={32}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, color: v('text-muted'), fontSize: 13, width: '100%' }}
                  aria-label={`New sub-category in ${category.name}`}
                >
                  <IconPlus size={14} aria-hidden="true" />
                  New sub-category
                </UnstyledButton>
              )}
            </div>
          ))}
          {creating === 'top' ? (
            <InlineCreate placeholder="New category name" buttonLabel="Add" onCreate={(name) => createUnder(null, name)} onCancel={() => setCreating(null)} />
          ) : (
            <UnstyledButton
              onClick={() => setCreating('top')}
              mih={44}
              px={12}
              style={{ display: 'flex', alignItems: 'center', gap: 6, color: v('accent'), fontWeight: 500, width: '100%' }}
            >
              <IconPlus size={16} aria-hidden="true" />
              New category
            </UnstyledButton>
          )}
        </Stack>
      </Collapse>
    </Stack>
  );
}
