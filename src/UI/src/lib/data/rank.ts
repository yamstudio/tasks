/**
 * Manual order for folders, lists and open tasks (docs/design.md section 5): each carries an optional sort
 * key, plain ASCII compared as text. A key is a base-62 fraction (digits after the point), so there is always a key
 * between two others and moving one item changes only that item, which is what makes order sync like any other field.
 * A folder or list never placed by hand has no key and sorts after the ones that have, by name; a task without one
 * sorts before them, newest first, so that a new task shows up at the top (`taskOrder.ts`).
 */

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

/** Keys longer than this are rebuilt for the whole group instead of growing further (the Core's limit is 64). */
const MAX_KEY = 24;

/** How many digits `rankBetween` tries before it gives up (the Core's limit on a whole key is 64). */
const MAX_SEARCH = 64;

const digit = (key: string, i: number) => (i < key.length ? DIGITS.indexOf(key[i]!) : 0);

/**
 * A key strictly between `low` (null: the start) and `high` (null: the end). Needs `low < high`, and throws if there is
 * no room (a `high` that is only zeros after `low`, such as '0', has no key below it): keys from the wire are not
 * trusted to be canonical, so callers fall back to re-keying the group (`planPlace` does).
 */
export function rankBetween(low: string | null, high: string | null): string {
  const a = low ?? '';
  if (high !== null && a >= high) throw new Error('rankBetween needs low < high.');
  let out = '';
  let bounded = high !== null;
  for (let i = 0; i <= MAX_SEARCH; i++) {
    const lo = digit(a, i);
    const hi = bounded ? digit(high!, i) : BASE;
    if (hi - lo > 1) return out + DIGITS[(lo + hi) >> 1];
    out += DIGITS[lo];
    if (hi > lo) bounded = false; // already below `high`; only `low` constrains the rest
  }
  throw new Error('There is no key between these two.');
}

/** `count` increasing keys, well spaced, for placing a whole group at once. */
export function spreadRanks(count: number): string[] {
  const out: string[] = new Array<string>(count);
  const fill = (from: number, to: number, low: string | null, high: string | null) => {
    if (from > to) return;
    const mid = (from + to) >> 1;
    out[mid] = rankBetween(low, high);
    fill(from, mid - 1, low, out[mid]!);
    fill(mid + 1, to, out[mid]!, high);
  };
  fill(0, count - 1, null, null);
  return out;
}

export interface Ranked {
  id: string;
  rank: string | null;
}

/** The order the sidebar shows a group in: keyed items by key, then the rest by name; ties go by id so every device agrees. */
export function compareRanked(a: Ranked & { name: string }, b: Ranked & { name: string }): number {
  if (a.rank !== null && b.rank !== null) {
    if (a.rank !== b.rank) return a.rank < b.rank ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  if (a.rank !== null) return -1;
  if (b.rank !== null) return 1;
  return a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);
}

export type Move = 'top' | 'up' | 'down' | 'bottom';

/** Where `id` ends up in `group` (already in display order) after `move`, or null if it would not change. */
function targetIndex(group: Ranked[], id: string, move: Move): number | null {
  const from = group.findIndex((x) => x.id === id);
  if (from < 0) return null;
  const to = move === 'top' ? 0 : move === 'bottom' ? group.length - 1 : move === 'up' ? from - 1 : from + 1;
  return to < 0 || to >= group.length || to === from ? null : to;
}

export const canMove = (group: Ranked[], id: string, move: Move) => targetIndex(group, id, move) !== null;

export interface RankChange {
  id: string;
  rank: string;
}

/**
 * The key changes that put `moving` at position `index` among the others in `group` (display order; `moving` may be
 * in it already or come from another group, which is what dropping into a different folder will be). Usually just the
 * moved item changes. If a neighbour has no key yet (a group nobody has ordered), or keys have grown long, the whole
 * group gets fresh keys in the new order, once. Returns an empty list when the item is already there.
 */
export function planPlace(group: Ranked[], moving: Ranked, index: number): RankChange[] {
  const rest = group.filter((x) => x.id !== moving.id);
  const to = Math.min(Math.max(index, 0), rest.length);
  if (group.findIndex((x) => x.id === moving.id) === to) return [];
  const order = [...rest.slice(0, to), moving, ...rest.slice(to)];

  const before = order[to - 1]?.rank;
  const after = order[to + 1]?.rank;
  const neighboursKeyed = (to === 0 || before != null) && (to === order.length - 1 || after != null);
  if (neighboursKeyed) {
    try {
      const rank = rankBetween(before ?? null, after ?? null);
      if (rank.length <= MAX_KEY) return [{ id: moving.id, rank }];
    } catch {
      // Two neighbours with the same key (two devices placed at once) or no room between them: re-key the group.
    }
  }
  const fresh = spreadRanks(order.length);
  return order.map((x, i) => ({ id: x.id, rank: fresh[i]! })).filter((c, i) => order[i]!.rank !== c.rank);
}

/** `planPlace` for the menu's moves: to the top, up one, down one, to the bottom. */
export function planMove(group: Ranked[], id: string, move: Move): RankChange[] {
  const to = targetIndex(group, id, move);
  return to === null
    ? []
    : planPlace(
        group,
        group.find((x) => x.id === id)!,
        to,
      );
}

/**
 * `planPlace` for the open tasks of a list, where the ones without a key come first (`taskOrder.ts`). Dropping an item
 * above one without a key needs keys from there down, never above: the tasks over it stay where they are.
 */
export function planPlaceTask(group: Ranked[], id: string, index: number): RankChange[] {
  const from = group.findIndex((x) => x.id === id);
  if (from < 0) return [];
  const moving = group[from]!;
  const rest = group.filter((x) => x.id !== id);
  const to = Math.min(Math.max(index, 0), rest.length);
  if (to === from) return [];
  const order = [...rest.slice(0, to), moving, ...rest.slice(to)];

  const after = order[to + 1];
  if (after === undefined || after.rank !== null) {
    try {
      const rank = rankBetween(order[to - 1]?.rank ?? null, after?.rank ?? null);
      if (rank.length <= MAX_KEY) return [{ id, rank }];
    } catch {
      // Two neighbours with the same key, or no room between them: re-key below.
    }
  }
  const firstKeyed = order.findIndex((x, i) => i !== to && x.rank !== null);
  const start = firstKeyed < 0 ? to : Math.min(to, firstKeyed);
  const tail = order.slice(start);
  const fresh = spreadRanks(tail.length);
  return tail.map((x, i) => ({ id: x.id, rank: fresh[i]! })).filter((c, i) => tail[i]!.rank !== c.rank);
}
