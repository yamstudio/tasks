import { describe, expect, it } from 'vitest';

import { compareInList, compareTasks, upsertSorted } from './taskOrder';
import type { TaskDto } from './types';

const task = (id: string, extra: Partial<TaskDto> = {}): TaskDto => ({
  id,
  listId: 'l',
  title: id,
  notes: null,
  dueDate: null,
  starred: false,
  completedAt: null,
  rank: null,
  createdAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
  ...extra,
});

describe('compareTasks', () => {
  it('puts open tasks before completed ones', () => {
    expect(compareTasks(task('a', { completedAt: '2027-02-01T00:00:00Z' }), task('b'))).toBeGreaterThan(0);
  });

  it('orders completed tasks newest completion first, whatever the fractional digits', () => {
    const earlier = task('a', { completedAt: '2027-02-01T10:00:00Z' });
    const later = task('b', { completedAt: '2027-02-01T10:00:00.5Z' });
    expect(compareTasks(later, earlier)).toBeLessThan(0);
  });

  it('orders open tasks newest created first, then by id', () => {
    const old = task('a', { createdAt: '2027-01-01T00:00:00Z' });
    const fresh = task('b', { createdAt: '2027-01-02T00:00:00Z' });
    expect(compareTasks(fresh, old)).toBeLessThan(0);
    expect(compareTasks(task('a'), task('b'))).toBeLessThan(0);
  });
});

describe('compareInList', () => {
  it('puts open tasks never placed by hand first, then the rest by key, compared by code point', () => {
    const items = [
      task('a', { rank: 'a' }),
      task('b', { rank: 'V' }),
      task('c', { createdAt: '2027-01-01T00:00:00Z' }),
      task('d', { createdAt: '2027-01-02T00:00:00Z' }),
    ];

    expect([...items].sort(compareInList).map((t) => t.id)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('ignores the key of completed tasks', () => {
    const earlier = task('a', { rank: 'A', completedAt: '2027-02-01T00:00:00Z' });
    const later = task('b', { rank: 'z', completedAt: '2027-02-02T00:00:00Z' });
    expect(compareInList(later, earlier)).toBeLessThan(0);
  });
});

describe('upsertSorted', () => {
  it('inserts in order and replaces an entry with the same id', () => {
    const list = [
      task('b', { createdAt: '2027-01-03T00:00:00Z' }),
      task('a', { createdAt: '2027-01-01T00:00:00Z' }),
    ];

    const inserted = upsertSorted(list, task('c', { createdAt: '2027-01-02T00:00:00Z' }));
    const replaced = upsertSorted(
      inserted,
      task('a', { createdAt: '2027-01-04T00:00:00Z', title: 'renamed' }),
    );

    expect(inserted.map((t) => t.id)).toEqual(['b', 'c', 'a']);
    expect(replaced.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(list).toHaveLength(2); // the input is not changed
  });
});
