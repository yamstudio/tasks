// Test-only helpers for the sync layer: a stand-in Core, a fake server that can fail in the ways a network does, and
// a world that builds devices around them. Everything here is invented data.
import type { Core } from './core';
import { createEngine, HttpFailure, type Engine, type Transport } from './engine';
import { createMemoryStorage, type Storage } from './storage';
import type {
  ApplyResult,
  Field,
  Fields,
  Kind,
  SyncOpResult,
  SyncRequest,
  SyncResponse,
  WireOp,
  WireState,
  WireValue,
} from './wire';

export const text = (v: string): WireValue => ({ t: 'text', v });
export const id = (v: string): WireValue => ({ t: 'id', v });
export const flag = (v: boolean): WireValue => ({ t: 'flag', v });
export const nothing: WireValue = { t: 'null' };

/** `n` as a GUID, so the real Core accepts it: `guid('a', 7)`. */
export function guid(prefix: string, n: number): string {
  const head = prefix.padEnd(8, prefix).slice(0, 8);
  return `${head}-0000-0000-0000-${String(n).padStart(12, '0')}`;
}

// ----- a small stand-in for the Core, used so the engine tests run anywhere (no .NET build needed)

const FIELDS: Record<Kind, Field[]> = {
  Folder: ['Name', 'Rank'],
  List: ['Name', 'FolderId', 'Rank'],
  Task: ['ListId', 'Title', 'Notes', 'DueDate', 'Starred', 'CompletedAt', 'Rank'],
  Step: ['TaskId', 'Title', 'CompletedAt'],
};
const REQUIRED: Record<Kind, Field[]> = {
  Folder: ['Name'],
  List: ['Name'],
  Task: ['ListId', 'Title'],
  Step: ['TaskId', 'Title'],
};
const DRIFT_MILLIS = 24 * 60 * 60 * 1000;

const wall = (clock: string) => Number(clock.slice(0, 13));
const iso = (millis: number) => new Date(millis).toISOString().replace('Z', '0000Z');

function normalize(field: Field, value: WireValue): WireValue | null {
  if (field === 'Title' || field === 'Name') {
    const trimmed = value.t === 'text' ? value.v.trim() : '';
    return trimmed === '' ? null : { t: 'text', v: trimmed };
  }
  if (field === 'Rank') {
    return value.t === 'null' || (value.t === 'text' && /^[0-9A-Za-z]{1,64}$/.test(value.v)) ? value : null;
  }
  return value;
}

function reject(reason: string, detail: string): ApplyResult {
  return { status: 'Rejected', reason, detail, changedFields: [], state: null };
}

/** Last writer wins per field, and a register decides whether the entity is deleted: what docs/sync.md section 3 says. */
export const testCore: Core = {
  apply(state, op, nowMillis) {
    if (wall(op.clock) > nowMillis + DRIFT_MILLIS)
      return reject('ClockFromFuture', 'The clock is too far ahead.');
    if (state === null && op.kind !== 'Create') return reject('UnknownEntity', 'There is nothing to change.');
    if (state !== null && state.kind !== op.entity)
      return reject('KindMismatch', 'Another kind of entity has this id.');

    const incoming: Fields =
      op.kind === 'Create'
        ? { ...op.values }
        : op.kind === 'Set' && op.field && op.value
          ? { [op.field]: op.value }
          : {};
    if (op.kind === 'Create') {
      for (const required of REQUIRED[op.entity]) {
        if (!incoming[required]) return reject('MissingField', `${required} is required.`);
      }
    }

    const next: WireState = state
      ? { ...state, fields: { ...state.fields }, clocks: { ...state.clocks } }
      : {
          kind: op.entity,
          id: op.entityId,
          deleted: false,
          createdAt: iso(wall(op.clock)),
          updatedAt: iso(wall(op.clock)),
          fields: Object.fromEntries(
            FIELDS[op.entity].map((f) => [f, f === 'Starred' ? flag(false) : nothing]),
          ),
          clocks: {},
        };
    const changedFields: Field[] = [];
    let changed = state === null;
    for (const [name, raw] of Object.entries(incoming) as [Field, WireValue][]) {
      if (!FIELDS[op.entity].includes(name)) return reject('InvalidField', `${name} does not belong here.`);
      const value = normalize(name, raw);
      if (value === null) return reject('InvalidValue', `${name} must not be empty.`);
      if ((next.clocks[name] ?? '') < op.clock) {
        next.clocks[name] = op.clock;
        if (JSON.stringify(next.fields[name]) !== JSON.stringify(value)) {
          next.fields[name] = value;
          changedFields.push(name);
        }
        changed = true;
      }
    }
    if ((next.clocks['_life'] ?? '') < op.clock) {
      next.clocks['_life'] = op.clock;
      next.deleted = op.kind === 'Delete';
      changed = true;
    }
    if (!changed) return { status: 'Unchanged', reason: 'None', detail: '', changedFields: [], state };
    next.updatedAt = iso(Math.max(wall(op.clock), Date.parse(next.updatedAt)));
    return { status: 'Applied', reason: 'None', detail: '', changedFields, state: next };
  },
  tick(last, deviceId, nowMillis) {
    const [lastWall, lastCounter] = last === '' ? [0, 0] : [wall(last), Number(last.slice(14, 20))];
    const nextWall = Math.max(lastWall, nowMillis);
    const counter = nextWall === lastWall ? lastCounter + 1 : 0;
    return `${String(nextWall).padStart(13, '0')}:${String(counter).padStart(6, '0')}:${deviceId.replaceAll('-', '')}`;
  },
};

// ----- a server that applies operations with the same Core and fails on command

export type Fault = 'drop-request' | 'drop-response' | 'http-500' | 'http-400' | 'http-401';

export interface FakeServer {
  transport: Transport;
  /** Faults to inject into the next requests, one per request, in order. */
  faults: Fault[];
  requests: SyncRequest[];
  schemaVersion: number;
  pageSize: number;
  /** Rows as the server holds them, with their Seq. */
  rows(): { seq: number; state: WireState }[];
  seqsSpent(): number;
  /** The next response is computed at once but delivered only when the returned function is called. */
  hold(): () => void;
}

export function createFakeServer(core: Core, nowMillis: () => number): FakeServer {
  const rows = new Map<string, { seq: number; state: WireState }>();
  const applied = new Set<string>();
  let seq = 0;
  let gate: Promise<void> | null = null;

  function process(request: SyncRequest): SyncResponse {
    const results: SyncOpResult[] = request.ops.map((op: WireOp) => {
      const done = (status: SyncOpResult['status'], reason = 'None', detail = ''): SyncOpResult => ({
        opId: op.opId,
        status,
        reason,
        detail,
      });
      if (op.deviceId !== request.deviceId) return done('Rejected', 'InvalidOp', 'Another device.');
      if (applied.has(op.opId)) return done('Duplicate');
      const parent = parentCheck(op);
      if (parent) return done('Rejected', 'UnknownEntity', parent);
      const current = rows.get(op.entityId)?.state ?? null;
      const result = core.apply(current, op, nowMillis());
      if (result.status === 'Rejected') return done('Rejected', result.reason, result.detail);
      applied.add(op.opId);
      if (result.status === 'Applied' && result.state)
        rows.set(op.entityId, { seq: ++seq, state: result.state });
      return done(result.status);
    });
    const newer = [...rows.values()].filter((r) => r.seq > request.cursor).sort((a, b) => a.seq - b.seq);
    const page = newer.slice(0, server.pageSize);
    return {
      schemaVersion: server.schemaVersion,
      results,
      changes: page.map((r) => ({ seq: r.seq, state: r.state })),
      cursor: page.at(-1)?.seq ?? request.cursor,
      hasMore: newer.length > page.length,
    };
  }

  function parentCheck(op: WireOp): string | null {
    const [field, kind] =
      op.entity === 'Task'
        ? (['ListId', 'List'] as const)
        : op.entity === 'Step'
          ? (['TaskId', 'Task'] as const)
          : op.entity === 'List'
            ? (['FolderId', 'Folder'] as const)
            : [null, null];
    if (field === null) return null;
    const value = op.kind === 'Create' ? op.values?.[field] : op.field === field ? op.value : undefined;
    return value?.t === 'id' && !rows.has(value.v) ? `The ${kind} does not exist.` : null;
  }

  const server: FakeServer = {
    faults: [],
    requests: [],
    schemaVersion: 1,
    pageSize: 500,
    rows: () => [...rows.values()],
    seqsSpent: () => seq,
    hold() {
      let release!: () => void;
      gate = new Promise<void>((resolve) => (release = resolve));
      return release;
    },
    transport: {
      async sync(request) {
        server.requests.push(structuredClone(request));
        const fault = server.faults.shift();
        if (fault === 'drop-request') throw new TypeError('Failed to fetch');
        if (fault === 'http-500') throw new HttpFailure('Server error', 500);
        if (fault === 'http-400') throw new HttpFailure('Bad request', 400);
        if (fault === 'http-401') throw new HttpFailure('The sign-in has expired.', 401);
        const response = structuredClone(process(request));
        if (gate) {
          const waiting = gate;
          gate = null;
          await waiting;
        }
        if (fault === 'drop-response') throw new TypeError('Failed to fetch');
        return response;
      },
    },
  };
  return server;
}

// ----- timers the test controls

export interface Scheduler {
  schedule(fn: () => void, ms: number): () => void;
  /** The delays asked for so far, in order. */
  delays: number[];
  pending(): number;
  /** Runs timers (earliest first) until none are left, letting async work finish after each. */
  flush(): Promise<void>;
}

/** Lets promises and fake-server calls finish. */
export const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function createScheduler(): Scheduler {
  let timers: { at: number; seq: number; fn: () => void }[] = [];
  let clock = 0;
  let n = 0;
  const scheduler: Scheduler = {
    delays: [],
    schedule(fn, ms) {
      scheduler.delays.push(ms);
      const timer = { at: clock + ms, seq: ++n, fn };
      timers.push(timer);
      return () => {
        timers = timers.filter((t) => t !== timer);
      };
    },
    pending: () => timers.length,
    async flush() {
      for (let guard = 0; guard < 200 && timers.length > 0; guard++) {
        timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
        const timer = timers.shift()!;
        clock = Math.max(clock, timer.at);
        timer.fn();
        await settle();
      }
      await settle();
    },
  };
  return scheduler;
}

// ----- devices

export interface Device {
  engine: Engine;
  storage: ReturnType<typeof createMemoryStorage>;
  scheduler: Scheduler;
  deviceId: string;
}

export interface World {
  server: FakeServer;
  /** The wall clock, in milliseconds. */
  time: { now: number };
  device(
    prefix: string,
    options?: { storage?: Storage & { snapshot(): never }; skewMillis?: number },
  ): Promise<Device>;
}

export function createWorld(core: Core): World {
  const time = { now: 1_800_000_000_000 };
  const server = createFakeServer(core, () => time.now);
  let ids = 0; // one counter for the world, so ids stay unique when a device restarts on its old storage
  return {
    server,
    time,
    async device(prefix, options) {
      const storage =
        (options?.storage as ReturnType<typeof createMemoryStorage> | undefined) ?? createMemoryStorage();
      const scheduler = createScheduler();
      const engine = createEngine({
        core,
        storage,
        transport: server.transport,
        now: () => time.now + (options?.skewMillis ?? 0),
        newId: () => guid(prefix, ++ids),
        schedule: scheduler.schedule,
      });
      await engine.start();
      const deviceId = storage.snapshot().meta?.deviceId ?? '';
      return { engine, storage, scheduler, deviceId };
    },
  };
}
