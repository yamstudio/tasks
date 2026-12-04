import type { Kind, WireOp, WireState } from './wire';

export interface Meta {
  deviceId: string;
  /** The newest clock this device has made or seen; the next edit ticks from it. */
  clock: string;
  /** The highest server Seq whose rows are in the replica. */
  cursor: number;
  lastSyncedAt: number | null;
}

/** An operation the server refused. Kept for the person to look at, not silently dropped (docs/sync.md section 3). */
export interface SyncIssue {
  op: WireOp;
  reason: string;
  detail: string;
  at: number;
}

export interface Persisted {
  meta: Meta | null;
  /** The last state the server sent for each entity. What the person sees is these with the outbox replayed on top. */
  states: WireState[];
  outbox: WireOp[];
  issues: SyncIssue[];
}

/** Everything one step changes. A storage applies a batch completely or not at all, so a crash cannot split it. */
export interface Batch {
  states?: WireState[];
  outboxAdd?: WireOp[];
  outboxRemove?: string[];
  issuesAdd?: SyncIssue[];
  issuesRemove?: string[];
  meta?: Meta;
}

export interface Storage {
  load(): Promise<Persisted>;
  commit(batch: Batch): Promise<void>;
}

export type { Kind };

/** Storage in memory: for tests, and for a browser without IndexedDB. Nothing survives a reload. */
export function createMemoryStorage(initial?: Partial<Persisted>): Storage & { snapshot(): Persisted } {
  let meta = initial?.meta ?? null;
  const states = new Map((initial?.states ?? []).map((s) => [s.id, s]));
  let outbox = [...(initial?.outbox ?? [])];
  let issues = [...(initial?.issues ?? [])];
  const snapshot = (): Persisted => ({
    meta: meta === null ? null : { ...meta },
    states: [...states.values()],
    outbox: [...outbox],
    issues: [...issues],
  });
  return {
    load: () => Promise.resolve(snapshot()),
    commit(batch) {
      for (const s of batch.states ?? []) states.set(s.id, s);
      outbox = outbox.filter((o) => !(batch.outboxRemove ?? []).includes(o.opId));
      outbox.push(...(batch.outboxAdd ?? []));
      issues = issues.filter((i) => !(batch.issuesRemove ?? []).includes(i.op.opId));
      issues.push(...(batch.issuesAdd ?? []));
      if (batch.meta) meta = { ...batch.meta };
      return Promise.resolve();
    },
    snapshot,
  };
}
