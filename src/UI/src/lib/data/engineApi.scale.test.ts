// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createEngine } from '../sync/engine';
import { createMemoryStorage } from '../sync/storage';
import { createScheduler, guid, testCore, text } from '../sync/testSupport';
import type { WireState } from '../sync/wire';
import { createEngineApi } from './engineApi';

// The real list has thousands of items, mostly completed. The app must stay instant on it: opening the list, paging
// through the completed fold and searching all run on the local replica.
const TASKS = 6000;

describe('the engine API on a big list', () => {
  it('opens, pages and searches thousands of tasks quickly', async () => {
    const list = guid('11111111', 1);
    const clock = '0000000001000:000000:aaaaaaaa000000000000000000000001';
    const base = { deleted: false, updatedAt: '2027-01-01T00:00:00.0000000Z', clocks: { _life: clock } };
    const states: WireState[] = [
      {
        ...base,
        kind: 'List',
        id: list,
        createdAt: '2026-12-01T00:00:00.0000000Z',
        fields: { Name: text('Groceries') },
      },
    ];
    for (let i = 0; i < TASKS; i++) {
      const done = i >= 40; // almost everything is completed, as in the real list
      states.push({
        ...base,
        kind: 'Task',
        id: guid('22222222', i + 1),
        createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString().replace('Z', '0000Z'),
        fields: {
          ListId: { t: 'id', v: list },
          Title: text(`Item ${i}`),
          Notes: { t: 'null' },
          DueDate: { t: 'null' },
          Starred: { t: 'flag', v: false },
          CompletedAt: done
            ? {
                t: 'instant',
                v: new Date(Date.UTC(2026, 6, 1) + i * 1000).toISOString().replace('Z', '0000Z'),
              }
            : { t: 'null' },
        },
      });
    }
    const storage = createMemoryStorage({ states });
    const engine = createEngine({
      core: testCore,
      storage,
      transport: { sync: () => Promise.reject(new TypeError('offline')) },
      now: () => 1_800_000_000_000,
      newId: () => guid('aaaaaaaa', 1),
      schedule: createScheduler().schedule,
    });
    const api = createEngineApi(engine, () => guid('dddddddd', 1));

    const started = performance.now();
    await engine.start();
    const loaded = performance.now();
    const open = await api.getTasks({ listId: list, limit: 5000 });
    const firstFold = await api.getTasks({ listId: list, completedOnly: true, limit: 100 });
    const found = await api.getTasks({ q: 'item 5999', includeCompleted: true, limit: 200 });
    const queried = performance.now();

    expect(open.items).toHaveLength(40);
    expect(firstFold).toMatchObject({ hasMore: true });
    expect(firstFold.items).toHaveLength(100);
    expect(found.items.map((t) => t.title)).toEqual(['Item 5999']);
    // Generous bounds: they catch an accidental quadratic loop, not machine speed.
    expect(loaded - started).toBeLessThan(1500);
    expect(queried - loaded).toBeLessThan(500);
  });
});
