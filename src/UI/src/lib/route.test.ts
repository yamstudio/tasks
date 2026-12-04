import { describe, expect, it } from 'vitest';

import { hashForList, listIdFromHash } from './route';

describe('route', () => {
  const id = '3f2b8c1e-0a4d-4e0b-9a55-7d1c2b6e8f90';

  it('round-trips a list id', () => {
    expect(listIdFromHash(hashForList(id))).toBe(id);
  });

  it('ignores anything that is not a list address', () => {
    for (const hash of [
      '',
      '#',
      '#/lists/',
      '#/lists/not-an-id',
      `#/other/${id}`,
      `${hashForList(id)}/extra`,
    ]) {
      expect(listIdFromHash(hash)).toBeNull();
    }
  });
});
