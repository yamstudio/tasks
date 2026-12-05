import { HttpError } from '@oazapfts/runtime';

import * as gen from '../api/generated';
import type { Api } from './api';

// The generated client defaults to the spec's server URL; the app talks to its own origin (Vite proxies /api in dev).
gen.defaults.baseUrl = '';

export const httpApi: Api = {
  getFolders: () => gen.getFolders(),
  createFolder: (name) => gen.createFolder({ name }),
  patchFolder: (id, patch) => gen.patchFolder(id, patch),
  deleteFolder: async (id) => {
    await gen.deleteFolder(id);
  },
  getLists: () => gen.getLists(),
  createList: (name) => gen.createList({ name }),
  patchList: (id, patch) => gen.patchList(id, patch),
  deleteList: async (id) => {
    await gen.deleteList(id);
  },
  getTasks: (query) => gen.getTasks(query),
  createTask: (request) => gen.createTask(request),
  patchTask: (id, patch) => gen.patchTask(id, patch),
  deleteTask: async (id) => {
    await gen.deleteTask(id);
  },
  getSteps: (taskId) => gen.getSteps(taskId),
  createStep: (taskId, title) => gen.createStep(taskId, { title }),
  patchStep: (id, patch) => gen.patchStep(id, patch),
  deleteStep: async (id) => {
    await gen.deleteStep(id);
  },
};

/** A message for the person, from whatever a failed call threw. */
export function describeError(error: unknown): string {
  if (error instanceof HttpError) {
    const detail = (error.data as { detail?: unknown } | undefined)?.detail;
    if (typeof detail === 'string' && detail.length > 0) return detail;
    if (error.status === 404) return 'That item no longer exists.';
    return `The server refused the request (${error.status}).`;
  }
  if (error instanceof TypeError) return "Can't reach the server.";
  return error instanceof Error ? error.message : 'Something went wrong.';
}

/** True for "that thing is not there": the server's 404, or the offline API's `NotFoundError`. */
export function isNotFound(error: unknown): boolean {
  if (error instanceof HttpError) return error.status === 404;
  return error instanceof Error && error.name === 'NotFoundError';
}
