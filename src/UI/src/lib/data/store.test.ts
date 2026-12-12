import { describe, expect, it } from 'vitest';

import { groupLists } from './folderGroups';
import { createFakeApi } from './fakeApi';
import { COMPLETED_PAGE, createStore } from './store';

const fixed = () => new Date('2027-03-09T10:00:00.000Z');

function setup() {
  const fake = createFakeApi();
  const home = fake.seedList('Home');
  const work = fake.seedList('Work');
  const store = createStore(fake.api, { now: fixed });
  return { fake, home, work, store };
}

const titles = (tasks: { title: string }[]) => tasks.map((t) => t.title);

describe('loading', () => {
  it('opens the preferred list, or the first by name, with its open tasks', async () => {
    const { fake, home, work, store } = setup();
    fake.seedTask(home.id, 'Water the plants');
    fake.seedTask(work.id, 'File the report');

    await store.init(work.id);
    expect(store.getState().selectedListId).toBe(work.id);
    expect(titles(store.getState().open)).toEqual(['File the report']);

    await store.init(null);
    expect(store.getState().selectedListId).toBe(home.id);
  });

  it('shows completed tasks only after asking, and pages through them without repeats', async () => {
    const { fake, home, store } = setup();
    fake.seedTask(home.id, 'Open one');
    for (let i = 0; i < 250; i++) {
      fake.seedTask(home.id, `Done ${i}`, {
        completedAt: new Date(Date.UTC(2027, 0, 1, 0, 0, i)).toISOString(),
      });
    }
    await store.init(home.id);
    expect(store.getState().completed.loaded).toBe(false);
    expect(fake.calls.filter((c) => c === 'getTasks')).toHaveLength(1);

    store.setCompletedExpanded(true);
    await vi_waitFor(() => store.getState().completed.loaded);
    expect(store.getState().completed.items).toHaveLength(COMPLETED_PAGE);
    expect(store.getState().completed.hasMore).toBe(true);
    expect(store.getState().completed.items[0]?.title).toBe('Done 249'); // newest first

    await store.loadMoreCompleted();
    await store.loadMoreCompleted();
    const ids = store.getState().completed.items.map((t) => t.id);
    expect(ids).toHaveLength(250);
    expect(new Set(ids).size).toBe(250);
    expect(store.getState().completed.hasMore).toBe(false);
  });

  it('ignores a slow answer for a list the person has already left', async () => {
    const { fake, home, work, store } = setup();
    fake.seedTask(home.id, 'Home task');
    fake.seedTask(work.id, 'Work task');
    const release = fake.hold('getTasks');
    const slow = store.selectList(home.id);
    release();
    await slow;
    const second = store.selectList(work.id);
    await second;

    expect(titles(store.getState().open)).toEqual(['Work task']);
  });

  it('keeps the newer view when an older request finishes last', async () => {
    const { fake, home, work, store } = setup();
    fake.seedTask(home.id, 'Home task');
    fake.seedTask(work.id, 'Work task');
    const release = fake.hold('getTasks');
    const first = store.selectList(home.id); // waits on the hold
    const second = store.selectList(work.id); // also waits
    release();
    await Promise.all([first, second]);

    expect(store.getState().selectedListId).toBe(work.id);
    expect(titles(store.getState().open)).toEqual(['Work task']);
  });
});

describe('a slow first load', () => {
  it('does not wipe a list created while the first fetch of the lists was still in flight', async () => {
    const fake = createFakeApi();
    const store = createStore(fake.api, { now: fixed });
    const release = fake.hold('getLists');

    const loading = store.init(null); // asks the server, which answers "no lists" slowly
    await store.createList('Errands');
    release();
    await loading;

    expect(store.getState().lists.map((l) => l.name)).toEqual(['Errands']);
    expect(store.getState().selectedListId).toBe(store.getState().lists[0]?.id);
    expect(store.getState().listsLoaded).toBe(true);
  });
});

describe('refresh after the data changed underneath', () => {
  it('shows tasks added elsewhere and keeps the list, the completed fold and the open details', async () => {
    const { fake, home, store } = setup();
    const kept = fake.seedTask(home.id, 'Water the plants');
    fake.seedTask(home.id, 'Old news', { completedAt: '2026-01-02T00:00:00.000Z' });
    await store.init(home.id);
    await store.setCompletedExpanded(true);
    await store.selectTask(kept.id);

    fake.seedTask(home.id, 'Added on the phone'); // another device
    fake.seedTask(home.id, 'Finished on the phone', { completedAt: '2026-01-03T00:00:00.000Z' });
    await store.refresh();

    const state = store.getState();
    expect(titles(state.open).sort()).toEqual(['Added on the phone', 'Water the plants']);
    expect(titles(state.completed.items)).toEqual(['Finished on the phone', 'Old news']);
    expect(state.selectedListId).toBe(home.id);
    expect(state.selectedTask?.id).toBe(kept.id);
    expect(state.completed.expanded).toBe(true);
  });

  it('opens a list once the first lists arrive: the first by name, or the one the address asked for', async () => {
    const first = createFakeApi();
    const plain = createStore(first.api, { now: fixed });
    await plain.init(null); // nothing there yet: the first sync has not finished
    first.seedList('Work');
    const home = first.seedList('Home');
    await plain.refresh();
    expect(plain.getState().selectedListId).toBe(home.id);

    const second = createFakeApi();
    const asked = createStore(second.api, { now: fixed });
    const willBeWork = '00000000-0000-0000-0000-000000000002'; // the id the fake gives the second list it creates
    await asked.init(willBeWork);
    second.seedList('Home');
    const work = second.seedList('Work');
    second.seedTask(work.id, 'Water the plants');
    await asked.refresh();
    expect(work.id).toBe(willBeWork);
    expect(asked.getState().selectedListId).toBe(work.id);
    expect(titles(asked.getState().open)).toEqual(['Water the plants']);

    const empty = createStore(createFakeApi().api, { now: fixed });
    await empty.init(null);
    await empty.refresh();
    expect(empty.getState().selectedListId).toBeNull(); // still nothing to open
  });

  it('closes the details of a task deleted elsewhere, and moves off a list deleted elsewhere', async () => {
    const { fake, home, work, store } = setup();
    const task = fake.seedTask(home.id, 'Water the plants');
    await store.init(home.id);
    await store.selectTask(task.id);

    fake.removeTask(task.id);
    await store.refresh();
    expect(store.getState().selectedTask).toBeNull();

    fake.removeList(home.id);
    await store.refresh();
    expect(store.getState().selectedListId).toBe(work.id);
    expect(store.getState().lists.map((l) => l.name)).toEqual(['Work']);
  });

  it('does not close the details when the refresh only failed', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Water the plants');
    await store.init(home.id);
    await store.selectTask(task.id);

    fake.failNext('getSteps');
    await store.refresh();

    expect(store.getState().selectedTask?.id).toBe(task.id);
  });
});

describe('a task added while its list is still loading', () => {
  it('is not wiped when the older answer for the list arrives afterwards', async () => {
    const { fake, home, store } = setup();
    fake.seedTask(home.id, 'Already there');
    await store.init(home.id);
    const release = fake.hold('getTasks');

    const reopening = store.selectList(home.id); // asks again; the server's answer is already fixed, but slow
    await store.addTask('Buy stamps'); // created on the server while that answer is on its way
    release();
    await reopening;

    expect(titles(store.getState().open).sort()).toEqual(['Already there', 'Buy stamps']);
  });

  it('is not wiped from the completed fold either', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Pay the bill');
    await store.init(home.id);
    const release = fake.hold('getTasks');

    store.setCompletedExpanded(true); // asks for completed tasks: none yet
    await store.toggleDone(task.id); // completed while that answer is on its way
    release();
    await vi_waitFor(() => store.getState().completed.loaded);

    expect(titles(store.getState().completed.items)).toEqual(['Pay the bill']);
  });
});

describe('editing tasks', () => {
  it('adds a trimmed task at the top and ignores blank input', async () => {
    const { fake, home, store } = setup();
    fake.seedTask(home.id, 'Existing');
    await store.init(home.id);

    await store.addTask('   ');
    await store.addTask('  Buy stamps ');

    expect(titles(store.getState().open)).toEqual(['Buy stamps', 'Existing']);
  });

  it('completes a task at once, before the server answers, and keeps it there', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Pay the bill');
    await store.init(home.id);
    const release = fake.hold('patchTask');

    const pending = store.toggleDone(task.id);
    expect(store.getState().open).toHaveLength(0); // optimistic
    release();
    await pending;

    expect(fake.serverTask(task.id)?.completedAt).toBe('2027-03-09T10:00:00.000Z');
    expect(store.getState().open).toHaveLength(0);
  });

  it('shows a completed task in the completed fold when that fold is loaded, and reopening moves it back', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Pay the bill');
    await store.init(home.id);
    store.setCompletedExpanded(true);
    await vi_waitFor(() => store.getState().completed.loaded);

    await store.toggleDone(task.id);
    expect(titles(store.getState().completed.items)).toEqual(['Pay the bill']);
    await store.toggleDone(task.id);

    expect(titles(store.getState().open)).toEqual(['Pay the bill']);
    expect(store.getState().completed.items).toHaveLength(0);
  });

  it('puts the task back and says so when the server refuses the edit', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Pay the bill');
    await store.init(home.id);
    fake.failNext('patchTask', new TypeError('network'));

    await store.toggleDone(task.id);

    expect(titles(store.getState().open)).toEqual(['Pay the bill']);
    expect(store.getState().error).toBe("Can't reach the server.");
    store.dismissError();
    expect(store.getState().error).toBeNull();
  });

  it('sends quick edits to one task in order, so the last edit wins', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Draft');
    await store.init(home.id);

    const edits = [
      store.updateTask(task.id, { title: 'One' }),
      store.updateTask(task.id, { title: 'Two' }),
      store.updateTask(task.id, { notes: 'Fern first' }),
    ];
    await Promise.all(edits);

    expect(fake.serverTask(task.id)).toMatchObject({ title: 'Two', notes: 'Fern first' });
    expect(store.getState().open[0]).toMatchObject({ title: 'Two', notes: 'Fern first' });
  });

  it('applies a patch the way the server does: trimmed titles, empty notes cleared, null clears a date', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Draft', { notes: 'old', dueDate: '2027-03-09' });
    await store.init(home.id);

    const pending = store.updateTask(task.id, { title: '  Final  ', notes: '', dueDate: null });
    expect(store.getState().open[0]).toMatchObject({ title: 'Final', notes: null, dueDate: null });
    await pending;
  });

  it('deletes at once and restores the task, still selected, if the server refuses', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Keep me');
    await store.init(home.id);
    await store.selectTask(task.id);
    fake.failNext('deleteTask');

    const pending = store.deleteTask(task.id);
    expect(store.getState().open).toHaveLength(0);
    expect(store.getState().selectedTask).toBeNull();
    await pending;

    expect(titles(store.getState().open)).toEqual(['Keep me']);
    expect(store.getState().selectedTask?.id).toBe(task.id);
    expect(store.getState().error).toBe('boom');
  });
});

describe('the open task', () => {
  it('stays open, and editable, when completing it takes it out of every list', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Pay the bill');
    await store.init(home.id);
    await store.selectTask(task.id);

    await store.toggleDone(task.id);
    expect(store.getState().open).toHaveLength(0);
    expect(store.getState().selectedTask).toMatchObject({
      id: task.id,
      completedAt: '2027-03-09T10:00:00.000Z',
    });

    await store.toggleDone(task.id); // reopen from the detail panel
    expect(titles(store.getState().open)).toEqual(['Pay the bill']);
    expect(store.getState().selectedTask?.completedAt).toBeNull();
  });

  it('does not bring a deleted task back when an earlier edit of it fails', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Gone soon');
    await store.init(home.id);
    fake.failNext('patchTask');

    const edit = store.updateTask(task.id, { starred: true });
    const removal = store.deleteTask(task.id);
    await Promise.all([edit, removal]);

    expect(store.getState().open).toHaveLength(0);
  });
});

describe('search', () => {
  it('searches every list, completed tasks included, and returns to the list when cleared', async () => {
    const { fake, home, work, store } = setup();
    fake.seedTask(home.id, 'Fern watering');
    fake.seedTask(work.id, 'Fern report', { completedAt: '2027-01-01T00:00:00Z' });
    fake.seedTask(work.id, 'Unrelated');
    await store.init(home.id);

    await store.setQuery('  fern ');
    expect(titles(store.getState().results)).toEqual(['Fern watering', 'Fern report']);

    await store.setQuery('');
    expect(store.getState().query).toBe('');
    expect(store.getState().selectedListId).toBe(home.id);
    expect(titles(store.getState().open)).toEqual(['Fern watering']);
  });

  it('does not add tasks while searching', async () => {
    const { fake, home, store } = setup();
    await store.init(home.id);
    await store.setQuery('anything');

    await store.addTask('Should not be created');

    expect(fake.calls).not.toContain('createTask');
  });
});

describe('steps', () => {
  it('loads a task’s steps when it is selected, and adds, completes and removes them', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Pack');
    await store.init(home.id);
    await store.selectTask(task.id);

    await store.addStep(' Charger ');
    const step = store.getState().steps[0]!;
    expect(step.title).toBe('Charger');
    await store.updateStep(step.id, { completedAt: '2027-03-09T10:00:00Z' });
    expect(store.getState().steps[0]?.completedAt).toBe('2027-03-09T10:00:00Z');
    await store.deleteStep(step.id);

    expect(store.getState().steps).toHaveLength(0);
  });

  it('puts a step back when removing it fails', async () => {
    const { fake, home, store } = setup();
    const task = fake.seedTask(home.id, 'Pack');
    await store.init(home.id);
    await store.selectTask(task.id);
    await store.addStep('Charger');
    fake.failNext('deleteStep');

    await store.deleteStep(store.getState().steps[0]!.id);

    expect(titles(store.getState().steps)).toEqual(['Charger']);
  });
});

describe('lists', () => {
  it('creates and opens a list, renames it, and moves on when the open list is deleted', async () => {
    const { home, store } = setup();
    await store.init(home.id);

    await store.createList('  Errands ');
    const errands = store.getState().lists.find((l) => l.name === 'Errands')!;
    expect(store.getState().selectedListId).toBe(errands.id);

    await store.renameList(errands.id, 'Chores');
    expect(store.getState().lists.map((l) => l.name)).toEqual(['Chores', 'Home', 'Work']);

    await store.deleteList(errands.id);
    expect(store.getState().lists.map((l) => l.name)).toEqual(['Home', 'Work']);
    expect(store.getState().selectedListId).not.toBe(errands.id);
  });

  it('shows no list at all after the last one is deleted', async () => {
    const fake = createFakeApi();
    const only = fake.seedList('Only');
    const store = createStore(fake.api, { now: fixed });
    await store.init(only.id);

    await store.deleteList(only.id);

    expect(store.getState()).toMatchObject({ selectedListId: null, lists: [] });
  });
});

describe('subscribe', () => {
  it('calls the listener at once and after changes until it unsubscribes', async () => {
    const { home, store } = setup();
    const seen: (string | null)[] = [];
    const stop = store.subscribe((s) => seen.push(s.selectedListId));
    expect(seen).toEqual([null]);

    await store.init(home.id);
    expect(seen.at(-1)).toBe(home.id);
    stop();
    const count = seen.length;
    await store.selectList(home.id);

    expect(seen).toHaveLength(count);
  });
});

/** Waits until `condition` holds (the store starts some loads without returning their promise). */
async function vi_waitFor(condition: () => boolean) {
  for (let i = 0; i < 100 && !condition(); i++) await new Promise((r) => setTimeout(r, 0));
  expect(condition()).toBe(true);
}

describe('folders', () => {
  it('loads folders with the lists and opens the first list of the first folder that has one', async () => {
    const fake = createFakeApi();
    const home = fake.seedList('Home');
    const nested = fake.seedList('Nested');
    const store = createStore(fake.api, { now: fixed });
    const folder = fake.seedFolder('Archive');
    await fake.api.patchList(nested.id, { folderId: folder.id });

    await store.init(null);

    expect(store.getState().folders.map((f) => f.name)).toEqual(['Archive']);
    expect(store.getState().selectedListId).toBe(nested.id);
    expect(store.getState().selectedListId).not.toBe(home.id);
  });

  it('creates, renames and deletes a folder, ignoring a blank name', async () => {
    const { store } = setup();
    await store.init(null);

    await store.createFolder('  Errands ');
    await store.createFolder('   ');
    expect(store.getState().folders.map((f) => f.name)).toEqual(['Errands']);

    const id = store.getState().folders[0]!.id;
    await store.renameFolder(id, 'Chores');
    expect(store.getState().folders.map((f) => f.name)).toEqual(['Chores']);

    await store.deleteFolder(id);
    expect(store.getState().folders).toEqual([]);
  });

  it('keeps folders sorted by name', async () => {
    const { store } = setup();
    await store.init(null);

    await store.createFolder('Zebra');
    await store.createFolder('Apple');

    expect(store.getState().folders.map((f) => f.name)).toEqual(['Apple', 'Zebra']);
  });

  it('moves a list into a folder and out again', async () => {
    const { home, store } = setup();
    await store.init(null);
    await store.createFolder('Archive');
    const folder = store.getState().folders[0]!;

    await store.moveList(home.id, folder.id);
    expect(store.getState().lists.find((l) => l.id === home.id)?.folderId).toBe(folder.id);

    await store.moveList(home.id, null);
    expect(store.getState().lists.find((l) => l.id === home.id)?.folderId).toBeNull();
  });

  it('keeps the lists, and the open list, when their folder is deleted', async () => {
    const { home, store } = setup();
    await store.init(home.id);
    await store.createFolder('Archive');
    const folder = store.getState().folders[0]!;
    await store.moveList(home.id, folder.id);

    await store.deleteFolder(folder.id);

    expect(store.getState().lists.map((l) => l.name)).toEqual(['Home', 'Work']);
    expect(store.getState().selectedListId).toBe(home.id);
  });

  it('says so and changes nothing when the server refuses a move or a folder', async () => {
    const { fake, home, store } = setup();
    await store.init(null);
    await store.createFolder('Archive');
    const folder = store.getState().folders[0]!;

    fake.failNext('patchList', new Error('The folder does not exist.'));
    await store.moveList(home.id, folder.id);
    expect(store.getState().error).toBe('The folder does not exist.');
    expect(store.getState().lists.find((l) => l.id === home.id)?.folderId).toBeNull();

    store.dismissError();
    fake.failNext('createFolder', new Error("Can't reach the server."));
    await store.createFolder('Second');
    expect(store.getState().error).toBe("Can't reach the server.");
    expect(store.getState().folders).toHaveLength(1);
  });
});

describe('manual order', () => {
  /** The lists as the sidebar shows them outside any folder. */
  const looseNames = (store: ReturnType<typeof setup>['store']) =>
    groupLists(store.getState().folders, store.getState().lists).loose.map((l) => l.name);

  it('moves a list that nobody has ordered yet, keying its whole group once', async () => {
    const { fake, store } = setup(); // Home, Work
    fake.seedList('Chores');
    await store.init(null);
    expect(looseNames(store)).toEqual(['Chores', 'Home', 'Work']);

    const work = store.getState().lists.find((l) => l.name === 'Work')!;
    await store.moveListTo(work.id, 'top');

    expect(looseNames(store)).toEqual(['Work', 'Chores', 'Home']);
    expect(store.getState().lists.every((l) => l.rank !== null)).toBe(true);
  });

  it('then changes only the list that moved', async () => {
    const { fake, store } = setup();
    await store.init(null);
    const home = store.getState().lists.find((l) => l.name === 'Home')!;
    await store.moveListTo(home.id, 'bottom'); // Work, Home
    fake.calls.length = 0;

    await store.moveListTo(home.id, 'up');

    expect(looseNames(store)).toEqual(['Home', 'Work']);
    expect(fake.calls.filter((c) => c === 'patchList')).toHaveLength(1);
  });

  it('only reorders among the lists of the same folder', async () => {
    const { fake, store } = setup();
    const folder = fake.seedFolder('Archive');
    const old = fake.seedList('Shelf A', folder.id, 'F');
    const older = fake.seedList('Shelf B', folder.id, 'M');
    await store.init(null);

    await store.moveListTo(older.id, 'up');

    const group = groupLists(store.getState().folders, store.getState().lists).groups[0]!;
    expect(group.lists.map((l) => l.name)).toEqual(['Shelf B', 'Shelf A']);
    expect(looseNames(store)).toEqual(['Home', 'Work']);
    expect(store.getState().lists.find((l) => l.id === old.id)?.rank).toBe('F'); // untouched
  });

  it('orders folders', async () => {
    const { fake, store } = setup();
    fake.seedFolder('Alpha', 'F');
    const beta = fake.seedFolder('Beta', 'M');
    fake.seedFolder('Gamma', 'T');
    await store.init(null);

    await store.moveFolderTo(beta.id, 'bottom');

    expect(
      groupLists(store.getState().folders, store.getState().lists).groups.map((g) => g.folder.name),
    ).toEqual(['Alpha', 'Gamma', 'Beta']);
  });

  it('says which moves are open, so a menu can leave out the ones that do nothing', async () => {
    const { fake, store } = setup();
    fake.seedFolder('Alpha', 'F');
    const beta = fake.seedFolder('Beta', 'M');
    await store.init(null);
    const home = store.getState().lists.find((l) => l.name === 'Home')!;

    expect(store.canMoveFolder(beta.id, 'up')).toBe(true);
    expect(store.canMoveFolder(beta.id, 'down')).toBe(false);
    expect(store.canMoveList(home.id, 'up')).toBe(false);
    expect(store.canMoveList(home.id, 'down')).toBe(true);
  });

  it('puts a list moved into a folder last there, whatever key it had', async () => {
    const { fake, store } = setup();
    const folder = fake.seedFolder('Archive');
    fake.seedList('Kept', folder.id, 'F');
    await store.init(null);
    const target = store.getState().lists.find((l) => l.name === 'Home')!;
    await store.moveListTo(target.id, 'bottom'); // gives Home a key

    await store.moveList(target.id, folder.id);

    const group = groupLists(store.getState().folders, store.getState().lists).groups[0]!;
    expect(group.lists.map((l) => l.name)).toEqual(['Kept', 'Home']);
    expect(store.getState().lists.find((l) => l.id === target.id)?.rank).toBeNull();
  });

  it('says so and keeps the order when the server refuses a move', async () => {
    const { fake, store } = setup();
    await store.init(null);
    const work = store.getState().lists.find((l) => l.name === 'Work')!;

    fake.failNext('patchList', new Error("Can't reach the server."));
    await store.moveListTo(work.id, 'top');

    expect(store.getState().error).toBe("Can't reach the server.");
    expect(looseNames(store)).toEqual(['Home', 'Work']);
  });

  it('places a list at a position, and does nothing when it is dropped where it was', async () => {
    const { fake, store } = setup(); // Home, Work
    fake.seedList('Chores');
    await store.init(null);
    const byName = (name: string) => store.getState().lists.find((l) => l.name === name)!;
    expect(looseNames(store)).toEqual(['Chores', 'Home', 'Work']);

    await store.placeList(byName('Work').id, null, 1);
    expect(looseNames(store)).toEqual(['Chores', 'Work', 'Home']);

    fake.calls.length = 0;
    await store.placeList(byName('Work').id, null, 1);
    expect(fake.calls.filter((c) => c === 'patchList')).toHaveLength(0);
  });

  it('places a folder at a position among the folders', async () => {
    const { fake, store } = setup();
    fake.seedFolder('Alpha', 'F');
    fake.seedFolder('Beta', 'M');
    const gamma = fake.seedFolder('Gamma', 'T');
    await store.init(null);

    await store.placeFolder(gamma.id, 0);

    expect(
      groupLists(store.getState().folders, store.getState().lists).groups.map((g) => g.folder.name),
    ).toEqual(['Gamma', 'Alpha', 'Beta']);
  });

  it('places a list into another folder at a position, in one edit for that list', async () => {
    const { fake, store } = setup(); // Home, Work loose
    const folder = fake.seedFolder('Archive');
    fake.seedList('First', folder.id, 'F');
    fake.seedList('Second', folder.id, 'T');
    await store.init(null);
    const home = store.getState().lists.find((l) => l.name === 'Home')!;
    fake.calls.length = 0;

    await store.placeList(home.id, folder.id, 1);

    const group = groupLists(store.getState().folders, store.getState().lists).groups[0]!;
    expect(group.lists.map((l) => l.name)).toEqual(['First', 'Home', 'Second']);
    expect(looseNames(store)).toEqual(['Work']);
    expect(fake.calls.filter((c) => c === 'patchList')).toHaveLength(1);
  });

  it('takes a list out of its folder to a position among the loose lists', async () => {
    const { fake, store } = setup();
    const folder = fake.seedFolder('Archive');
    const kept = fake.seedList('Kept', folder.id, 'F');
    await store.init(null);

    await store.placeList(kept.id, null, 0);

    expect(looseNames(store)).toEqual(['Kept', 'Home', 'Work']);
    expect(store.getState().lists.find((l) => l.id === kept.id)?.folderId).toBeNull();
  });
});

describe('placing a task', () => {
  async function threeTasks() {
    const context = setup();
    const { fake, home, store } = context;
    for (const title of ['Oldest', 'Middle', 'Newest']) fake.seedTask(home.id, title);
    await store.init(home.id);
    const shown = titles(store.getState().open);
    return { ...context, shown };
  }

  it('moves the task at once, keeps it there after a reload, and leaves new tasks on top', async () => {
    const { home, store, shown } = await threeTasks();
    const [first, second, third] = shown;

    const placed = store.placeTask(store.getState().open[2]!.id, 0);
    expect(titles(store.getState().open)).toEqual([third, first, second]); // before anything is written
    await placed;

    await store.selectList(home.id);
    expect(titles(store.getState().open)).toEqual([third, first, second]);

    await store.addTask('Just added');
    expect(titles(store.getState().open)).toEqual(['Just added', third, first, second]);
  });

  it('shows what is really there when a write is refused', async () => {
    const { fake, home, store } = await threeTasks();
    fake.failNext('patchTask');

    await store.placeTask(store.getState().open[2]!.id, 0);

    const stored = await fake.api.getTasks({ listId: home.id });
    expect(store.getState().open).toEqual(stored.items);
    expect(store.getState().error).not.toBeNull();
  });
});
