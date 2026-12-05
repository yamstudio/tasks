import type { Api } from './api';
import { firstList, groupLists } from './folderGroups';
import { describeError, isNotFound } from './httpApi';
import { canMove as canMoveRanked, planMove, planPlace, type Move, type RankChange } from './rank';
import { upsertSorted } from './taskOrder';
import type {
  FolderDto,
  ListDto,
  PatchFolderRequest,
  PatchListRequest,
  PatchStepRequest,
  PatchTaskRequest,
  StepDto,
  TaskDto,
} from './types';

// The app's state and every way it changes. Plain TypeScript with no framework imports: the UI layer only
// subscribes (the Svelte store contract) and calls actions. Online-first: the server is the truth, edits are
// applied locally at once and rolled back with a message if the server refuses them.

export interface CompletedState {
  expanded: boolean;
  loaded: boolean;
  loading: boolean;
  items: TaskDto[];
  hasMore: boolean;
}

export interface AppState {
  folders: FolderDto[];
  lists: ListDto[];
  listsLoaded: boolean;
  selectedListId: string | null;
  /** Non-empty means "search every list"; the list view is then not shown. */
  query: string;
  open: TaskDto[];
  openLoading: boolean;
  completed: CompletedState;
  results: TaskDto[];
  searching: boolean;
  /** The task open in the detail panel. Kept here, not looked up, so it survives leaving every list (completing it). */
  selectedTask: TaskDto | null;
  steps: StepDto[];
  error: string | null;
}

export const OPEN_LIMIT = 5000;
export const COMPLETED_PAGE = 100;
export const SEARCH_LIMIT = 200;

const noCompleted = (): CompletedState => ({
  expanded: false,
  loaded: false,
  loading: false,
  items: [],
  hasMore: false,
});

const initialState = (): AppState => ({
  folders: [],
  lists: [],
  listsLoaded: false,
  selectedListId: null,
  query: '',
  open: [],
  openLoading: false,
  completed: noCompleted(),
  results: [],
  searching: false,
  selectedTask: null,
  steps: [],
  error: null,
});

/** `patch` applied to a task as the server will apply it (titles trimmed, empty notes become null). */
export function applyTaskPatch(task: TaskDto, patch: PatchTaskRequest): TaskDto {
  const next = { ...task };
  if (patch.title != null) next.title = patch.title.trim();
  if (patch.starred != null) next.starred = patch.starred;
  if (patch.listId != null) next.listId = patch.listId;
  if (patch.notes !== undefined) next.notes = patch.notes === '' ? null : patch.notes;
  if (patch.dueDate !== undefined) next.dueDate = patch.dueDate;
  if (patch.completedAt !== undefined) next.completedAt = patch.completedAt;
  return next;
}

const sortedByName = <T extends { name: string; id: string }>(lists: T[]) =>
  [...lists].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

export type Store = ReturnType<typeof createStore>;

export function createStore(api: Api, options: { now?: () => Date } = {}) {
  const now = options.now ?? (() => new Date());
  let state = initialState();
  const listeners = new Set<(state: AppState) => void>();
  // Bumped whenever the visible set of tasks changes source, so a slow response for the old view is ignored.
  let view = 0;
  // Bumped whenever a task is added, changed or removed here, so a load that started before that is known to be old.
  let tasksRev = 0;
  // Bumped by every change to the lists made here, so a list fetch that started earlier cannot overwrite it.
  let listsRev = 0;
  // The list the address bar asked for. If it was not there yet (the first sync was still running), refresh picks it.
  let preferred: string | null = null;
  // Edits to one task run one after another, so the last edit is the last the server sees.
  const chains = new Map<string, Promise<void>>();

  // The groups a folder or a list can be reordered within, in the order the sidebar shows them.
  const folderOrder = () => groupLists(state.folders, state.lists).groups.map((g) => g.folder);
  const listGroupOf = (id: string): ListDto[] | undefined => {
    const { groups, loose } = groupLists(state.folders, state.lists);
    return [...groups.map((g) => g.lists), loose].find((group) => group.some((l) => l.id === id));
  };

  async function writeFolderRanks(changes: RankChange[]) {
    try {
      for (const change of changes) {
        const saved = await api.patchFolder(change.id, { rank: change.rank });
        listsRev++;
        set({ folders: sortedByName(state.folders.map((f) => (f.id === change.id ? saved : f))) });
      }
    } catch (error) {
      fail(error);
    }
  }

  /** Writes the new keys, one edit per list; `moved` also puts that list in its new folder, in its own edit. */
  async function writeListChanges(changes: RankChange[], moved?: { id: string; folderId: string | null }) {
    const edits = new Map<string, PatchListRequest>(changes.map((c) => [c.id, { rank: c.rank }]));
    if (moved) edits.set(moved.id, { ...edits.get(moved.id), folderId: moved.folderId });
    try {
      for (const [id, patch] of edits) {
        const saved = await api.patchList(id, patch);
        listsRev++;
        set({ lists: sortedByName(state.lists.map((l) => (l.id === id ? saved : l))) });
      }
    } catch (error) {
      fail(error);
    }
  }

  function set(change: Partial<AppState>) {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener(state);
  }

  const fail = (error: unknown) => set({ error: describeError(error) });

  const findTask = (id: string): TaskDto | undefined =>
    state.open.find((t) => t.id === id) ??
    state.completed.items.find((t) => t.id === id) ??
    state.results.find((t) => t.id === id) ??
    (state.selectedTask?.id === id ? state.selectedTask : undefined);

  // Tasks the person deleted whose request has not finished: an edit that fails must not bring them back.
  const deleting = new Set<string>();

  /** Puts `task` where it belongs in the current view (or removes it if it no longer belongs). */
  function place(task: TaskDto): Partial<AppState> {
    tasksRev++;
    const inSearch = state.query !== '';
    const selected = state.selectedTask?.id === task.id ? { selectedTask: task } : {};
    const withoutIt = {
      ...selected,
      open: state.open.filter((t) => t.id !== task.id),
      completed: { ...state.completed, items: state.completed.items.filter((t) => t.id !== task.id) },
      results: state.results.filter((t) => t.id !== task.id),
    };
    if (inSearch) {
      const wasShown = state.results.some((t) => t.id === task.id);
      return { ...withoutIt, results: wasShown ? upsertSorted(state.results, task) : withoutIt.results };
    }
    if (task.listId !== state.selectedListId) return withoutIt;
    if (task.completedAt === null) return { ...withoutIt, open: upsertSorted(state.open, task) };
    return state.completed.loaded
      ? {
          ...withoutIt,
          completed: { ...withoutIt.completed, items: upsertSorted(state.completed.items, task) },
        }
      : withoutIt;
  }

  const remove = (id: string): Partial<AppState> => {
    tasksRev++;
    return {
      open: state.open.filter((t) => t.id !== id),
      completed: { ...state.completed, items: state.completed.items.filter((t) => t.id !== id) },
      results: state.results.filter((t) => t.id !== id),
      ...(state.selectedTask?.id === id ? { selectedTask: null, steps: [] } : {}),
    };
  };

  /**
   * Runs a load of tasks and returns its answer, unless the view moved on (then nothing). If a task was changed here
   * while the load was in flight, the answer predates that change, so it is asked for again (a few times at most).
   */
  async function loadSettled<T>(token: number, load: () => Promise<T>): Promise<T | undefined> {
    for (let attempt = 0; ; attempt++) {
      const rev = tasksRev;
      const answer = await load();
      if (token !== view) return undefined;
      if (rev === tasksRev || attempt >= 2) return answer;
    }
  }

  async function loadOpen(listId: string, token: number) {
    try {
      const page = await loadSettled(token, () => api.getTasks({ listId, limit: OPEN_LIMIT }));
      if (page) set({ open: page.items, openLoading: false });
    } catch (error) {
      if (token === view) {
        set({ openLoading: false });
        fail(error);
      }
    }
  }

  async function selectList(id: string) {
    const token = ++view;
    set({
      selectedListId: id,
      query: '',
      open: [],
      openLoading: true,
      completed: noCompleted(),
      results: [],
      searching: false,
      selectedTask: null,
      steps: [],
    });
    await loadOpen(id, token);
  }

  async function loadCompleted(more: boolean) {
    const listId = state.selectedListId;
    if (listId === null || state.completed.loading) return;
    const token = view;
    set({ completed: { ...state.completed, expanded: true, loading: true } });
    try {
      const ask = () =>
        api.getTasks({
          listId,
          completedOnly: true,
          limit: COMPLETED_PAGE,
          offset: more ? state.completed.items.length : 0,
        });
      // The first page is asked for again if a task changed meanwhile; a "more" page continues from what is shown.
      const page = more ? await ask() : await loadSettled(token, ask);
      if (!page || token !== view) return;
      // Completing or reopening tasks while paging can shift pages, so a task may arrive twice: keep one copy.
      const known = new Set(more ? state.completed.items.map((t) => t.id) : []);
      const fresh = page.items.filter((t) => !known.has(t.id));
      set({
        completed: {
          expanded: true,
          loaded: true,
          loading: false,
          hasMore: page.hasMore,
          items: more ? [...state.completed.items, ...fresh] : fresh,
        },
      });
    } catch (error) {
      if (token === view) {
        set({ completed: { ...state.completed, loading: false } });
        fail(error);
      }
    }
  }

  function enqueue(id: string, work: () => Promise<void>): Promise<void> {
    const next = (chains.get(id) ?? Promise.resolve()).then(work);
    const tail = next.catch(() => undefined);
    chains.set(id, tail);
    void tail.then(() => {
      if (chains.get(id) === tail) chains.delete(id);
    });
    return next;
  }

  async function updateTask(id: string, patch: PatchTaskRequest) {
    const before = findTask(id);
    if (!before) return;
    set(place(applyTaskPatch(before, patch)));
    await enqueue(id, async () => {
      try {
        set(place(await api.patchTask(id, patch)));
      } catch (error) {
        // Put back what the screen showed before this edit; anything queued behind it will do the same.
        if (!deleting.has(id)) set(place(before));
        fail(error);
      }
    });
  }

  async function loadSteps(taskId: string) {
    try {
      const steps = await api.getSteps(taskId);
      if (state.selectedTask?.id === taskId) set({ steps });
    } catch (error) {
      if (state.selectedTask?.id === taskId) fail(error);
    }
  }

  /**
   * Re-reads what is on screen after the data changed underneath (the sync brought changes from another device),
   * keeping the selected list, the open details and the expanded completed fold. Nothing is cleared while it loads.
   */
  async function refresh() {
    const token = view;
    const rev = listsRev;
    try {
      const [fetched, fetchedFolders] = await Promise.all([api.getLists(), api.getFolders()]);
      if (token !== view) return;
      if (rev === listsRev) {
        set({ lists: sortedByName(fetched), folders: sortedByName(fetchedFolders), listsLoaded: true });
      }
      if (state.selectedListId === null && state.query === '') {
        // Nothing was open because there was nothing to open yet: open the list the address bar asked for, or the first.
        const pick = state.lists.find((l) => l.id === preferred) ?? firstList(state.folders, state.lists);
        if (pick) await selectList(pick.id);
        return;
      }
      const listId = state.selectedListId;
      if (listId !== null && !state.lists.some((l) => l.id === listId)) {
        // The list was deleted elsewhere: move to another one rather than show a list that no longer exists.
        const next = firstList(state.folders, state.lists);
        if (next) await selectList(next.id);
        else
          set({
            selectedListId: null,
            open: [],
            completed: noCompleted(),
            results: [],
            selectedTask: null,
            steps: [],
          });
        return;
      }
      if (state.query !== '') {
        const found = await api.getTasks({ q: state.query, includeCompleted: true, limit: SEARCH_LIMIT });
        if (token === view) set({ results: found.items });
      } else if (listId !== null) {
        const open = await loadSettled(token, () => api.getTasks({ listId, limit: OPEN_LIMIT }));
        if (open) set({ open: open.items });
        if (token === view && state.completed.loaded) {
          const shown = Math.max(COMPLETED_PAGE, state.completed.items.length);
          const done = await api.getTasks({ listId, completedOnly: true, limit: shown });
          if (token === view)
            set({ completed: { ...state.completed, items: done.items, hasMore: done.hasMore } });
        }
      }
      await refreshSelected(token);
    } catch (error) {
      if (token === view) fail(error);
    }
  }

  /** Brings the open details panel up to date: the task as the lists now show it, and its steps. */
  async function refreshSelected(token: number) {
    const shown = state.selectedTask;
    if (!shown || token !== view) return;
    const fresh = [...state.open, ...state.completed.items, ...state.results].find((t) => t.id === shown.id);
    if (fresh) set({ selectedTask: fresh });
    try {
      const steps = await api.getSteps(shown.id);
      if (token === view && state.selectedTask?.id === shown.id) set({ steps });
    } catch (error) {
      // Not found means the task was deleted elsewhere: close its details. Any other failure leaves the panel as it is.
      if (isNotFound(error) && token === view && state.selectedTask?.id === shown.id) {
        set({ selectedTask: null, steps: [] });
      }
    }
  }

  return {
    getState: () => state,

    /** The Svelte store contract: calls `run` now and after every change. */
    subscribe(run: (state: AppState) => void): () => void {
      listeners.add(run);
      run(state);
      return () => {
        listeners.delete(run);
      };
    },

    async init(preferredListId: string | null = null) {
      preferred = preferredListId;
      const rev = listsRev;
      const openBefore = state.selectedListId;
      try {
        const [fetchedLists, fetchedFolders] = await Promise.all([api.getLists(), api.getFolders()]);
        // If the person changed the lists while this was in flight, what they did is newer than what arrived.
        const fresh = rev === listsRev;
        const lists = fresh ? sortedByName(fetchedLists) : state.lists;
        const folders = fresh ? sortedByName(fetchedFolders) : state.folders;
        set({ lists, folders, listsLoaded: true });
        if (state.selectedListId !== openBefore) return; // they opened a list meanwhile; keep theirs
        const pick = lists.find((l) => l.id === preferredListId) ?? firstList(folders, lists);
        if (pick) await selectList(pick.id);
      } catch (error) {
        fail(error);
      }
    },

    selectList,

    refresh,

    async setQuery(text: string) {
      const query = text.trim();
      if (query === '') {
        if (state.query !== '' && state.selectedListId !== null) await selectList(state.selectedListId);
        else set({ query: '', results: [], searching: false });
        return;
      }
      const token = ++view;
      set({ query, searching: true, selectedTask: null, steps: [] });
      try {
        const page = await api.getTasks({ q: query, includeCompleted: true, limit: SEARCH_LIMIT });
        if (token === view) set({ results: page.items, searching: false });
      } catch (error) {
        if (token === view) {
          set({ searching: false });
          fail(error);
        }
      }
    },

    async addTask(title: string) {
      const listId = state.selectedListId;
      const text = title.trim();
      if (!text || listId === null || state.query !== '') return;
      try {
        set(place(await api.createTask({ listId, title: text })));
      } catch (error) {
        fail(error);
      }
    },

    updateTask,
    toggleDone: (id: string) => {
      const task = findTask(id);
      return task
        ? updateTask(id, { completedAt: task.completedAt === null ? now().toISOString() : null })
        : Promise.resolve();
    },
    toggleStar: (id: string) => {
      const task = findTask(id);
      return task ? updateTask(id, { starred: !task.starred }) : Promise.resolve();
    },

    async deleteTask(id: string) {
      const before = findTask(id);
      if (!before) return;
      const wasSelected = state.selectedTask?.id === id;
      deleting.add(id);
      set(remove(id));
      await enqueue(id, async () => {
        try {
          await api.deleteTask(id);
          deleting.delete(id);
        } catch (error) {
          deleting.delete(id);
          set({ ...place(before), ...(wasSelected ? { selectedTask: before } : {}) });
          fail(error);
        }
      });
    },

    setCompletedExpanded(expanded: boolean) {
      if (!expanded) set({ completed: { ...state.completed, expanded: false } });
      else if (state.completed.loaded) set({ completed: { ...state.completed, expanded: true } });
      else void loadCompleted(false);
    },
    loadMoreCompleted: () => loadCompleted(true),

    async selectTask(id: string | null) {
      set({ selectedTask: id === null ? null : (findTask(id) ?? null), steps: [] });
      if (id !== null) await loadSteps(id);
    },

    async addStep(title: string) {
      const taskId = state.selectedTask?.id ?? null;
      const text = title.trim();
      if (!text || taskId === null) return;
      try {
        const step = await api.createStep(taskId, text);
        if (state.selectedTask?.id === taskId) set({ steps: [...state.steps, step] });
      } catch (error) {
        fail(error);
      }
    },

    async updateStep(id: string, patch: PatchStepRequest) {
      const before = state.steps.find((s) => s.id === id);
      if (!before) return;
      const mirror = (s: StepDto): StepDto => ({
        ...s,
        ...(patch.title != null ? { title: patch.title.trim() } : {}),
        ...(patch.completedAt !== undefined ? { completedAt: patch.completedAt } : {}),
      });
      set({ steps: state.steps.map((s) => (s.id === id ? mirror(s) : s)) });
      await enqueue(id, async () => {
        try {
          const saved = await api.patchStep(id, patch);
          set({ steps: state.steps.map((s) => (s.id === id ? saved : s)) });
        } catch (error) {
          set({ steps: state.steps.map((s) => (s.id === id ? before : s)) });
          fail(error);
        }
      });
    },

    async deleteStep(id: string) {
      const before = state.steps;
      set({ steps: before.filter((s) => s.id !== id) });
      await enqueue(id, async () => {
        try {
          await api.deleteStep(id);
        } catch (error) {
          set({ steps: before });
          fail(error);
        }
      });
    },

    async createList(name: string) {
      const text = name.trim();
      if (!text) return;
      try {
        const list = await api.createList(text);
        listsRev++;
        set({ lists: sortedByName([...state.lists, list]) });
        await selectList(list.id);
      } catch (error) {
        fail(error);
      }
    },

    async renameList(id: string, name: string) {
      const patch: PatchListRequest = { name };
      try {
        const saved = await api.patchList(id, patch);
        listsRev++;
        set({ lists: sortedByName(state.lists.map((l) => (l.id === id ? saved : l))) });
      } catch (error) {
        fail(error);
      }
    },

    /**
     * Puts a list in a folder, or (with null) takes it out of its folder. It lands last there: its old place among
     * the lists of another folder means nothing, so its key is dropped and it sorts after the ones placed by hand.
     */
    async moveList(id: string, folderId: string | null) {
      const current = state.lists.find((l) => l.id === id);
      const patch: PatchListRequest = current?.rank != null ? { folderId, rank: null } : { folderId };
      try {
        const saved = await api.patchList(id, patch);
        listsRev++;
        set({ lists: sortedByName(state.lists.map((l) => (l.id === id ? saved : l))) });
      } catch (error) {
        fail(error);
      }
    },

    /** Whether the folder can move that way (false at the edge of its group), so a menu can leave the choice out. */
    canMoveFolder: (id: string, move: Move) => canMoveRanked(folderOrder(), id, move),
    canMoveList: (id: string, move: Move) => canMoveRanked(listGroupOf(id) ?? [], id, move),

    /** Moves a folder up, down, to the top or to the bottom among the folders. */
    async moveFolderTo(id: string, move: Move) {
      await writeFolderRanks(planMove(folderOrder(), id, move));
    },

    /** Moves a list up, down, to the top or to the bottom among the lists in the same folder (or outside any). */
    async moveListTo(id: string, move: Move) {
      await writeListChanges(planMove(listGroupOf(id) ?? [], id, move));
    },

    /** Puts a folder at `index` among the folders (what dropping it there means). */
    async placeFolder(id: string, index: number) {
      const folder = state.folders.find((f) => f.id === id);
      if (folder) await writeFolderRanks(planPlace(folderOrder(), folder, index));
    },

    /**
     * Puts a list at `index` among the lists of `folderId` (null: outside any folder). Dropping it where it already
     * is does nothing; dropping it into another folder changes its folder and its place in one edit.
     */
    async placeList(id: string, folderId: string | null, index: number) {
      const list = state.lists.find((l) => l.id === id);
      if (!list) return;
      const current = state.folders.some((f) => f.id === list.folderId) ? list.folderId : null;
      const { groups, loose } = groupLists(state.folders, state.lists);
      const destination =
        folderId === null ? loose : (groups.find((g) => g.folder.id === folderId)?.lists ?? []);
      await writeListChanges(
        planPlace(destination, list, index),
        current === folderId ? undefined : { id, folderId },
      );
    },

    async createFolder(name: string) {
      const text = name.trim();
      if (!text) return;
      try {
        const folder = await api.createFolder(text);
        listsRev++;
        set({ folders: sortedByName([...state.folders, folder]) });
      } catch (error) {
        fail(error);
      }
    },

    async renameFolder(id: string, name: string) {
      const patch: PatchFolderRequest = { name };
      try {
        const saved = await api.patchFolder(id, patch);
        listsRev++;
        set({ folders: sortedByName(state.folders.map((f) => (f.id === id ? saved : f))) });
      } catch (error) {
        fail(error);
      }
    },

    /** Deletes the folder only. Its lists stay, with their tasks, and show up outside any folder. */
    async deleteFolder(id: string) {
      try {
        await api.deleteFolder(id);
      } catch (error) {
        fail(error);
        return;
      }
      listsRev++;
      set({ folders: state.folders.filter((f) => f.id !== id) });
    },

    async deleteList(id: string) {
      try {
        await api.deleteList(id);
      } catch (error) {
        fail(error);
        return;
      }
      const lists = state.lists.filter((l) => l.id !== id);
      listsRev++;
      set({ lists });
      if (state.selectedListId !== id) return;
      const next = firstList(state.folders, lists);
      if (next) await selectList(next.id);
      else {
        view++;
        set({ selectedListId: null, open: [], completed: noCompleted(), selectedTask: null, steps: [] });
      }
    },

    dismissError: () => set({ error: null }),
  };
}
