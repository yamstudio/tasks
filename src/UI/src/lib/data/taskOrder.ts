import type { TaskDto } from './types';

const time = (iso: string) => Date.parse(iso);

/**
 * The order the server returns tasks in across lists (search): open before completed, completed newest first, then
 * newest created first, with the id as the final tie-break. The client keeps results in this order as it edits them.
 */
export function compareTasks(a: TaskDto, b: TaskDto): number {
  const aDone = a.completedAt !== null;
  const bDone = b.completedAt !== null;
  if (aDone !== bDone) return aDone ? 1 : -1;
  if (a.completedAt !== null && b.completedAt !== null && a.completedAt !== b.completedAt) {
    return time(b.completedAt) - time(a.completedAt);
  }
  if (a.createdAt !== b.createdAt) return time(b.createdAt) - time(a.createdAt);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The order within one list: as `compareTasks`, except that open tasks follow the manual order: those never placed by
 * hand first (newest first), then by key (compared by code point, not with the locale).
 */
export function compareInList(a: TaskDto, b: TaskDto): number {
  if (a.completedAt === null && b.completedAt === null && a.rank !== b.rank) {
    if (a.rank === null) return -1;
    if (b.rank === null) return 1;
    return a.rank < b.rank ? -1 : 1;
  }
  return compareTasks(a, b);
}

/** A copy of `items` with `task` in its place (replacing any entry with the same id). */
export function upsertSorted(items: readonly TaskDto[], task: TaskDto, compare = compareInList): TaskDto[] {
  const rest = items.filter((t) => t.id !== task.id);
  let at = rest.findIndex((t) => compare(task, t) < 0);
  if (at === -1) at = rest.length;
  return [...rest.slice(0, at), task, ...rest.slice(at)];
}
