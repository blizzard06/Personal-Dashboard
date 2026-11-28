import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { notifications } from '@mantine/notifications';
import { renderWithProviders } from '../../../test/render';
import { createFakeBackend, fakeProfile, fakeTask } from '../../../test/fakeBackend';
import { starterCategorySeed } from '../../../domain/categories';
import { nowHHmm, todayISO } from '../../../domain/time';
import type { TaskEditorRequest } from '../../../state/editors';
import { TaskEditor } from '../TaskEditor';

const cats = starterCategorySeed('2026-11-01T00:00:00Z', 'A');
const setUpProfiles = { A: fakeProfile('A', { deadlinesCalendarId: 'dl-a' }), B: fakeProfile('B', { deadlinesCalendarId: 'dl-b' }) };

function renderEditor(request: TaskEditorRequest, backend = createFakeBackend({ categories: cats, profiles: setUpProfiles })) {
  const onClose = vi.fn();
  const r = renderWithProviders(<TaskEditor opened request={request} onClose={onClose} />, { backend });
  return { ...r, onClose, backend };
}

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
  notifications.clean();
});

describe('TaskEditor', () => {
  it('creates a dated to-do; Save calls the calendar token getter synchronously inside the tap', async () => {
    const { backend, onClose } = renderEditor({});
    const getToken = vi.spyOn(backend.tokens, 'getToken');
    const createTask = vi.spyOn(backend.store, 'createTask');
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: '  Book boiler service ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByText('Reminders: Asha, through Google Calendar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add to-do' }));
    expect(getToken).toHaveBeenCalledWith('calendar', { interactive: true });
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(createTask).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Book boiler service', list: 'A', assignees: ['A'], dueDate: todayISO('Europe/London'), dueTime: null, timeZone: 'Europe/London', sourceDocId: null,
    })));
  });

  it('does not ask Google for a token when there is no due date', async () => {
    const { backend } = renderEditor({});
    const getToken = vi.spyOn(backend.tokens, 'getToken');
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'Water plants' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to-do' }));
    expect(getToken).not.toHaveBeenCalled();
  });

  it('requires a title', async () => {
    const { backend, onClose } = renderEditor({});
    const createTask = vi.spyOn(backend.store, 'createTask');
    fireEvent.click(await screen.findByRole('button', { name: 'Add to-do' }));
    expect(screen.getByText('Give the to-do a title.')).toBeInTheDocument();
    expect(createTask).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the assignee picker only on Ours and previews both reminders', async () => {
    renderEditor({ defaults: { dueDate: '2030-01-10' } });
    await screen.findByLabelText(/Title/);
    expect(screen.queryByText("Who's doing it")).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'List' })).getByRole('radio', { name: 'Ours' }));
    expect(screen.getByText("Who's doing it")).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Both' })).toBeChecked();
    expect(screen.getByText('Reminders: Asha and Ben, through Google Calendar')).toBeInTheDocument();
  });

  it("warns when the partner isn't set up yet", async () => {
    renderEditor({ defaults: { list: 'ours', dueDate: '2030-01-10' } }, createFakeBackend({ categories: cats, profiles: { A: setUpProfiles.A, B: fakeProfile('B') } }));
    expect(await screen.findByText("Ben won't be reminded until they finish setup")).toBeInTheDocument();
  });

  it('warns when due in less than an hour', async () => {
    const soon = new Date(Date.now() + 30 * 60_000);
    renderEditor({ defaults: { dueDate: todayISO('Europe/London', soon), dueTime: nowHHmm('Europe/London', soon) } });
    expect(await screen.findByText(/Due in less than an hour/)).toBeInTheDocument();
  });

  it('confirms inline when a list change removes someone’s reminder', async () => {
    const task = fakeTask({ title: 'Fix gate', list: 'ours', assignees: ['A', 'B'], dueDate: '2030-01-10' });
    const backend = createFakeBackend({ categories: cats, profiles: setUpProfiles, tasks: [task] });
    const updateTask = vi.spyOn(backend.store, 'updateTask');
    renderEditor({ taskId: task.id }, backend);
    fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'List' })).getByRole('radio', { name: 'Asha' }));
    expect(screen.getByText('Ben will no longer be reminded')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(updateTask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith(task.id, { list: 'A', assignees: ['A'] }));
  });

  it("opens the partner's personal to-do read-only, with ticking allowed", async () => {
    const task = fakeTask({ title: 'Ben gym bag', list: 'B', assignees: ['B'] });
    const backend = createFakeBackend({ categories: cats, profiles: setUpProfiles, tasks: [task] });
    const updateTask = vi.spyOn(backend.store, 'updateTask');
    renderEditor({ taskId: task.id }, backend);
    expect(await screen.findByText("Only Ben can change to-dos on Ben's list. You can tick it off.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Title/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith(task.id, expect.objectContaining({ status: 'done', completedBy: 'A' })));
  });

  it('picks a category from the tree and creates a sub-category inline (never a third level)', async () => {
    const { backend } = renderEditor({});
    const createCategory = vi.spyOn(backend.store, 'createCategory');
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Insurance' }));
    expect(screen.getByText('💰 Money › Insurance')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    // Sub-categories never offer "New sub-category"; top-level ones do.
    expect(await screen.findAllByRole('button', { name: /^New sub-category in / })).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'New sub-category in Home' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'New sub-category in Home' }), { target: { value: 'Windows' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createCategory).toHaveBeenCalledWith({ name: 'Windows', emoji: null, parentId: 'starter-home' }));
    expect(await screen.findByText('🏠 Home › Windows')).toBeInTheDocument();
  });

  it('deletes with an Undo toast', async () => {
    const task = fakeTask({ title: 'Old thing', list: 'A', assignees: ['A'] });
    const backend = createFakeBackend({ categories: cats, profiles: setUpProfiles, tasks: [task] });
    const softDelete = vi.spyOn(backend.store, 'softDeleteTask');
    renderEditor({ taskId: task.id }, backend);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete to-do' }));
    await waitFor(() => expect(softDelete).toHaveBeenCalledWith(task.id));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });
});

describe('TaskEditor: unsaved input', () => {
  it('asks before discarding a typed to-do when the sheet is dismissed', async () => {
    const { TaskEditor } = await import('../TaskEditor');
    const { renderWithProviders } = await import('../../../test/render');
    const { screen, fireEvent } = await import('@testing-library/react');
    const onClose = vi.fn();
    renderWithProviders(<TaskEditor opened request={{}} onClose={onClose} />);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'Buy a new kettle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(await screen.findByText('Discard this to-do?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Title/)).toHaveValue('Buy a new kettle');
  });
});
