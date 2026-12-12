import type { Api, TaskQuery } from './api';
import { compareInList, compareTasks } from './taskOrder';
import type { FolderDto, ListDto, StepDto, TaskDto } from './types';

/**
 * An in-memory server for tests, behaving like the real API (ordering, paging, the completed filter, titles
 * trimmed). `failNext` makes the next call to a method reject; `hold` makes a method wait until released.
 */
/** Removes the item with this id if it is there; a missing id must change nothing (`splice(-1, 1)` would drop the last item). */
function removeById<T extends { id: string }>(items: T[], id: string) {
  const index = items.findIndex((item) => item.id === id);
  if (index >= 0) items.splice(index, 1);
}

export function createFakeApi() {
  let n = 0;
  const id = () => `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  const clock = () => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
  const folders: FolderDto[] = [];
  const lists: ListDto[] = [];
  const tasks: TaskDto[] = [];
  const steps: StepDto[] = [];
  const failures = new Map<string, Error>();
  const holds = new Map<string, Promise<void>>();
  const calls: string[] = [];
  // Like the server: an edit to something missing, or to a task whose list is gone, is "not found".
  const notFound = () => Object.assign(new Error('That item no longer exists.'), { name: 'NotFoundError' });
  const liveTask = (taskId: string) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task || !lists.some((l) => l.id === task.listId)) throw notFound();
    return task;
  };

  async function enter(method: string) {
    calls.push(method);
    const hold = holds.get(method);
    if (hold) await hold;
    const failure = failures.get(method);
    if (failure) {
      failures.delete(method);
      throw failure;
    }
  }

  const liveFolder = (folderId: string) => {
    if (!folders.some((f) => f.id === folderId)) throw new Error('The folder does not exist.');
  };

  const api: Api = {
    async getFolders() {
      const snapshot = folders.map((f) => ({ ...f }));
      await enter('getFolders');
      return snapshot;
    },
    async createFolder(name) {
      await enter('createFolder');
      if (name.trim() === '') throw new Error('Name must be 1 to 200 characters.');
      const folder = { id: id(), name: name.trim(), rank: null, createdAt: clock(), updatedAt: clock() };
      folders.push(folder);
      return { ...folder };
    },
    async patchFolder(folderId, patch) {
      await enter('patchFolder');
      const folder = folders.find((f) => f.id === folderId);
      if (!folder) throw notFound();
      if (patch.name != null) folder.name = patch.name.trim();
      if (patch.rank !== undefined) folder.rank = patch.rank;
      return { ...folder };
    },
    async deleteFolder(folderId) {
      await enter('deleteFolder');
      // Like the server: the folder is gone, its lists keep the stale id.
      removeById(folders, folderId);
    },
    async getLists() {
      const snapshot = lists.map((l) => ({ ...l })); // the server answers at once; only the response is slow
      await enter('getLists');
      return snapshot;
    },
    async createList(name) {
      await enter('createList');
      const list = {
        id: id(),
        name: name.trim(),
        folderId: null,
        rank: null,
        createdAt: clock(),
        updatedAt: clock(),
      };
      lists.push(list);
      return { ...list };
    },
    async patchList(listId, patch) {
      await enter('patchList');
      const list = lists.find((l) => l.id === listId);
      if (!list) throw notFound();
      if (patch.name != null) list.name = patch.name.trim();
      if (patch.folderId !== undefined) {
        if (patch.folderId !== null) liveFolder(patch.folderId);
        list.folderId = patch.folderId;
      }
      if (patch.rank !== undefined) list.rank = patch.rank;
      return { ...list };
    },
    async deleteList(listId) {
      await enter('deleteList');
      removeById(lists, listId);
    },
    async getTasks(query: TaskQuery) {
      const result = (() => {
        let rows = tasks.filter((t) => lists.some((l) => l.id === t.listId));
        if (query.listId) rows = rows.filter((t) => t.listId === query.listId);
        if (query.completedOnly) rows = rows.filter((t) => t.completedAt !== null);
        else if (!query.includeCompleted) rows = rows.filter((t) => t.completedAt === null);
        if (query.q) {
          const needle = query.q.trim().toLowerCase();
          rows = rows.filter(
            (t) => t.title.toLowerCase().includes(needle) || (t.notes ?? '').toLowerCase().includes(needle),
          );
        }
        rows = [...rows].sort(query.listId && !query.q?.trim() ? compareInList : compareTasks);
        const offset = query.offset ?? 0;
        const limit = query.limit ?? 500;
        const page = rows.slice(offset, offset + limit + 1);
        return { items: page.slice(0, limit).map((t) => ({ ...t })), hasMore: page.length > limit };
      })();
      await enter('getTasks');
      return result;
    },
    async createTask(request) {
      await enter('createTask');
      const stamp = clock();
      const task: TaskDto = {
        id: id(),
        listId: request.listId,
        title: request.title.trim(),
        notes: request.notes ?? null,
        dueDate: request.dueDate ?? null,
        starred: request.starred ?? false,
        completedAt: null,
        rank: null,
        createdAt: stamp,
        updatedAt: stamp,
      };
      tasks.push(task);
      return { ...task };
    },
    async patchTask(taskId, patch) {
      await enter('patchTask');
      const task = liveTask(taskId);
      if (patch.title != null) task.title = patch.title.trim();
      if (patch.starred != null) task.starred = patch.starred;
      if (patch.listId != null) task.listId = patch.listId;
      if (patch.notes !== undefined) task.notes = patch.notes === '' ? null : patch.notes;
      if (patch.dueDate !== undefined) task.dueDate = patch.dueDate;
      if (patch.completedAt !== undefined) task.completedAt = patch.completedAt;
      if (patch.rank !== undefined) task.rank = patch.rank;
      task.updatedAt = clock();
      return { ...task };
    },
    async deleteTask(taskId) {
      await enter('deleteTask');
      removeById(tasks, taskId);
    },
    async getSteps(taskId) {
      await enter('getSteps');
      liveTask(taskId);
      return steps.filter((s) => s.taskId === taskId).map((s) => ({ ...s }));
    },
    async createStep(taskId, title) {
      await enter('createStep');
      const step: StepDto = {
        id: id(),
        taskId,
        title: title.trim(),
        completedAt: null,
        createdAt: clock(),
        updatedAt: clock(),
      };
      steps.push(step);
      return { ...step };
    },
    async patchStep(stepId, patch) {
      await enter('patchStep');
      const step = steps.find((s) => s.id === stepId)!;
      if (patch.title != null) step.title = patch.title.trim();
      if (patch.completedAt !== undefined) step.completedAt = patch.completedAt;
      return { ...step };
    },
    async deleteStep(stepId) {
      await enter('deleteStep');
      removeById(steps, stepId);
    },
  };

  return {
    api,
    calls,
    /** Seeds a folder directly, as if it already existed on the server. */
    seedFolder(name: string, rank: string | null = null): FolderDto {
      const folder = { id: id(), name, rank, createdAt: clock(), updatedAt: clock() };
      folders.push(folder);
      return folder;
    },
    /** Seeds a list directly, as if it already existed on the server. */
    seedList(name: string, folderId: string | null = null, rank: string | null = null): ListDto {
      const list = { id: id(), name, folderId, rank, createdAt: clock(), updatedAt: clock() };
      lists.push(list);
      return list;
    },
    seedTask(listId: string, title: string, extra: Partial<TaskDto> = {}): TaskDto {
      const stamp = clock();
      const task: TaskDto = {
        id: id(),
        listId,
        title,
        notes: null,
        dueDate: null,
        starred: false,
        completedAt: null,
        rank: null,
        createdAt: stamp,
        updatedAt: stamp,
        ...extra,
      };
      tasks.push(task);
      return task;
    },
    /** Removes things directly, as if another device had deleted them. */
    removeTask(taskId: string) {
      removeById(tasks, taskId);
    },
    removeFolder(folderId: string) {
      removeById(folders, folderId);
    },
    removeList(listId: string) {
      removeById(lists, listId);
    },
    failNext(method: string, error: Error = new Error('boom')) {
      failures.set(method, error);
    },
    hold(method: string): () => void {
      let release!: () => void;
      holds.set(method, new Promise<void>((resolve) => (release = resolve)));
      return () => {
        holds.delete(method);
        release();
      };
    },
    serverTask: (taskId: string) => tasks.find((t) => t.id === taskId),
  };
}
