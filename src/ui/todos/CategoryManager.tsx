/**
 * Category manager sheet. OWNER: ui-todos-builder. Opened from the To-dos page.
 * Create (top level, or a sub-category under a top-level one — never a third level), rename,
 * emoji, reorder with up/down buttons (no drag-and-drop), archive/unarchive (with Undo), and
 * delete with a prompt: "where should the to-dos go" + what happens to sub-categories.
 * Deletes are soft (the store sets deletedAt).
 */
import {
  ActionIcon, Badge, Button, Group, Menu, Radio, Select, Stack, Text, TextInput,
} from '@mantine/core';
import {
  IconArchive, IconArchiveOff, IconArrowDown, IconArrowUp, IconDots, IconPencil, IconPlus, IconTrash,
} from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import type { Category } from '../../domain/types';
import { buildTree, canSetParent, planDelete } from '../../domain/categories';
import { useCategories } from '../../state/useCategories';
import { useTasks } from '../../state/useTasks';
import { useToast } from '../../state/useToast';
import { ResponsiveSheet } from '../components/ResponsiveSheet';
import { EmptyState } from '../components/EmptyState';
import { v } from '../theme';
import { parseEmoji, reorderPlan } from './todoModel';

export interface CategoryManagerProps {
  opened: boolean;
  onClose: () => void;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Please try again.');
const label = (c: Pick<Category, 'name' | 'emoji'>) => (c.emoji ? `${c.emoji} ${c.name}` : c.name);

function CategoryForm({ initial, submitLabel, onSubmit, onCancel, nameLabel }: {
  initial?: { name: string; emoji: string | null };
  submitLabel: string;
  nameLabel: string;
  onSubmit: (v: { name: string; emoji: string | null }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [emoji, setEmoji] = useState(initial?.emoji ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = () => {
    const n = name.trim().replace(/\s+/g, ' ');
    if (!n) {
      setError('Give it a name.');
      return;
    }
    const e = parseEmoji(emoji);
    if (!e.ok) {
      setError(e.reason);
      return;
    }
    setBusy(true);
    void onSubmit({ name: n, emoji: e.value }).finally(() => setBusy(false));
  };
  return (
    <Stack gap="xs" p="xs" style={{ border: `1px solid ${v('border')}`, borderRadius: 8 }}>
      <Group gap="xs" align="flex-start" wrap="nowrap">
        <TextInput
          label="Emoji"
          aria-label="Emoji (optional)"
          placeholder="🙂"
          value={emoji}
          onChange={(ev) => { setEmoji(ev.currentTarget.value); setError(null); }}
          w={72}
          maxLength={16}
        />
        <TextInput
          label={nameLabel}
          value={name}
          onChange={(ev) => { setName(ev.currentTarget.value); setError(null); }}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
          }}
          maxLength={60}
          autoFocus
          style={{ flex: 1 }}
        />
      </Group>
      {error ? <Text size="sm" c={v('danger')} role="alert">{error}</Text> : null}
      <Group gap="xs" justify="flex-end">
        <Button variant="default" onClick={onCancel} mih={44}>Cancel</Button>
        <Button onClick={submit} loading={busy} mih={44}>{submitLabel}</Button>
      </Group>
    </Stack>
  );
}

function CategoryRow({ category, isChild, index, count, onUp, onDown, onEdit, onAddChild, onArchiveToggle, onDelete }: {
  category: Category;
  isChild: boolean;
  index: number;
  count: number;
  onUp: () => void;
  onDown: () => void;
  onEdit: () => void;
  onAddChild: (() => void) | null;
  onArchiveToggle: () => void;
  onDelete: () => void;
}) {
  const archived = category.archivedAt != null;
  return (
    <Group gap={4} wrap="nowrap" pl={isChild ? 24 : 0} mih={44}>
      <Text style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }} fw={isChild ? 400 : 500} c={archived ? 'dimmed' : undefined}>
        {label(category)}
        {archived ? <Badge component="span" ml={8} size="sm" variant="light" color="gray">Archived</Badge> : null}
      </Text>
      {/* Moving lives in the ⋯ menu: one control per row keeps the list calm. */}
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <ActionIcon variant="subtle" color="gray" size={44} aria-label={`More actions for ${category.name}`}>
            <IconDots size={18} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<IconPencil size={16} />} onClick={onEdit} mih={44}>Rename or change emoji</Menu.Item>
          {index > 0 ? <Menu.Item leftSection={<IconArrowUp size={16} />} onClick={onUp} mih={44}>Move up</Menu.Item> : null}
          {index < count - 1 ? <Menu.Item leftSection={<IconArrowDown size={16} />} onClick={onDown} mih={44}>Move down</Menu.Item> : null}
          {onAddChild ? <Menu.Item leftSection={<IconPlus size={16} />} onClick={onAddChild}>Add a sub-category</Menu.Item> : null}
          <Menu.Item leftSection={archived ? <IconArchiveOff size={16} /> : <IconArchive size={16} />} onClick={onArchiveToggle}>
            {archived ? 'Unarchive' : 'Archive'}
          </Menu.Item>
          <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={onDelete}>Delete…</Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </Group>
  );
}

function DeletePrompt({ category, onDone }: { category: Category; onDone: () => void }) {
  const { categories, remove, breadcrumbFor } = useCategories();
  const { tasks } = useTasks();
  const toast = useToast();
  const [promote, setPromote] = useState(true);
  const plan = useMemo(() => planDelete(categories, tasks, category.id, { promoteChildren: promote }), [categories, tasks, category.id, promote]);
  const [dest, setDest] = useState<string>(plan.moveTasksTo ?? '');
  const [busy, setBusy] = useState(false);

  const excluded = new Set<string>([category.id, ...(promote ? [] : plan.children)]);
  const options = [
    { value: '', label: 'Uncategorised' },
    ...buildTree(categories).flatMap(({ category: top, children }) => [top, ...children])
      .filter((c) => !excluded.has(c.id))
      .map((c) => ({ value: c.id, label: breadcrumbFor(c.id) })),
  ];
  const destValue = options.some((o) => o.value === dest) ? dest : '';
  const ownCount = tasks.filter((t) => t.categoryId === category.id).length;
  const moveCount = plan.taskMoves.length;
  const childCount = plan.children.length;

  const confirm = async () => {
    setBusy(true);
    try {
      await remove(category.id, { moveTasksTo: destValue || null, promoteChildren: promote });
      toast.show({ message: `Deleted “${category.name}”`, tone: 'success' });
      onDone();
    } catch (e) {
      toast.error(errMsg(e), "Couldn't delete the category");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md" role="group" aria-label={`Delete ${category.name}`}>
      <Text fw={600} fz={16}>Delete “{label(category)}”?</Text>
      {childCount > 0 ? (
        <Radio.Group
          label={childCount === 1 ? 'It has 1 sub-category' : `It has ${childCount} sub-categories`}
          value={promote ? 'promote' : 'delete'}
          onChange={(val) => setPromote(val === 'promote')}
        >
          <Stack gap="xs" mt="xs">
            <Radio value="promote" label="Move them to the top level (they keep their to-dos)" />
            <Radio value="delete" label="Delete them too (their to-dos move with the rest)" />
          </Stack>
        </Radio.Group>
      ) : null}
      {moveCount > 0 ? (
        <Select
          label={moveCount === 1 ? 'Where should its to-do go?' : `Where should its ${moveCount} to-dos go?`}
          description={ownCount !== moveCount ? `${ownCount} in this category, ${moveCount - ownCount} in its sub-categories` : undefined}
          data={options}
          value={destValue}
          onChange={(val) => setDest(val ?? '')}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
        />
      ) : (
        <Text size="sm" c="dimmed">No to-dos use it{childCount > 0 && !promote ? ' or its sub-categories' : ''}.</Text>
      )}
      <Group justify="flex-end" gap="sm">
        <Button variant="default" onClick={onDone} mih={44}>Cancel</Button>
        <Button color="red" onClick={() => void confirm()} loading={busy} mih={44}>Delete category</Button>
      </Group>
    </Stack>
  );
}

type Editing = { kind: 'new-top' } | { kind: 'new-child'; parentId: string } | { kind: 'rename'; id: string } | null;

export function CategoryManager({ opened, onClose }: CategoryManagerProps) {
  const { categories, loading, create, update } = useCategories();
  const toast = useToast();
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const tree = useMemo(() => buildTree(categories, { includeArchived: true }), [categories]);

  const close = () => {
    setEditing(null);
    setDeleting(null);
    onClose();
  };

  const move = async (siblings: Category[], index: number, dir: -1 | 1) => {
    const plan = reorderPlan(siblings, index, dir);
    try {
      await Promise.all(plan.map((p) => update(p.id, { sortOrder: p.sortOrder })));
    } catch (e) {
      toast.error(errMsg(e), "Couldn't reorder");
    }
  };

  const toggleArchive = async (c: Category) => {
    const archiving = c.archivedAt == null;
    try {
      await update(c.id, { archivedAt: archiving ? new Date().toISOString() : null });
      if (archiving) {
        toast.undo({
          message: c.parentId == null && c.childCount > 0
            ? `Archived “${c.name}” and hid its sub-categories`
            : `Archived “${c.name}”`,
          onUndo: () => update(c.id, { archivedAt: null }),
        });
      }
    } catch (e) {
      toast.error(errMsg(e), "Couldn't change the category");
    }
  };

  const submitNew = (parentId: string | null) => async (val: { name: string; emoji: string | null }) => {
    const check = canSetParent(categories, null, parentId);
    if (!check.ok) {
      toast.error(check.reason, "Couldn't add the category");
      return;
    }
    try {
      await create({ name: val.name, emoji: val.emoji, parentId });
      setEditing(null);
    } catch (e) {
      toast.error(errMsg(e), "Couldn't add the category");
    }
  };

  const submitRename = (id: string) => async (val: { name: string; emoji: string | null }) => {
    try {
      await update(id, { name: val.name, emoji: val.emoji });
      setEditing(null);
    } catch (e) {
      toast.error(errMsg(e), "Couldn't rename the category");
    }
  };

  const renderRow = (c: Category, siblings: Category[], index: number, isChild: boolean) => {
    if (editing?.kind === 'rename' && editing.id === c.id) {
      return (
        <div key={c.id} style={{ paddingLeft: isChild ? 24 : 0 }}>
          <CategoryForm
            initial={{ name: c.name, emoji: c.emoji }}
            nameLabel="Name"
            submitLabel="Save"
            onSubmit={submitRename(c.id)}
            onCancel={() => setEditing(null)}
          />
        </div>
      );
    }
    return (
      <CategoryRow
        key={c.id}
        category={c}
        isChild={isChild}
        index={index}
        count={siblings.length}
        onUp={() => void move(siblings, index, -1)}
        onDown={() => void move(siblings, index, 1)}
        onEdit={() => setEditing({ kind: 'rename', id: c.id })}
        onAddChild={!isChild && c.archivedAt == null ? () => setEditing({ kind: 'new-child', parentId: c.id }) : null}
        onArchiveToggle={() => void toggleArchive(c)}
        onDelete={() => setDeleting(c)}
      />
    );
  };

  const tops = tree.map((n) => n.category);

  return (
    <ResponsiveSheet opened={opened} onClose={close} title="Categories" size="lg">
      {deleting ? (
        <DeletePrompt category={deleting} onDone={() => setDeleting(null)} />
      ) : (
        <Stack gap="sm">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="sm" c="dimmed" style={{ flex: '1 1 220px' }}>Two levels: categories and their sub-categories. Archived ones stay on their to-dos but leave the pickers.</Text>
            {tree.length > 0 && editing?.kind !== 'new-top' ? (
              <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => setEditing({ kind: 'new-top' })} mih={44}>Add category</Button>
            ) : null}
          </Group>
          {editing?.kind === 'new-top' ? (
            <CategoryForm nameLabel="New category" submitLabel="Add category" onSubmit={submitNew(null)} onCancel={() => setEditing(null)} />
          ) : null}
          {!loading && tree.length === 0 && editing?.kind !== 'new-top' ? (
            <EmptyState title="No categories yet" description="Categories group your to-dos, like Home › Repairs." action={{ label: 'Add a category', onClick: () => setEditing({ kind: 'new-top' }) }} />
          ) : null}
          <Stack gap={2} component="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Categories">
            {tree.map((node, i) => (
              <li key={node.category.id} style={{ borderBottom: `1px solid ${v('border')}`, paddingBottom: 4 }}>
                {renderRow(node.category, tops, i, false)}
                {node.children.length > 0 ? (
                  <Stack gap={0} component="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label={`Sub-categories of ${node.category.name}`}>
                    {node.children.map((c, j) => <li key={c.id}>{renderRow(c, node.children, j, true)}</li>)}
                  </Stack>
                ) : null}
                {editing?.kind === 'new-child' && editing.parentId === node.category.id ? (
                  <div style={{ paddingLeft: 24, paddingTop: 4 }}>
                    <CategoryForm
                      nameLabel={`New sub-category in ${node.category.name}`}
                      submitLabel="Add sub-category"
                      onSubmit={submitNew(node.category.id)}
                      onCancel={() => setEditing(null)}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </Stack>
          <Group justify="flex-end">
            <Button variant="default" onClick={close} mih={44}>Done</Button>
          </Group>
        </Stack>
      )}
    </ResponsiveSheet>
  );
}
