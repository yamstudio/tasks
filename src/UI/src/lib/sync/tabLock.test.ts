import { describe, expect, it } from 'vitest';

import { acquireEngineLock, type LockManagerLike } from './tabLock';

/** A lock manager that behaves like the browser's for one name: the first request holds it forever. */
function fakeLocks(): LockManagerLike {
  let held = false;
  return {
    request(_name, _options, callback) {
      const lock = held ? null : {};
      held = true;
      return Promise.resolve(callback(lock));
    },
  };
}

describe('acquireEngineLock', () => {
  it('lets the first window run the engine and refuses the second', async () => {
    const locks = fakeLocks();

    expect(await acquireEngineLock(locks)).toBe(true);
    expect(await acquireEngineLock(locks)).toBe(false);
  });

  it('proceeds where the browser has no Web Locks', async () => {
    expect(await acquireEngineLock(undefined)).toBe(true);
  });
});
