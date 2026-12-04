// @vitest-environment node
import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it } from 'vitest';

import { openIdbStorage } from './idbStorage';
import type { Meta, SyncIssue } from './storage';
import { guid, text } from './testSupport';
import type { WireOp, WireState } from './wire';

const meta: Meta = {
  deviceId: guid('aaaaaaaa', 1),
  clock: '0000000001000:000000:aaaaaaaa000000000000000000000001',
  cursor: 3,
  lastSyncedAt: 5,
};

const op = (n: number): WireOp => ({
  opId: guid('cccccccc', n),
  deviceId: meta.deviceId,
  clock: meta.clock,
  baseSeq: 0,
  kind: 'Create',
  entity: 'List',
  entityId: guid('11111111', n),
  values: { Name: text(`List ${n}`) },
});

const state = (n: number): WireState => ({
  kind: 'List',
  id: guid('11111111', n),
  deleted: false,
  createdAt: '2027-01-01T00:00:00.0000000Z',
  updatedAt: '2027-01-01T00:00:00.0000000Z',
  fields: { Name: text(`List ${n}`) },
  clocks: { Name: meta.clock, _life: meta.clock },
});

let name = '';
beforeEach(() => {
  name = `test-${Math.random()}`; // a fresh database per test
});

describe('IndexedDB storage', () => {
  it('starts empty', async () => {
    const storage = await openIdbStorage(name);

    expect(await storage.load()).toEqual({ meta: null, states: [], outbox: [], issues: [] });
  });

  it('keeps what was committed across a reopen, with the outbox in the order it was queued', async () => {
    const first = await openIdbStorage(name);
    await first.commit({ meta, outboxAdd: [op(3), op(1)] });
    await first.commit({ states: [state(1), state(2)], outboxAdd: [op(2)] });

    const loaded = await (await openIdbStorage(name)).load(); // a new connection, as after a restart

    expect(loaded.meta).toEqual(meta);
    expect(loaded.outbox.map((o) => o.opId)).toEqual([op(3), op(1), op(2)].map((o) => o.opId));
    expect(loaded.states.map((s) => s.id).sort()).toEqual([state(1).id, state(2).id].sort());
  });

  it('continues the outbox order after a reopen', async () => {
    const first = await openIdbStorage(name);
    await first.commit({ outboxAdd: [op(1), op(2)] });
    const second = await openIdbStorage(name);
    await second.load();
    await second.commit({ outboxAdd: [op(3)] });

    expect((await second.load()).outbox.map((o) => o.opId)).toEqual([1, 2, 3].map((n) => op(n).opId));
  });

  it('removes acknowledged operations and dismissed issues, and replaces states', async () => {
    const storage = await openIdbStorage(name);
    const issue: SyncIssue = { op: op(9), reason: 'ClockFromFuture', detail: 'Too far ahead.', at: 7 };
    await storage.commit({ meta, outboxAdd: [op(1), op(2)], states: [state(1)], issuesAdd: [issue] });

    const renamed = { ...state(1), fields: { Name: text('Renamed') } };
    await storage.commit({ outboxRemove: [op(1).opId], states: [renamed], issuesRemove: [issue.op.opId] });

    const loaded = await storage.load();
    expect(loaded.outbox.map((o) => o.opId)).toEqual([op(2).opId]);
    expect(loaded.states).toEqual([renamed]);
    expect(loaded.issues).toEqual([]);
  });

  it('applies a batch completely or not at all', async () => {
    const storage = await openIdbStorage(name);
    await storage.commit({ meta, outboxAdd: [op(1)] });
    const unstorable = {
      ...state(2),
      fields: { Name: () => 'a function cannot be stored' },
    } as unknown as WireState;

    await expect(
      storage.commit({ outboxAdd: [op(2)], states: [state(3), unstorable], outboxRemove: [op(1).opId] }),
    ).rejects.toThrow();

    const loaded = await storage.load();
    expect(loaded.outbox.map((o) => o.opId)).toEqual([op(1).opId]); // not removed
    expect(loaded.states).toEqual([]); // not half-written
  });
});
