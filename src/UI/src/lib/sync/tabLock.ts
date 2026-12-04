const LOCK_NAME = 'tasks-offline-engine';

/** The part of `navigator.locks` this needs, so tests can supply a fake. */
export interface LockManagerLike {
  request(
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: object | null) => Promise<unknown> | undefined,
  ): Promise<unknown>;
}

/**
 * Only one window may run the offline engine: two would share one IndexedDB and one device id, each with its own idea
 * of the clock and the outbox, and could stamp different edits with the same clock. The first window takes a lock that
 * lasts until it is closed; a window that cannot get it must not start an engine. Where the browser has no Web Locks
 * there is nothing to coordinate with, so it proceeds.
 */
export function acquireEngineLock(
  locks: LockManagerLike | undefined = globalThis.navigator?.locks,
): Promise<boolean> {
  if (!locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    void locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock === null ? undefined : new Promise<never>(() => {}); // held until the page goes away
    });
  });
}
