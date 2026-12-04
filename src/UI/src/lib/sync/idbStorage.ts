import type { Batch, Meta, Persisted, Storage, SyncIssue } from './storage';
import type { WireOp, WireState } from './wire';

const VERSION = 1;
const STORES = ['meta', 'server', 'outbox', 'issues'] as const;

/** An outbox entry keeps its place in line with `n`, which only ever grows. */
interface OutboxRow {
  opId: string;
  n: number;
  op: WireOp;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function open(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(name, VERSION);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      db.createObjectStore('meta');
      db.createObjectStore('server', { keyPath: 'id' });
      db.createObjectStore('outbox', { keyPath: 'opId' });
      db.createObjectStore('issues', { keyPath: 'op.opId' });
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error ?? new Error('IndexedDB could not be opened'));
    opening.onblocked = () =>
      reject(new Error('IndexedDB is blocked by another tab running an older version.'));
  });
}

/**
 * The replica, outbox and sync metadata in IndexedDB (docs/sync.md section 7). A batch is one transaction over all four
 * stores, so it lands completely or not at all: a crash cannot leave an operation without the clock that went with it.
 */
export async function openIdbStorage(name = 'tasks'): Promise<Storage> {
  const db = await open(name);
  let next = 0; // the next outbox position; set by load()

  return {
    async load(): Promise<Persisted> {
      const tx = db.transaction([...STORES], 'readonly');
      const [meta, states, outbox, issues] = await Promise.all([
        request(tx.objectStore('meta').get('meta') as IDBRequest<Meta | undefined>),
        request(tx.objectStore('server').getAll() as IDBRequest<WireState[]>),
        request(tx.objectStore('outbox').getAll() as IDBRequest<OutboxRow[]>),
        request(tx.objectStore('issues').getAll() as IDBRequest<SyncIssue[]>),
      ]);
      outbox.sort((a, b) => a.n - b.n);
      next = (outbox.at(-1)?.n ?? 0) + 1;
      return { meta: meta ?? null, states, outbox: outbox.map((r) => r.op), issues };
    },

    commit(batch: Batch): Promise<void> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([...STORES], 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
        try {
          if (batch.meta) tx.objectStore('meta').put(batch.meta, 'meta');
          for (const state of batch.states ?? []) tx.objectStore('server').put(state);
          for (const opId of batch.outboxRemove ?? []) tx.objectStore('outbox').delete(opId);
          for (const op of batch.outboxAdd ?? []) {
            tx.objectStore('outbox').put({ opId: op.opId, n: next++, op } satisfies OutboxRow);
          }
          for (const opId of batch.issuesRemove ?? []) tx.objectStore('issues').delete(opId);
          for (const issue of batch.issuesAdd ?? []) tx.objectStore('issues').put(issue);
        } catch (error) {
          tx.abort(); // a value the browser cannot store: undo the whole batch
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },
  };
}

/** Asks the browser not to evict this origin's storage (it may refuse; the installed app is more durable anyway). */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  return (await navigator.storage.persisted()) || (await navigator.storage.persist());
}
