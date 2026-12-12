import type { FolderDto, ListDto, PatchTaskRequest, StepDto, TaskDto } from './types';

// The shape of the app's state and the pure helpers around it (no behaviour; see store.ts).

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

export const noCompleted = (): CompletedState => ({
  expanded: false,
  loaded: false,
  loading: false,
  items: [],
  hasMore: false,
});

export const initialState = (): AppState => ({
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
  if (patch.rank !== undefined) next.rank = patch.rank;
  return next;
}

export const sortedByName = <T extends { name: string; id: string }>(lists: T[]) =>
  [...lists].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
