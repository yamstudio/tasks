import { describe, expect, it } from 'vitest';
import {
  canMove,
  compareRanked,
  planMove,
  planPlace,
  rankBetween,
  spreadRanks,
  type Ranked,
  planPlaceTask,
} from './rank';

const DIGITS = /^[0-9A-Za-z]+$/;

describe('rankBetween', () => {
  it('starts with a middle key', () => {
    const first = rankBetween(null, null);
    expect(first).toMatch(DIGITS);
  });

  it('gives a key strictly between any two keys, however close', () => {
    const pairs: [string | null, string | null][] = [
      [null, null],
      ['V', null],
      [null, 'V'],
      ['V', 'W'],
      ['V', 'V1'],
      ['Vz', 'W'],
      ['zz', null],
      ['1', '2'],
      ['0V', 'V'],
    ];
    for (const [low, high] of pairs) {
      const key = rankBetween(low, high);
      expect(key).toMatch(DIGITS);
      expect(key.endsWith('0')).toBe(false);
      if (low !== null) expect(key > low).toBe(true);
      if (high !== null) expect(key < high).toBe(true);
    }
  });

  it('can always go further down, up and inwards', () => {
    let low: string | null = null;
    let high: string | null = null;
    // Squeeze toward the start, then the end, then the middle of a shrinking gap.
    for (let i = 0; i < 200; i++) {
      const key = rankBetween(null, high ?? 'V');
      expect(key < (high ?? 'V')).toBe(true);
      high = key;
    }
    for (let i = 0; i < 200; i++) {
      const key = rankBetween(low ?? 'V', null);
      expect(key > (low ?? 'V')).toBe(true);
      low = key;
    }
    let a = 'V';
    let b = 'W';
    for (let i = 0; i < 200; i++) {
      const key = rankBetween(a, b);
      expect(key > a && key < b).toBe(true);
      if (i % 2 === 0) a = key;
      else b = key;
    }
  });

  it('refuses keys that are not in order', () => {
    expect(() => rankBetween('W', 'V')).toThrow();
    expect(() => rankBetween('V', 'V')).toThrow();
  });
});

describe('rankBetween on keys it cannot trust', () => {
  it('throws, and does not loop, when there is no key between the two (nothing sorts below "0")', () => {
    expect(() => rankBetween(null, '0')).toThrow();
    expect(() => rankBetween('', '00')).toThrow();
    expect(() => rankBetween('V', 'V')).toThrow();
  });
});

describe('spreadRanks', () => {
  it('gives increasing, short keys', () => {
    for (const n of [0, 1, 2, 7, 50, 500]) {
      const keys = spreadRanks(n);
      expect(keys).toHaveLength(n);
      expect([...keys].sort()).toEqual(keys);
      expect(new Set(keys).size).toBe(n);
      for (const key of keys) expect(key.length).toBeLessThanOrEqual(4);
    }
  });
});

const item = (id: string, rank: string | null, name = id): Ranked & { name: string } => ({ id, rank, name });

describe('compareRanked', () => {
  it('puts keyed items first by key, then the rest by name', () => {
    const items = [item('d', null, 'Delta'), item('b', 'B'), item('c', null, 'Charlie'), item('a', 'A')];
    expect(items.sort(compareRanked).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('compares keys as plain text, not with the locale (capitals before lower case)', () => {
    expect([item('x', 'a'), item('y', 'B')].sort(compareRanked).map((i) => i.id)).toEqual(['y', 'x']);
  });

  it('breaks ties by id so every device agrees', () => {
    expect([item('2', 'V'), item('1', 'V')].sort(compareRanked).map((i) => i.id)).toEqual(['1', '2']);
  });
});

/** Applies a plan to a group and returns the new display order. */
function apply(group: Ranked[], changes: { id: string; rank: string }[]) {
  const ranks = new Map(changes.map((c) => [c.id, c.rank]));
  return group
    .map((x) => ({ ...x, name: x.id, rank: ranks.get(x.id) ?? x.rank }))
    .sort(compareRanked)
    .map((x) => x.id);
}

describe('planMove', () => {
  const keyed = (): Ranked[] => [
    { id: 'a', rank: 'F' },
    { id: 'b', rank: 'M' },
    { id: 'c', rank: 'T' },
    { id: 'd', rank: 'g' },
  ];

  it('changes only the moved item when its neighbours have keys', () => {
    for (const [id, move, expected] of [
      ['c', 'up', ['a', 'c', 'b', 'd']],
      ['b', 'down', ['a', 'c', 'b', 'd']],
      ['d', 'top', ['d', 'a', 'b', 'c']],
      ['a', 'bottom', ['b', 'c', 'd', 'a']],
      ['d', 'up', ['a', 'b', 'd', 'c']],
    ] as const) {
      const changes = planMove(keyed(), id, move);
      expect(changes).toHaveLength(1);
      expect(changes[0]!.id).toBe(id);
      expect(apply(keyed(), changes)).toEqual(expected);
    }
  });

  it('does nothing when the item cannot move that way', () => {
    expect(planMove(keyed(), 'a', 'up')).toEqual([]);
    expect(planMove(keyed(), 'a', 'top')).toEqual([]);
    expect(planMove(keyed(), 'd', 'down')).toEqual([]);
    expect(planMove(keyed(), 'd', 'bottom')).toEqual([]);
    expect(planMove(keyed(), 'nope', 'up')).toEqual([]);
    expect(planMove([{ id: 'only', rank: null }], 'only', 'top')).toEqual([]);
  });

  it('keys the whole group the first time, in the order the person saw plus the move', () => {
    const group: Ranked[] = [
      { id: 'a', rank: null },
      { id: 'b', rank: null },
      { id: 'c', rank: null },
    ];
    const changes = planMove(group, 'c', 'top');
    expect(changes.map((c) => c.id).sort()).toEqual(['a', 'b', 'c']);
    expect(apply(group, changes)).toEqual(['c', 'a', 'b']);
  });

  it('keys the whole group when only some items have keys', () => {
    const group: Ranked[] = [
      { id: 'a', rank: 'F' },
      { id: 'b', rank: null },
      { id: 'c', rank: null },
    ];
    expect(apply(group, planMove(group, 'c', 'up'))).toEqual(['a', 'c', 'b']);
  });

  it('survives hundreds of moves in the same spot without long keys', () => {
    let group: Ranked[] = [
      { id: 'a', rank: 'F' },
      { id: 'b', rank: 'G' },
      { id: 'c', rank: 'H' },
    ];
    for (let i = 0; i < 300; i++) {
      // Keep dropping the last item between the first two.
      const last = group[group.length - 1]!.id;
      const order = apply(group, planMove(group, last, 'up'));
      const changes = planMove(group, last, 'up');
      group = group.map((x) => ({ ...x, rank: changes.find((c) => c.id === x.id)?.rank ?? x.rank }));
      group.sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
      for (const x of group) expect(x.rank!.length).toBeLessThanOrEqual(25);
    }
  });
});

describe('canMove', () => {
  it('says which directions are open', () => {
    const group: Ranked[] = [
      { id: 'a', rank: 'F' },
      { id: 'b', rank: 'G' },
    ];
    expect(canMove(group, 'a', 'up')).toBe(false);
    expect(canMove(group, 'a', 'down')).toBe(true);
    expect(canMove(group, 'b', 'bottom')).toBe(false);
    expect(canMove(group, 'b', 'top')).toBe(true);
  });
});

describe('planPlace', () => {
  const group = (): Ranked[] => [
    { id: 'a', rank: 'F' },
    { id: 'b', rank: 'M' },
    { id: 'c', rank: 'T' },
    { id: 'd', rank: 'g' },
  ];

  it('puts an item at any position, changing only that item when the neighbours have keys', () => {
    for (let to = 0; to < 4; to++) {
      for (const id of ['a', 'b', 'c', 'd']) {
        const moving = group().find((x) => x.id === id)!;
        const changes = planPlace(group(), moving, to);
        const expected = group()
          .filter((x) => x.id !== id)
          .map((x) => x.id);
        expected.splice(to, 0, id);
        if (group().findIndex((x) => x.id === id) === to) {
          expect(changes).toEqual([]);
        } else {
          expect(changes).toHaveLength(1);
          expect(apply(group(), changes)).toEqual(expected);
        }
      }
    }
  });

  it('clamps a position past either end', () => {
    const a = group()[0]!;
    expect(apply(group(), planPlace(group(), a, 99))).toEqual(['b', 'c', 'd', 'a']);
    const d = group()[3]!;
    expect(apply(group(), planPlace(group(), d, -5))).toEqual(['d', 'a', 'b', 'c']);
  });

  it('places an item that comes from another group, whatever key it had there', () => {
    const outsider: Ranked = { id: 'x', rank: 'Z' };

    expect(apply([...group(), outsider], planPlace(group(), outsider, 1))).toEqual(['a', 'x', 'b', 'c', 'd']);
    expect(apply([...group(), outsider], planPlace(group(), outsider, 0))).toEqual(['x', 'a', 'b', 'c', 'd']);
  });

  it('places an item into an empty group', () => {
    const changes = planPlace([], { id: 'x', rank: null }, 0);

    expect(changes).toHaveLength(1);
    expect(changes[0]!.id).toBe('x');
  });

  it('keys the whole group when a neighbour has no key', () => {
    const mixed: Ranked[] = [
      { id: 'a', rank: 'F' },
      { id: 'b', rank: null },
    ];
    const changes = planPlace(mixed, { id: 'x', rank: null }, 1);

    expect(changes.map((c) => c.id)).toEqual(expect.arrayContaining(['b', 'x'])); // the unkeyed ones get keys
    expect(apply([...mixed, { id: 'x', rank: null }], changes)).toEqual(['a', 'x', 'b']);
  });
});

describe('planPlace when the neighbours cannot take a key between them', () => {
  const item = (id: string, rank: string | null): Ranked => ({ id, rank });

  it('re-keys the group when two neighbours have the same key (two devices placed at once)', () => {
    const group = [item('a', 'V'), item('b', 'V'), item('c', 'W')];
    const changes = planPlace(group, item('c', 'W'), 1); // between the two equal keys
    const order = ['a', 'c', 'b'];
    const keyed = new Map(group.map((x) => [x.id, x.rank]));
    for (const change of changes) keyed.set(change.id, change.rank);
    expect(order.map((id) => keyed.get(id)!)).toEqual([...order.map((id) => keyed.get(id)!)].sort());
    expect(new Set(order.map((id) => keyed.get(id))).size).toBe(3); // all different now
  });

  it('re-keys the group when nothing can sort below the next key (only zeros)', () => {
    const changes = planPlace([item('b', '0'), item('c', '5')], item('a', null), 0);
    expect(changes.map((c) => c.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('planPlaceTask', () => {
  const group = (...ranks: (string | null)[]): Ranked[] => ranks.map((rank, i) => ({ id: `t${i}`, rank }));

  /** The ids in the order the list then shows: without a key first (as they were), then by key. */
  function after(items: Ranked[], id: string, index: number) {
    const ranks = new Map(planPlaceTask(items, id, index).map((c) => [c.id, c.rank]));
    const next = items.map((x) => ({ ...x, rank: ranks.get(x.id) ?? x.rank }));
    next.sort((a, b) => ((a.rank ?? '') < (b.rank ?? '') ? -1 : (a.rank ?? '') > (b.rank ?? '') ? 1 : 0));
    return { order: next.map((x) => x.id), written: ranks.size };
  }

  it('writes only the moved task when it goes to the bottom of a list nobody has ordered', () => {
    expect(after(group(null, null, null), 't0', 2)).toEqual({ order: ['t1', 't2', 't0'], written: 1 });
  });

  it('gives keys from the drop point down, never above it', () => {
    expect(after(group(null, null, null, null), 't3', 2)).toEqual({
      order: ['t0', 't1', 't3', 't2'],
      written: 2,
    });
  });

  it('writes only the moved task between keyed ones, or just above the first of them', () => {
    expect(after(group(null, 'F', 'V', 'k'), 't3', 2)).toEqual({
      order: ['t0', 't1', 't3', 't2'],
      written: 1,
    });
    expect(after(group(null, null, 'V'), 't2', 0).order).toEqual(['t2', 't0', 't1']);
    expect(after(group(null, 'V', 'k'), 't2', 1)).toEqual({ order: ['t0', 't2', 't1'], written: 1 });
  });

  it('re-keys when two keys are equal', () => {
    expect(after(group('V', 'V', 'k'), 't2', 1).order).toEqual(['t0', 't2', 't1']);
  });

  it('does nothing for a task already there or not in the list', () => {
    expect(planPlaceTask(group(null, null), 't1', 1)).toEqual([]);
    expect(planPlaceTask(group(null, null), 'elsewhere', 0)).toEqual([]);
  });
});
