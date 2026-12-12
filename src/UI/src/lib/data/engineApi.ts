import type { Engine } from '../sync/engine';
import type { Fields, WireState, WireValue } from '../sync/wire';
import type { Api, TaskQuery } from './api';
import { compareInList, compareTasks } from './taskOrder';
import type { FolderDto, ListDto, PatchStepRequest, PatchTaskRequest, StepDto, TaskDto } from './types';

/** An edit for something that is not (or no longer) there; the offline twin of the server's 404. */
export class NotFoundError extends Error {
  constructor() {
    super('That item no longer exists.');
    this.name = 'NotFoundError';
  }
}

const DEFAULT_LIMIT = 500;

// ----- wire values <-> DTO values. The Core's instants have seven fractional digits; browsers and the REST API use three.

const text = (v: string): WireValue => ({ t: 'text', v });
const nothing: WireValue = { t: 'null' };

function toWireInstant(value: string | null | undefined): WireValue {
  if (value === null || value === undefined) return nothing;
  return { t: 'instant', v: new Date(value).toISOString().replace(/\.(\d{3})Z$/, '.$10000Z') };
}

const fromInstant = (value: WireValue | undefined): string | null =>
  value?.t === 'instant' ? value.v.replace(/(\.\d{3})\d*Z$/, '$1Z') : null;

const fromText = (value: WireValue | undefined): string | null => (value?.t === 'text' ? value.v : null);

const instant = (s: string) => s.replace(/(\.\d{3})\d*Z$/, '$1Z');

function toFolder(state: WireState): FolderDto {
  return {
    id: state.id,
    name: fromText(state.fields.Name) ?? '',
    rank: fromText(state.fields.Rank),
    createdAt: instant(state.createdAt),
    updatedAt: instant(state.updatedAt),
  };
}

function toList(state: WireState): ListDto {
  return {
    id: state.id,
    name: fromText(state.fields.Name) ?? '',
    folderId: state.fields.FolderId?.t === 'id' ? state.fields.FolderId.v : null,
    rank: fromText(state.fields.Rank),
    createdAt: instant(state.createdAt),
    updatedAt: instant(state.updatedAt),
  };
}

function toTask(state: WireState): TaskDto {
  const f = state.fields;
  return {
    id: state.id,
    listId: f.ListId?.t === 'id' ? f.ListId.v : '',
    title: fromText(f.Title) ?? '',
    notes: fromText(f.Notes),
    dueDate: f.DueDate?.t === 'date' ? f.DueDate.v : null,
    starred: f.Starred?.t === 'flag' ? f.Starred.v : false,
    completedAt: fromInstant(f.CompletedAt),
    rank: fromText(f.Rank),
    createdAt: instant(state.createdAt),
    updatedAt: instant(state.updatedAt),
  };
}

function toStep(state: WireState): StepDto {
  return {
    id: state.id,
    taskId: state.fields.TaskId?.t === 'id' ? state.fields.TaskId.v : '',
    title: fromText(state.fields.Title) ?? '',
    completedAt: fromInstant(state.fields.CompletedAt),
    createdAt: instant(state.createdAt),
    updatedAt: instant(state.updatedAt),
  };
}

/**
 * The store's `Api`, answered from the local replica and written through the sync engine, so every call works with
 * no network and returns at once; the engine sends the changes when it can. The rules (trimming, validation, deletes
 * hiding children) are the Core's, applied by the engine; this file only translates shapes.
 */
export function createEngineApi(engine: Engine, newId: () => string): Api {
  /** Throws the Core's refusal as an error the store can show. */
  function must(result: ReturnType<Engine['create']>): void {
    if (!result.ok) throw new Error(result.detail || result.reason);
  }

  /** The entity, or NotFound when it is missing, deleted, or hidden by a deleted parent. */
  function liveTask(id: string): WireState {
    const task = engine.get(id);
    const list = task?.fields.ListId?.t === 'id' ? engine.get(task.fields.ListId.v) : undefined;
    if (!task || task.kind !== 'Task' || task.deleted || !list || list.deleted) throw new NotFoundError();
    return task;
  }

  function liveStep(id: string): WireState {
    const step = engine.get(id);
    if (!step || step.kind !== 'Step' || step.deleted) throw new NotFoundError();
    liveTask(step.fields.TaskId?.t === 'id' ? step.fields.TaskId.v : '');
    return step;
  }

  function visibleTasks(): TaskDto[] {
    const live = new Set(engine.all('List').map((l) => l.id));
    return engine
      .all('Task')
      .filter((t) => t.fields.ListId?.t === 'id' && live.has(t.fields.ListId.v))
      .map(toTask);
  }

  function taskFields(patch: PatchTaskRequest): Fields {
    const fields: Fields = {};
    if (patch.listId != null) fields.ListId = { t: 'id', v: patch.listId };
    if (patch.title != null) fields.Title = text(patch.title);
    if (patch.notes !== undefined) fields.Notes = patch.notes === null ? nothing : text(patch.notes);
    if (patch.dueDate !== undefined)
      fields.DueDate = patch.dueDate === null ? nothing : { t: 'date', v: patch.dueDate };
    if (patch.starred != null) fields.Starred = { t: 'flag', v: patch.starred };
    if (patch.completedAt !== undefined) fields.CompletedAt = toWireInstant(patch.completedAt);
    if (patch.rank !== undefined) fields.Rank = patch.rank === null ? nothing : text(patch.rank);
    return fields;
  }

  /** Every call returns a promise, so a refusal is a rejection (never a throw the caller's `.catch` would miss). */
  function run<T>(fn: () => T): Promise<T> {
    try {
      return Promise.resolve(fn());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  const read = <T>(id: string, convert: (s: WireState) => T): T => convert(engine.get(id)!);

  /** A folder that is there and not deleted, or the refusal the server gives for a list pointing at nothing. */
  function mustBeLiveFolder(id: string): void {
    const folder = engine.get(id);
    if (!folder || folder.kind !== 'Folder' || folder.deleted) throw new Error('The folder does not exist.');
  }

  return {
    getFolders: () => run(() => engine.all('Folder').map(toFolder)),

    createFolder: (name) =>
      run(() => {
        const id = newId();
        must(engine.create('Folder', id, { Name: text(name) }));
        return read(id, toFolder);
      }),

    patchFolder: (id, patch) =>
      run(() => {
        const folder = engine.get(id);
        if (!folder || folder.kind !== 'Folder' || folder.deleted) throw new NotFoundError();
        const fields: Fields = {};
        if (patch.name != null) fields.Name = text(patch.name);
        if (patch.rank !== undefined) fields.Rank = patch.rank === null ? nothing : text(patch.rank);
        if (Object.keys(fields).length > 0) must(engine.patch('Folder', id, fields));
        return read(id, toFolder);
      }),

    // Only the folder is tombstoned: its lists keep their (now stale) folder id and read as unfoldered.
    deleteFolder: (id) =>
      run(() => {
        const folder = engine.get(id);
        if (folder && !folder.deleted) must(engine.remove('Folder', id));
      }),

    getLists: () => run(() => engine.all('List').map(toList)),

    createList: (name) =>
      run(() => {
        const id = newId();
        must(engine.create('List', id, { Name: text(name) }));
        return read(id, toList);
      }),

    patchList: (id, patch) =>
      run(() => {
        const list = engine.get(id);
        if (!list || list.kind !== 'List' || list.deleted) throw new NotFoundError();
        const fields: Fields = {};
        if (patch.name != null) fields.Name = text(patch.name);
        if (patch.folderId !== undefined) {
          if (patch.folderId !== null) mustBeLiveFolder(patch.folderId);
          fields.FolderId = patch.folderId === null ? nothing : { t: 'id', v: patch.folderId };
        }
        if (patch.rank !== undefined) fields.Rank = patch.rank === null ? nothing : text(patch.rank);
        must(engine.patch('List', id, fields));
        return read(id, toList);
      }),

    deleteList: (id) =>
      run(() => {
        const list = engine.get(id);
        if (list && !list.deleted) must(engine.remove('List', id));
      }),

    getTasks: (query: TaskQuery) =>
      run(() => {
        let rows = visibleTasks();
        if (query.listId) rows = rows.filter((t) => t.listId === query.listId);
        if (query.completedOnly) rows = rows.filter((t) => t.completedAt !== null);
        else if (!query.includeCompleted) rows = rows.filter((t) => t.completedAt === null);
        const needle = query.q?.trim().toLowerCase();
        if (needle) {
          rows = rows.filter(
            (t) => t.title.toLowerCase().includes(needle) || (t.notes ?? '').toLowerCase().includes(needle),
          );
        }
        rows.sort(query.listId && !needle ? compareInList : compareTasks);
        const offset = Math.max(query.offset ?? 0, 0);
        const limit = Math.max(query.limit ?? DEFAULT_LIMIT, 1);
        return { items: rows.slice(offset, offset + limit), hasMore: rows.length > offset + limit };
      }),

    createTask: (request) =>
      run(() => {
        const id = newId();
        const fields: Fields = { ListId: { t: 'id', v: request.listId }, Title: text(request.title) };
        if (request.notes != null) fields.Notes = text(request.notes);
        if (request.dueDate != null) fields.DueDate = { t: 'date', v: request.dueDate };
        if (request.starred != null) fields.Starred = { t: 'flag', v: request.starred };
        must(engine.create('Task', id, fields));
        return read(id, toTask);
      }),

    patchTask: (id, patch) =>
      run(() => {
        liveTask(id);
        must(engine.patch('Task', id, taskFields(patch)));
        return read(id, toTask);
      }),

    deleteTask: (id) =>
      run(() => {
        const task = engine.get(id);
        if (task && !task.deleted) must(engine.remove('Task', id));
      }),

    getSteps: (taskId) =>
      run(() => {
        liveTask(taskId);
        return engine
          .all('Step')
          .filter((s) => s.fields.TaskId?.t === 'id' && s.fields.TaskId.v === taskId)
          .map(toStep)
          .sort((a, b) =>
            a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1,
          );
      }),

    createStep: (taskId, title) =>
      run(() => {
        liveTask(taskId);
        const id = newId();
        must(engine.create('Step', id, { TaskId: { t: 'id', v: taskId }, Title: text(title) }));
        return read(id, toStep);
      }),

    patchStep: (id, patch: PatchStepRequest) =>
      run(() => {
        liveStep(id);
        const fields: Fields = {};
        if (patch.title != null) fields.Title = text(patch.title);
        if (patch.completedAt !== undefined) fields.CompletedAt = toWireInstant(patch.completedAt);
        must(engine.patch('Step', id, fields));
        return read(id, toStep);
      }),

    deleteStep: (id) =>
      run(() => {
        const step = engine.get(id);
        if (step && !step.deleted) must(engine.remove('Step', id));
      }),
  };
}
