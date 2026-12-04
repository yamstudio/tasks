import type {
  CreateTaskRequest,
  FolderDto,
  ListDto,
  PatchFolderRequest,
  PatchListRequest,
  PatchStepRequest,
  PatchTaskRequest,
  StepDto,
  TaskDto,
  TaskPage,
} from './types';

export interface TaskQuery {
  listId?: string;
  includeCompleted?: boolean;
  completedOnly?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

/** What the store needs from the server. The HTTP implementation is `httpApi`; tests use a fake. */
export interface Api {
  getFolders(): Promise<FolderDto[]>;
  createFolder(name: string): Promise<FolderDto>;
  patchFolder(id: string, patch: PatchFolderRequest): Promise<FolderDto>;
  deleteFolder(id: string): Promise<void>;
  getLists(): Promise<ListDto[]>;
  createList(name: string): Promise<ListDto>;
  patchList(id: string, patch: PatchListRequest): Promise<ListDto>;
  deleteList(id: string): Promise<void>;
  getTasks(query: TaskQuery): Promise<TaskPage>;
  createTask(request: CreateTaskRequest): Promise<TaskDto>;
  patchTask(id: string, patch: PatchTaskRequest): Promise<TaskDto>;
  deleteTask(id: string): Promise<void>;
  getSteps(taskId: string): Promise<StepDto[]>;
  createStep(taskId: string, title: string): Promise<StepDto>;
  patchStep(id: string, patch: PatchStepRequest): Promise<StepDto>;
  deleteStep(id: string): Promise<void>;
}
