// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { Core } from '../sync/core';
import { cores } from '../sync/testCores';
import { createWorld, guid, testCore } from '../sync/testSupport';
import type { Api } from './api';
import { createEngineApi } from './engineApi';
import { createFakeApi } from './fakeApi';

// One set of expectations, run against the in-memory fake the store tests use and against the engine-backed API the
// app uses offline, so the two cannot drift apart and both match what the server's REST endpoints do.
interface Subject {
  api: Api;
  /** Moves time on, so that things created next are newer than things created before. */
  tick(): void;
}

async function fake(): Promise<Subject> {
  return { api: createFakeApi().api, tick: () => {} };
}

async function offline(core: Core = testCore): Promise<Subject> {
  const world = createWorld(core);
  const device = await world.device('aaaaaaaa');
  let n = 0;
  return {
    api: createEngineApi(device.engine, () => guid('dddddddd', ++n)),
    tick: () => (world.time.now += 1000),
  };
}

const subjects: [string, () => Promise<Subject>][] = [
  ['fake API', fake],
  ...cores.map(([name, core]): [string, () => Promise<Subject>] => [
    `engine API, ${name}`,
    () => offline(core),
  ]),
];

describe.each(subjects)('the Api contract (%s)', (_name, make) => {
  async function withList(name = 'Errands') {
    const subject = await make();
    const list = await subject.api.createList(name);
    return { ...subject, list };
  }

  it('creates, trims, renames and deletes lists', async () => {
    const { api, list } = await withList('  Errands ');
    expect(list.name).toBe('Errands');

    expect((await api.patchList(list.id, { name: 'Chores' })).name).toBe('Chores');
    expect((await api.getLists()).map((l) => l.name)).toEqual(['Chores']);

    await api.deleteList(list.id);
    expect(await api.getLists()).toEqual([]);
  });

  it('creates, trims, renames and deletes folders', async () => {
    const { api } = await withList();
    const folder = await api.createFolder('  Home ');
    expect(folder.name).toBe('Home');

    expect((await api.patchFolder(folder.id, { name: 'Work' })).name).toBe('Work');
    expect((await api.getFolders()).map((f) => f.name)).toEqual(['Work']);

    await api.deleteFolder(folder.id);
    expect(await api.getFolders()).toEqual([]);
    await expect(api.patchFolder(folder.id, { name: 'Again' })).rejects.toMatchObject({
      name: 'NotFoundError',
    });
  });

  it('refuses a blank folder name', async () => {
    const { api } = await withList();

    await expect(api.createFolder('   ')).rejects.toThrow();
  });

  it('puts a list in a folder, moves it, and takes it out again, leaving the name alone', async () => {
    const { api, list } = await withList();
    const home = await api.createFolder('Home');
    const work = await api.createFolder('Work');
    expect(list.folderId).toBeNull();

    expect((await api.patchList(list.id, { folderId: home.id })).folderId).toBe(home.id);
    expect((await api.patchList(list.id, { folderId: work.id })).folderId).toBe(work.id);
    const renamed = await api.patchList(list.id, { name: 'Chores' });
    expect(renamed.folderId).toBe(work.id); // absent: untouched
    expect((await api.patchList(list.id, { folderId: null })).folderId).toBeNull();
  });

  it('ranks folders and lists, clears the rank, and keeps it through other edits', async () => {
    const { api, list } = await withList();
    const folder = await api.createFolder('Home');
    expect(folder.rank).toBeNull();
    expect(list.rank).toBeNull();

    expect((await api.patchFolder(folder.id, { rank: 'V' })).rank).toBe('V');
    expect((await api.patchList(list.id, { rank: 'k' })).rank).toBe('k');
    expect((await api.patchList(list.id, { name: 'Chores' })).rank).toBe('k'); // absent: untouched
    expect((await api.patchFolder(folder.id, { name: 'Work' })).rank).toBe('V');
    expect((await api.patchList(list.id, { rank: null })).rank).toBeNull();
    expect((await api.getFolders())[0]!.rank).toBe('V');
  });

  it('ranks a task, keeps the rank through other edits, and orders only a list by it', async () => {
    const { api, list, tick } = await withList();
    const older = await api.createTask({ listId: list.id, title: 'Older errand' });
    tick();
    const newer = await api.createTask({ listId: list.id, title: 'Newer errand' });
    expect(older.rank).toBeNull();
    const ids = async (query: { listId?: string; q?: string }) =>
      (await api.getTasks(query)).items.map((t) => t.id);
    const searched = await ids({ q: 'errand' });

    expect((await api.patchTask(newer.id, { rank: 'V' })).rank).toBe('V');
    expect((await api.patchTask(newer.id, { starred: true })).rank).toBe('V'); // absent: untouched

    expect(await ids({ listId: list.id })).toEqual([older.id, newer.id]); // never placed by hand comes first
    expect(await ids({ q: 'errand' })).toEqual(searched);
  });

  it('refuses to put a list in a folder that does not exist or was deleted', async () => {
    const { api, list } = await withList();
    const gone = await api.createFolder('Gone');
    await api.deleteFolder(gone.id);

    await expect(api.patchList(list.id, { folderId: gone.id })).rejects.toThrow();
    await expect(api.patchList(list.id, { folderId: 'no-such-folder' })).rejects.toThrow();
  });

  it('keeps the lists and tasks of a deleted folder', async () => {
    const { api, list } = await withList();
    const folder = await api.createFolder('Doomed');
    await api.patchList(list.id, { folderId: folder.id });
    const task = await api.createTask({ listId: list.id, title: 'Still here' });

    await api.deleteFolder(folder.id);

    expect((await api.getLists()).map((l) => l.name)).toEqual(['Errands']);
    expect((await api.getTasks({ listId: list.id })).items.map((t) => t.id)).toEqual([task.id]);
  });

  it('creates a task with defaults, or with the optional fields', async () => {
    const { api, list } = await withList();

    const plain = await api.createTask({ listId: list.id, title: '  Water the plants ' });
    expect(plain).toMatchObject({
      title: 'Water the plants',
      notes: null,
      dueDate: null,
      starred: false,
      completedAt: null,
    });

    const full = await api.createTask({
      listId: list.id,
      title: 'Buy stamps',
      notes: 'Forever ones',
      dueDate: '2027-03-09',
      starred: true,
    });
    expect(full).toMatchObject({ notes: 'Forever ones', dueDate: '2027-03-09', starred: true });
  });

  it('edits fields one by one, and clears them with null', async () => {
    const { api, list } = await withList();
    const task = await api.createTask({
      listId: list.id,
      title: 'Water the plants',
      notes: 'Fern first',
      dueDate: '2027-03-09',
    });

    const edited = await api.patchTask(task.id, {
      title: 'Water the ferns',
      starred: true,
      notes: null,
      dueDate: null,
    });

    expect(edited).toMatchObject({ title: 'Water the ferns', starred: true, notes: null, dueDate: null });
    expect(edited.listId).toBe(list.id); // untouched fields stay
  });

  it('completes and restores a task, keeping the completion time', async () => {
    const { api, list } = await withList();
    const task = await api.createTask({ listId: list.id, title: 'Water the plants' });

    const done = await api.patchTask(task.id, { completedAt: '2027-02-01T10:00:00.000Z' });
    expect(done.completedAt).toBe('2027-02-01T10:00:00.000Z');
    expect((await api.patchTask(task.id, { completedAt: null })).completedAt).toBeNull();
  });

  it('lists open tasks newest first, completed ones apart and newest completed first', async () => {
    const { api, list, tick } = await withList();
    const first = await api.createTask({ listId: list.id, title: 'First' });
    tick();
    const second = await api.createTask({ listId: list.id, title: 'Second' });
    tick();
    const third = await api.createTask({ listId: list.id, title: 'Third' });
    await api.patchTask(first.id, { completedAt: '2027-02-01T10:00:00.000Z' });
    await api.patchTask(third.id, { completedAt: '2027-02-02T10:00:00.000Z' });

    const open = await api.getTasks({ listId: list.id });
    const completed = await api.getTasks({ listId: list.id, completedOnly: true });
    const everything = await api.getTasks({ listId: list.id, includeCompleted: true });

    expect(open.items.map((t) => t.title)).toEqual(['Second']);
    expect(completed.items.map((t) => t.title)).toEqual(['Third', 'First']);
    expect(everything.items.map((t) => t.title)).toEqual(['Second', 'Third', 'First']);
    expect(second.id).toBe(open.items[0]!.id);
  });

  it('pages with hasMore', async () => {
    const { api, list, tick } = await withList();
    for (let i = 1; i <= 5; i++) {
      await api.createTask({ listId: list.id, title: `Item ${i}` });
      tick();
    }

    const first = await api.getTasks({ listId: list.id, limit: 2 });
    const last = await api.getTasks({ listId: list.id, limit: 2, offset: 4 });

    expect(first).toMatchObject({ hasMore: true });
    expect(first.items.map((t) => t.title)).toEqual(['Item 5', 'Item 4']);
    expect(last).toMatchObject({ hasMore: false });
    expect(last.items.map((t) => t.title)).toEqual(['Item 1']);
  });

  it('searches titles and notes without regard to case, across lists', async () => {
    const { api, list } = await withList();
    const other = await api.createList('Home');
    await api.createTask({ listId: list.id, title: 'Buy Stamps' });
    await api.createTask({ listId: other.id, title: 'Call', notes: 'about the stamps' });
    await api.createTask({ listId: other.id, title: 'Unrelated' });

    const found = await api.getTasks({ q: 'stamps' });

    expect(found.items.map((t) => t.title).sort()).toEqual(['Buy Stamps', 'Call']);
  });

  it('hides the tasks of a deleted list and refuses to touch them', async () => {
    const { api, list } = await withList();
    const task = await api.createTask({ listId: list.id, title: 'Water the plants' });

    await api.deleteList(list.id);

    expect((await api.getTasks({ includeCompleted: true })).items).toEqual([]);
    await expect(api.patchTask(task.id, { title: 'Nope' })).rejects.toThrow();
  });

  it('deleting a task removes it from lists and a second delete is harmless', async () => {
    const { api, list } = await withList();
    const task = await api.createTask({ listId: list.id, title: 'Water the plants' });

    await api.deleteTask(task.id);
    await api.deleteTask(task.id);

    expect((await api.getTasks({ listId: list.id })).items).toEqual([]);
  });

  it('deleting something that is already gone leaves everything else alone', async () => {
    const { api, list } = await withList();
    const other = await api.createList('Other list');
    const folder = await api.createFolder('Home');
    const keep = await api.createFolder('Away');
    const task = await api.createTask({ listId: list.id, title: 'Water the plants' });
    const kept = await api.createTask({ listId: list.id, title: 'Feed the cat' });
    const step = await api.createStep(kept.id, 'Open the tin');

    await api.deleteTask(task.id);
    await api.deleteTask(task.id);
    await api.deleteList(other.id);
    await api.deleteList(other.id);
    await api.deleteFolder(folder.id);
    await api.deleteFolder(folder.id);
    await api.deleteStep(step.id);
    await api.deleteStep(step.id);

    expect((await api.getTasks({ listId: list.id })).items.map((t) => t.id)).toEqual([kept.id]);
    expect((await api.getLists()).map((l) => l.id)).toEqual([list.id]);
    expect((await api.getFolders()).map((f) => f.id)).toEqual([keep.id]);
  });

  it('keeps steps in the order they were added, and edits and deletes them', async () => {
    const { api, list, tick } = await withList();
    const task = await api.createTask({ listId: list.id, title: 'Water the plants' });
    const a = await api.createStep(task.id, 'Fetch the can');
    tick();
    const b = await api.createStep(task.id, '  Fill it ');
    expect(b.title).toBe('Fill it');

    await api.patchStep(a.id, { completedAt: '2027-02-01T10:00:00.000Z' });
    await api.patchStep(b.id, { title: 'Fill it halfway' });
    expect((await api.getSteps(task.id)).map((s) => [s.title, s.completedAt !== null])).toEqual([
      ['Fetch the can', true],
      ['Fill it halfway', false],
    ]);

    await api.deleteStep(a.id);
    expect((await api.getSteps(task.id)).map((s) => s.title)).toEqual(['Fill it halfway']);
  });

  it('refuses edits to things that do not exist', async () => {
    const { api } = await withList();
    const missing = guid('99999999', 1);

    await expect(api.patchTask(missing, { title: 'Nope' })).rejects.toThrow();
    await expect(api.patchList(missing, { name: 'Nope' })).rejects.toThrow();
  });
});

describe('the engine API refuses what the Core refuses', () => {
  it('an empty title or name, and a task for a list that is not there', async () => {
    const { api } = await offline();
    const list = await api.createList('Errands');

    await expect(api.createList('   ')).rejects.toThrow();
    await expect(api.createTask({ listId: list.id, title: '   ' })).rejects.toThrow();
    await expect(api.createTask({ listId: guid('99999999', 1), title: 'Lost' })).rejects.toThrow();
    expect((await api.getTasks({})).items).toEqual([]);
  });
});
