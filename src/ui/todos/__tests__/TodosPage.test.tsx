import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { notifications } from '@mantine/notifications';
import { renderWithProviders } from '../../../test/render';
import { createFakeBackend, fakeProfile, fakeTask } from '../../../test/fakeBackend';
import { starterCategorySeed } from '../../../domain/categories';
import { useEditors } from '../../../state/editors';
import { TodosPage } from '../../pages/TodosPage';
import { TaskEditor } from '../TaskEditor';

const cats = starterCategorySeed('2026-11-01T00:00:00Z', 'A');
const profiles = { A: fakeProfile('A', { deadlinesCalendarId: 'dl-a' }), B: fakeProfile('B', { deadlinesCalendarId: 'dl-b' }) };

/** Stand-in for layout/EditorHost so deep links can open the real editor. */
function Host() {
  const { taskEditor, closeTaskEditor, quickAdd } = useEditors();
  return (
    <>
      <button type="button" onClick={() => quickAdd('task')}>FAB to-do</button>
      <TaskEditor opened={taskEditor != null} request={taskEditor} onClose={closeTaskEditor} />
    </>
  );
}

function seed() {
  return [
    fakeTask({ id: 'a1', title: 'Fix tap', list: 'A', assignees: ['A'], categoryId: 'starter-home-repairs' }),
    fakeTask({ id: 'a2', title: 'Pay council tax', list: 'A', assignees: ['A'], categoryId: 'starter-money-bills', dueDate: '2020-01-01' }),
    fakeTask({ id: 'a3', title: 'Read book', list: 'A', assignees: ['A'], categoryId: null }),
    fakeTask({ id: 'b1', title: 'Ben gym bag', list: 'B', assignees: ['B'], categoryId: null }),
    fakeTask({ id: 'o1', title: 'Renew car insurance', list: 'ours', assignees: ['A', 'B'], categoryId: 'starter-money-insurance', dueDate: '2030-12-15' }),
    fakeTask({ id: 'o2', title: 'Clean gutters', list: 'ours', assignees: ['B'], categoryId: 'starter-home-cleaning', status: 'done', completedBy: 'B', completedAt: new Date(Date.now() - 3600_000).toISOString() }),
  ];
}

function renderPage(route = '/todos', tasks = seed()) {
  const backend = createFakeBackend({ categories: cats, profiles, tasks });
  const r = renderWithProviders(<><TodosPage /><Host /></>, { backend, route });
  return { ...r, backend };
}

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
  notifications.clean();
});

describe('TodosPage', () => {
  it("defaults to my list, grouped by category then sub-category, with partner's name and Ours tabs", async () => {
    renderPage();
    expect(await screen.findByText('Fix tap')).toBeInTheDocument();
    const lists = screen.getByRole('radiogroup', { name: 'Which list' });
    expect(within(lists).getByRole('radio', { name: 'Asha' })).toBeChecked();
    expect(within(lists).getByRole('radio', { name: 'Ben' })).toBeInTheDocument();
    expect(within(lists).getByRole('radio', { name: 'Ours' })).toBeInTheDocument();
    // Home has no direct to-dos: one header per sub-category, "🏠 Home › Repairs".
    expect(screen.getByRole('button', { name: /🏠 Home › Repairs/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: 'Home › Repairs' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Uncategorised/ })).toBeInTheDocument();
    expect(screen.queryByText('Ben gym bag')).not.toBeInTheDocument();
    expect(screen.queryByText('Renew car insurance')).not.toBeInTheDocument();
  });

  it('collapses a category header', async () => {
    renderPage();
    const header = await screen.findByRole('button', { name: /💰 Money/ });
    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
  });

  it("shows the partner's list read-only with ticking allowed", async () => {
    const { backend } = renderPage();
    const spy = vi.spyOn(backend.store, 'updateTask');
    fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'Which list' })).getByRole('radio', { name: 'Ben' }));
    expect(await screen.findByText('Ben gym bag')).toBeInTheDocument();
    expect(screen.getByText("Ben's list. You can tick things off; only Ben can change them.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark "Ben gym bag" done' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('b1', expect.objectContaining({ status: 'done' })));
  });

  it('filters with smart filters', async () => {
    renderPage();
    await screen.findByText('Fix tap');
    fireEvent.click(screen.getByRole('checkbox', { name: /Overdue/ }));
    expect(screen.getByText('Pay council tax')).toBeInTheDocument();
    expect(screen.queryByText('Fix tap')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /No date/ }));
    expect(screen.getByText('Fix tap')).toBeInTheDocument();
    expect(screen.queryByText('Pay council tax')).not.toBeInTheDocument();
  });

  it('filters by ?category= (top-level includes its sub-categories) and points to other lists', async () => {
    renderPage('/todos?category=starter-money');
    expect(await screen.findByText('Pay council tax')).toBeInTheDocument();
    expect(screen.queryByText('Fix tap')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove category filter Money' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ours (1)' }));
    expect(await screen.findByText('Renew car insurance')).toBeInTheDocument();
  });

  it('opens the editor from a ?task= deep link', async () => {
    renderPage('/todos?task=o1');
    expect(await screen.findByDisplayValue('Renew car insurance')).toBeInTheDocument();
    expect(within(screen.getByRole('radiogroup', { name: 'Which list' })).getByRole('radio', { name: 'Ours' })).toBeChecked();
  });

  it('shows completed to-dos with "Done by"', async () => {
    renderPage();
    fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'Which list' })).getByRole('radio', { name: 'Ours' }));
    expect(screen.queryByText('Clean gutters')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Show completed (last 30 days)' }));
    expect(await screen.findByText('Clean gutters')).toBeInTheDocument();
    expect(screen.getByText('Done by Ben, 1 h ago')).toBeInTheDocument();
  });

  it("+ on the partner's tab pre-fills Ours assigned to the partner", async () => {
    renderPage();
    fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'Which list' })).getByRole('radio', { name: 'Ben' }));
    fireEvent.click(screen.getByRole('button', { name: 'FAB to-do' }));
    const assignee = await screen.findByRole('radiogroup', { name: "Who's doing it" });
    expect(within(assignee).getByRole('radio', { name: 'Ben' })).toBeChecked();
  });

  it('shows an empty state with an action', async () => {
    renderPage('/todos', []);
    expect(await screen.findByText('Nothing on your list')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add a to-do' }));
    expect(await screen.findByRole('button', { name: 'Add to-do' })).toBeInTheDocument();
  });
});

describe('CategoryManager', () => {
  it('reorders with Move up / Move down in the row menu', async () => {
    const { backend } = renderPage();
    const spy = vi.spyOn(backend.store, 'updateCategory');
    fireEvent.click(await screen.findByRole('button', { name: 'Categories' }));
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for Money' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move up' }));
    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith('starter-money', { sortOrder: 1 });
      expect(spy).toHaveBeenCalledWith('starter-home', { sortOrder: 2 });
    });
    // Now first: the menu no longer offers Move up.
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for Money' }));
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Move up' })).not.toBeInTheDocument());
    expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeInTheDocument();
  });

  it('deletes after asking where the to-dos go and about sub-categories', async () => {
    const { backend } = renderPage();
    const spy = vi.spyOn(backend.store, 'deleteCategory');
    fireEvent.click(await screen.findByRole('button', { name: 'Categories' }));
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for Money' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    expect(await screen.findByText('It has 3 sub-categories')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Move them to the top level/ })).toBeChecked();
    expect(screen.getByText('No to-dos use it.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Delete them too/ }));
    expect(await screen.findByText('Where should its 2 to-dos go?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete category' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('starter-money', { moveTasksTo: null, promoteChildren: false }));
  });

  it('adds a sub-category under a top-level category and archives with Undo', async () => {
    const { backend } = renderPage();
    const create = vi.spyOn(backend.store, 'createCategory');
    const update = vi.spyOn(backend.store, 'updateCategory');
    fireEvent.click(await screen.findByRole('button', { name: 'Categories' }));
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for Home' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Add a sub-category' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'New sub-category in Home' }), { target: { value: 'Windows' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Emoji (optional)' }), { target: { value: '🪟' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add sub-category' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith({ name: 'Windows', emoji: '🪟', parentId: 'starter-home' }));
    // Sub-categories never offer "Add a sub-category".
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for Repairs' }));
    expect(await screen.findByRole('menuitem', { name: 'Archive' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Add a sub-category' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('starter-home-repairs', { archivedAt: expect.any(String) }));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });
});
