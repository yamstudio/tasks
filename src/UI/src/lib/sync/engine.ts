import type { Core } from './core';
import type { Batch, Meta, Storage, SyncIssue } from './storage';
import {
  SCHEMA_VERSION,
  type Field,
  type Fields,
  type Kind,
  type SyncRequest,
  type SyncResponse,
  type WireOp,
  type WireState,
  type WireValue,
} from './wire';

/** Sends a sync request. Throws when the outcome is unknown (no network, a timeout) or the server answered with an error. */
export interface Transport {
  sync(request: SyncRequest): Promise<SyncResponse>;
}

/** What a transport throws for an HTTP error, so the engine can tell a broken request from a server that is down. */
export class HttpFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'HttpFailure';
  }
}

export type Problem =
  | { kind: 'offline'; message: string } // no answer: unknown outcome, everything is kept and retried
  | { kind: 'server'; message: string } // the server failed (5xx)
  | { kind: 'auth'; message: string } // the sign-in expired (401, 403 or a redirect to the login page): sign in again; everything is kept
  | { kind: 'request'; message: string } // the server refused the request itself (4xx): a bug, not a bad network
  | { kind: 'update'; message: string } // the server is newer than this app: syncing stops until the app is updated
  | { kind: 'storage'; message: string }; // the browser refused to store something

export interface SyncStatus {
  /** The outbox has been loaded and the app can show data. */
  ready: boolean;
  /** Changes made here that the server has not acknowledged yet. */
  pending: number;
  syncing: boolean;
  lastSyncedAt: number | null;
  problem: Problem | null;
  /** Operations the server refused, kept for the person to look at. */
  issues: readonly SyncIssue[];
}

export type WriteResult = { ok: true } | { ok: false; reason: string; detail: string };

export interface EngineOptions {
  core: Core;
  storage: Storage;
  transport: Transport;
  now: () => number;
  newId: () => string;
  /** Runs `fn` after `ms`; returns a function that cancels it. */
  schedule: (fn: () => void, ms: number) => () => void;
  /** How long a local write waits before syncing, so a burst of edits goes out as one request. */
  debounceMs?: number;
  /** How long to wait after the nth failure in a row. */
  retryMs?: (failures: number) => number;
}

export interface Engine {
  start(): Promise<void>;
  /** Syncs now (or joins the sync already running) and resolves when it is over, whether or not it succeeded. */
  syncNow(): Promise<void>;
  requestSync(): void;
  subscribe(listener: () => void): () => void;
  /** Changes whenever anything the person can see changes. */
  getVersion(): number;
  /** Changes only when a sync brought data the person did not make here, or refused something they did. */
  getRemoteVersion(): number;
  getStatus(): SyncStatus;
  get(id: string): WireState | undefined;
  /** The entities of one kind that are not deleted, in no particular order. */
  all(kind: Kind): WireState[];
  create(kind: Kind, id: string, values: Fields): WriteResult;
  patch(kind: Kind, id: string, values: Fields): WriteResult;
  remove(kind: Kind, id: string): WriteResult;
  /** Resolves when everything changed so far has been handed to storage (before the page is closed, say). */
  settled(): Promise<void>;
  dismissIssue(opId: string): void;
  /** Puts a refused operation back in the outbox to be sent again. */
  retryIssue(opId: string): void;
}

const MAX_OPS_PER_REQUEST = 500;
const FIELD_ORDER: Field[] = [
  'Name',
  'ListId',
  'TaskId',
  'FolderId',
  'Rank',
  'Title',
  'Notes',
  'DueDate',
  'Starred',
  'CompletedAt',
];

const defaultRetryMs = (failures: number) => Math.min(60_000, 1000 * 2 ** (failures - 1));

function parentOf(kind: Kind): { field: Field; kind: Kind } | null {
  if (kind === 'List') return { field: 'FolderId', kind: 'Folder' };
  if (kind === 'Task') return { field: 'ListId', kind: 'List' };
  if (kind === 'Step') return { field: 'TaskId', kind: 'Task' };
  return null;
}

/**
 * The offline layer (docs/sync.md section 5). The person sees `visible`: the last state the server sent for each
 * entity with every operation not yet acknowledged replayed on top. Local writes go through the Core's `apply` and
 * into the outbox in one storage batch; a sync sends the outbox, stores what the server returns and rebuilds what is
 * visible for the entities involved. No conflict rule lives here.
 */
export function createEngine(options: EngineOptions): Engine {
  const { core, storage, transport, now, newId, schedule } = options;
  const debounceMs = options.debounceMs ?? 150;
  const retryMs = options.retryMs ?? defaultRetryMs;

  let meta: Meta = { deviceId: '', clock: '', cursor: 0, lastSyncedAt: null };
  const server = new Map<string, WireState>();
  const visible = new Map<string, WireState>();
  let outbox: WireOp[] = [];
  let issues: SyncIssue[] = [];

  let ready = false;
  let syncing = false;
  let halted = false;
  let problem: Problem | null = null;
  let failures = 0;
  let cancelTimer: (() => void) | null = null;
  let running: Promise<void> | null = null;
  let version = 0;
  let remoteVersion = 0;
  let status: SyncStatus | null = null;
  const listeners = new Set<() => void>();

  // Storage writes are queued in the order the changes happened, so a later change never lands before an earlier one.
  let writes: Promise<void> = Promise.resolve();
  function persist(batch: Batch) {
    writes = writes
      .then(() => storage.commit(batch))
      .catch((error: unknown) => {
        problem = { kind: 'storage', message: error instanceof Error ? error.message : String(error) };
        changed();
      });
  }

  function changed() {
    version++;
    status = null;
    for (const listener of listeners) listener();
  }

  function groupByEntity(ops: readonly WireOp[]): Map<string, WireOp[]> {
    const groups = new Map<string, WireOp[]>();
    for (const op of ops) {
      const group = groups.get(op.entityId);
      if (group) group.push(op);
      else groups.set(op.entityId, [op]);
    }
    return groups;
  }

  /** Recomputes what is visible for these entities: the server's state with their pending operations replayed. */
  function rebuild(ids: Iterable<string>, pending: Map<string, WireOp[]>) {
    for (const id of ids) {
      let state: WireState | null = server.get(id) ?? null;
      for (const op of pending.get(id) ?? []) {
        const result = core.apply(state, op, now());
        if (result.status === 'Applied' && result.state) state = result.state;
      }
      if (state) visible.set(id, state);
      else visible.delete(id);
    }
  }

  async function start() {
    const persisted = await storage.load();
    meta = persisted.meta ?? { deviceId: newId(), clock: '', cursor: 0, lastSyncedAt: null };
    if (!persisted.meta) persist({ meta });
    for (const state of persisted.states) server.set(state.id, state);
    outbox = [...persisted.outbox];
    issues = [...persisted.issues];
    const pending = groupByEntity(outbox);
    rebuild(new Set([...server.keys(), ...pending.keys()]), pending);
    ready = true;
    changed();
    requestSync();
  }

  function nextClock(): string {
    const clock = core.tick(meta.clock, meta.deviceId, now());
    meta = { ...meta, clock };
    return clock;
  }

  function opOf(rest: Pick<WireOp, 'kind' | 'entity' | 'entityId'> & Partial<WireOp>): WireOp {
    return { opId: newId(), deviceId: meta.deviceId, clock: nextClock(), baseSeq: meta.cursor, ...rest };
  }

  /** Applies operations to the visible state, all or none, then queues them and asks for a sync. */
  function write(ops: WireOp[]): WriteResult {
    const working = new Map<string, WireState>();
    const accepted: WireOp[] = [];
    for (const op of ops) {
      const refusal = missingParent(op, working);
      if (refusal) return { ok: false, reason: 'UnknownEntity', detail: refusal };
      const current = working.get(op.entityId) ?? visible.get(op.entityId) ?? null;
      const result = core.apply(current, op, now());
      if (result.status === 'Rejected') return { ok: false, reason: result.reason, detail: result.detail };
      if (result.status === 'Applied' && result.state) {
        working.set(op.entityId, result.state);
        accepted.push(op);
      }
    }
    if (accepted.length === 0) return { ok: true };
    for (const [id, state] of working) visible.set(id, state);
    outbox.push(...accepted);
    persist({ outboxAdd: accepted, meta });
    changed();
    requestSync();
    return { ok: true };
  }

  function missingParent(op: WireOp, working: Map<string, WireState>): string | null {
    const parent = parentOf(op.entity);
    if (!parent) return null;
    const value =
      op.kind === 'Create' ? op.values?.[parent.field] : op.field === parent.field ? op.value : undefined;
    if (value?.t === 'id' && !working.has(value.v) && !visible.has(value.v)) {
      return `The ${parent.kind.toLowerCase()} does not exist.`;
    }
    return null;
  }

  function create(kind: Kind, id: string, values: Fields): WriteResult {
    return write([opOf({ kind: 'Create', entity: kind, entityId: id, values })]);
  }

  function patch(kind: Kind, id: string, values: Fields): WriteResult {
    const fields = FIELD_ORDER.filter((f) => values[f] !== undefined);
    const ops = fields.map((field) =>
      opOf({ kind: 'Set', entity: kind, entityId: id, field, value: values[field] as WireValue }),
    );
    return write(ops);
  }

  function remove(kind: Kind, id: string): WriteResult {
    return write([opOf({ kind: 'Delete', entity: kind, entityId: id })]);
  }

  // ----- syncing

  function requestSync(delay = debounceMs) {
    if (!ready || halted || cancelTimer) return;
    cancelTimer = schedule(() => {
      cancelTimer = null;
      void syncNow();
    }, delay);
  }

  function syncNow(): Promise<void> {
    if (!ready || halted) return Promise.resolve();
    if (cancelTimer) {
      cancelTimer();
      cancelTimer = null;
    }
    running ??= loop().finally(() => {
      running = null;
    });
    return running;
  }

  async function loop() {
    syncing = true;
    changed();
    try {
      for (;;) {
        const batch = outbox.slice(0, MAX_OPS_PER_REQUEST);
        let response: SyncResponse;
        try {
          response = await transport.sync({ deviceId: meta.deviceId, cursor: meta.cursor, ops: batch });
        } catch (error) {
          fail(error);
          return;
        }
        const cursorBefore = meta.cursor;
        try {
          if (!accept(batch, response)) return;
        } catch (error) {
          // Whatever went wrong taking the answer in (a core that threw, a malformed answer): nothing was stored, so
          // the same operations go out again, the server recognises them, and the answer is taken in once more.
          fail(error);
          return;
        }
        if (response.hasMore && meta.cursor <= cursorBefore) {
          fail(new Error('The server has more changes but did not move the cursor.'));
          return;
        }
        failures = 0;
        problem = null;
        if (!response.hasMore && outbox.length === 0) return;
      }
    } finally {
      syncing = false;
      changed();
    }
  }

  /** Takes the server's answer in. Returns false if syncing must stop (the answer is unusable or the app is too old). */
  function accept(batch: WireOp[], response: SyncResponse): boolean {
    if (response.schemaVersion > SCHEMA_VERSION) {
      halted = true;
      problem = {
        kind: 'update',
        message: 'The server is newer than this app. Update the app to keep syncing.',
      };
      return false;
    }
    if (response.results.length !== batch.length) {
      fail(
        new Error(`The server answered ${response.results.length} results for ${batch.length} operations.`),
      );
      return false;
    }

    // Everything the server has seen, applied or refused, leaves the outbox; refusals are kept as issues.
    const done = new Set<string>();
    const refused: SyncIssue[] = [];
    batch.forEach((op, i) => {
      done.add(op.opId);
      const result = response.results[i];
      if (result?.status === 'Rejected')
        refused.push({ op, reason: result.reason, detail: result.detail, at: now() });
    });
    const remaining = outbox.filter((op) => !done.has(op.opId));

    // Store what the server sent, then rebuild what is visible for it and for every entity a refusal touched.
    let clock = meta.clock;
    const states: WireState[] = [];
    const touched = new Set(refused.map((issue) => issue.op.entityId));
    for (const { state } of response.changes) {
      server.set(state.id, state);
      states.push(state);
      touched.add(state.id);
      for (const seen of Object.values(state.clocks)) if (seen > clock) clock = seen;
    }
    rebuild(touched, groupByEntity(remaining));

    // Only now that nothing can throw any more: take the operations out of the outbox and keep the refusals.
    outbox = remaining;
    issues.push(...refused);
    if (response.changes.length > 0 || refused.length > 0) remoteVersion++;
    meta = { ...meta, cursor: Math.max(meta.cursor, response.cursor), lastSyncedAt: now(), clock };
    persist({ states, outboxRemove: [...done], issuesAdd: refused, meta });
    changed();
    return true;
  }

  function fail(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const status = error instanceof HttpFailure ? error.status : 0;
    const kind =
      status === 401 || status === 403
        ? 'auth'
        : status >= 500
          ? 'server'
          : status >= 400
            ? 'request'
            : 'offline';
    problem = { kind, message };
    failures++;
    if (!halted && !cancelTimer) {
      cancelTimer = schedule(() => {
        cancelTimer = null;
        void syncNow();
      }, retryMs(failures));
    }
    changed();
  }

  function getStatus(): SyncStatus {
    status ??= {
      ready,
      pending: outbox.length,
      syncing,
      lastSyncedAt: meta.lastSyncedAt,
      problem,
      issues: [...issues],
    };
    return status;
  }

  return {
    start,
    syncNow,
    requestSync: () => requestSync(),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getVersion: () => version,
    getRemoteVersion: () => remoteVersion,
    getStatus,
    get: (id) => visible.get(id),
    all: (kind) => [...visible.values()].filter((s) => s.kind === kind && !s.deleted),
    create,
    patch,
    remove,
    settled: () => writes,
    dismissIssue(opId) {
      issues = issues.filter((i) => i.op.opId !== opId);
      persist({ issuesRemove: [opId] });
      changed();
    },
    retryIssue(opId) {
      const issue = issues.find((i) => i.op.opId === opId);
      if (!issue) return;
      issues = issues.filter((i) => i !== issue);
      outbox.push(issue.op);
      persist({ outboxAdd: [issue.op], issuesRemove: [opId] });
      rebuild([issue.op.entityId], groupByEntity(outbox));
      changed();
      requestSync();
    },
  };
}
