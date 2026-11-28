import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';
import { createFakeBackend, fakeProfile, fakeTask } from '../../../test/fakeBackend';
import { starterCategorySeed } from '../../../domain/categories';
import { useEditors } from '../../../state/editors';
import { TaskRow } from '../TaskRow';

const cats = starterCategorySeed('2026-11-01T00:00:00Z', 'A');
const pending = { calendarId: null, eventId: null, version: 1, state: 'pending' as const, lastError: null, syncedAt: null };

function EditorProbe() {
  const { taskEditor } = useEditors();
  return <div data-testid="editor-probe">{taskEditor?.taskId ?? 'closed'}</div>;
}

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
});

describe('TaskRow', () => {
  it('shows the title, breadcrumb, assignee initials and list', async () => {
    const task = fakeTask({ title: 'Renew car insurance', categoryId: 'starter-money-insurance', list: 'ours', assignees: ['A', 'B'] });
    renderWithProviders(<TaskRow task={task} showList />, { backend: createFakeBackend({ categories: cats, tasks: [task] }) });
    expect(await screen.findByText('Renew car insurance')).toBeInTheDocument();
    expect(screen.getByText('💰 Money › Insurance')).toBeInTheDocument();
    expect(screen.getByText('Ours')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Asha' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Ben' })).toBeInTheDocument();
  });

  it('ticks done through the store (partner list too) and offers Undo', async () => {
    const task = fakeTask({ title: "Ben's thing", list: 'B', assignees: ['B'] });
    const backend = createFakeBackend({ tasks: [task] });
    const spy = vi.spyOn(backend.store, 'updateTask');
    renderWithProviders(<TaskRow task={task} />, { backend });
    fireEvent.click(await screen.findByRole('checkbox', { name: `Mark "Ben's thing" done` }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(task.id, expect.objectContaining({ status: 'done', completedBy: 'A' })));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });

  it('opens the editor when the title is tapped', async () => {
    const task = fakeTask({ title: 'Fix tap' });
    renderWithProviders(<><TaskRow task={task} /><EditorProbe /></>, { backend: createFakeBackend({ tasks: [task] }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Open "Fix tap"' }));
    expect(screen.getByTestId('editor-probe')).toHaveTextContent(task.id);
  });

  it('"Alert not set — tap to fix" starts the Google grant inside the tap and does not open the editor', async () => {
    const task = fakeTask({ title: 'Pay rent', list: 'A', assignees: ['A'], dueDate: '2026-12-01', alerts: { A: pending } });
    const backend = createFakeBackend({ profiles: { A: fakeProfile('A', { deadlinesCalendarId: 'dl-a' }), B: fakeProfile('B') }, tasks: [task] });
    const getToken = vi.spyOn(backend.tokens, 'getToken');
    renderWithProviders(<><TaskRow task={task} /><EditorProbe /></>, { backend });
    fireEvent.click(await screen.findByRole('button', { name: /Alert not set — tap to fix/ }));
    // Synchronous: called before any await, inside the click handler.
    expect(getToken).toHaveBeenCalledWith('calendar', { interactive: true });
    expect(screen.getByTestId('editor-probe')).toHaveTextContent('closed');
  });

  it('shows a calm "waiting" icon when the assignee is not set up', async () => {
    const task = fakeTask({ title: 'Gym', list: 'ours', assignees: ['B'], dueDate: '2026-12-01', alerts: { B: pending } });
    renderWithProviders(<TaskRow task={task} />, { backend: createFakeBackend({ tasks: [task] }) });
    expect(await screen.findByRole('img', { name: "Ben won't be reminded until they finish setup" })).toBeInTheDocument();
    expect(screen.queryByText(/Alert not set/)).not.toBeInTheDocument();
  });

  it('shows "Not synced yet" and "Done by Ben"', async () => {
    const task = fakeTask({ title: 'Bins', status: 'done', completedBy: 'B', completedAt: new Date(Date.now() - 2 * 3600_000).toISOString() });
    renderWithProviders(<TaskRow task={task} pendingSync />, { backend: createFakeBackend({ tasks: [task] }) });
    expect(await screen.findByText('Not synced yet')).toBeInTheDocument();
    expect(screen.getByText('Done by Ben, 2 h ago')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Mark "Bins" not done' })).toHaveAttribute('aria-checked', 'true');
  });
});
