import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TaskDto } from '../data/types';
import TaskDetail from './TaskDetail.svelte';

// The component talks to the app's store; a stand-in records what it is asked to do.
vi.mock('../app.svelte', () => ({
  app: { state: { steps: [] } },
  store: {
    updateTask: vi.fn(),
    toggleDone: vi.fn(),
    toggleStar: vi.fn(),
    selectTask: vi.fn(),
    updateStep: vi.fn(),
    deleteStep: vi.fn(),
    addStep: vi.fn(),
    deleteTask: vi.fn(),
  },
}));
const { store } = await import('../app.svelte');

const task: TaskDto = {
  id: '11111111-0000-0000-0000-000000000001',
  listId: '22222222-0000-0000-0000-000000000001',
  title: 'Water the plants',
  notes: null,
  dueDate: null,
  starred: false,
  completedAt: null,
  rank: null,
  createdAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('TaskDetail drafts', () => {
  it('keeps what is being typed when an update replaces the task object, and saves it on blur', async () => {
    const { rerender } = render(TaskDetail, { task });
    const notes = screen.getByLabelText('Notes');

    await fireEvent.input(notes, { target: { value: 'Fern first' } });
    // A response for another field lands mid-keystroke: the store hands over a new object for the same task.
    await rerender({ task: { ...task, starred: true, updatedAt: '2027-01-02T00:00:00Z' } });

    expect(notes).toHaveValue('Fern first');
    await fireEvent.blur(notes);
    expect(store.updateTask).toHaveBeenCalledWith(task.id, { notes: 'Fern first' });
  });

  it('does not save notes that did not change', async () => {
    render(TaskDetail, { task: { ...task, notes: 'Fern first' } });

    await fireEvent.blur(screen.getByLabelText('Notes'));

    expect(store.updateTask).not.toHaveBeenCalled();
  });

  it('saves a trimmed title, and puts the old one back when it is emptied', async () => {
    render(TaskDetail, { task });
    const title = screen.getByLabelText('Title');

    await fireEvent.input(title, { target: { value: '  Water the ferns  ' } });
    await fireEvent.blur(title);
    expect(store.updateTask).toHaveBeenCalledWith(task.id, { title: 'Water the ferns' });
    expect(title).toHaveValue('Water the ferns');

    vi.mocked(store.updateTask).mockClear();
    await fireEvent.input(title, { target: { value: '   ' } });
    await fireEvent.blur(title);
    expect(store.updateTask).not.toHaveBeenCalled();
    expect(title).toHaveValue('Water the plants');
  });

  it('sets and clears the due date', async () => {
    const { rerender } = render(TaskDetail, { task });

    await fireEvent.change(screen.getByLabelText('Due', { exact: true }), {
      target: { value: '2027-03-09' },
    });
    expect(store.updateTask).toHaveBeenCalledWith(task.id, { dueDate: '2027-03-09' });

    await rerender({ task: { ...task, dueDate: '2027-03-09' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Clear due date' }));
    expect(store.updateTask).toHaveBeenLastCalledWith(task.id, { dueDate: null });
  });
});
