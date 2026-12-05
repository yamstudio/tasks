// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { Core } from './core';
import { createEngine } from './engine';
import type { Device, World } from './testSupport';
import { cores } from './testCores';
import { createMemoryStorage } from './storage';
import {
  createFakeServer,
  createScheduler,
  createWorld,
  flag,
  guid,
  id,
  nothing,
  settle,
  testCore,
  text,
} from './testSupport';
import type { WireState } from './wire';

const LIST = guid('11111111', 1);
const TASK = guid('22222222', 1);
const TASK2 = guid('22222222', 2);

async function twoDevices(world: World) {
  return { phone: await world.device('aaaaaaaa'), desktop: await world.device('bbbbbbbb') };
}

function listWithTask(device: Device, title = 'Water the plants') {
  expect(device.engine.create('List', LIST, { Name: text('Errands') })).toEqual({ ok: true });
  expect(device.engine.create('Task', TASK, { ListId: id(LIST), Title: text(title) })).toEqual({ ok: true });
}

const fieldsOf = (state: WireState | undefined) => state && { ...state.fields, deleted: state.deleted };

describe.each(cores)('sync engine (%s)', (_name, core) => {
  describe('local writes', () => {
    it('are visible at once, queued, and stored together with their outbox entry', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);

      listWithTask(phone);
      await phone.engine.settled();

      expect(phone.engine.all('Task').map((t) => t.fields.Title)).toEqual([text('Water the plants')]);
      expect(phone.engine.getStatus().pending).toBe(2);
      const stored = phone.storage.snapshot();
      expect(stored.outbox.map((o) => o.entity)).toEqual(['List', 'Task']);
      expect(stored.meta?.clock).toBe(stored.outbox[1]?.clock); // the clock moved with the writes
    });

    it('that the rules refuse change nothing and are not queued', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      expect(phone.engine.create('List', LIST, { Name: text('Errands') }).ok).toBe(true);

      const emptyTitle = phone.engine.create('Task', TASK, { ListId: id(LIST), Title: text('   ') });
      const noList = phone.engine.create('Task', TASK2, {
        ListId: id(guid('99999999', 9)),
        Title: text('Lost'),
      });
      await phone.engine.settled();

      expect(emptyTitle.ok).toBe(false);
      expect(noList).toMatchObject({ ok: false, reason: 'UnknownEntity' });
      expect(phone.engine.all('Task')).toEqual([]);
      expect(phone.engine.getStatus().pending).toBe(1); // only the list
    });

    it('can file a list under a folder, and refuse a folder that is not there', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      const FOLDER = guid('33333333', 1);
      expect(phone.engine.create('Folder', FOLDER, { Name: text('Home') }).ok).toBe(true);
      expect(phone.engine.create('List', LIST, { Name: text('Errands'), FolderId: id(FOLDER) }).ok).toBe(
        true,
      );

      const missing = phone.engine.patch('List', LIST, { FolderId: id(guid('99999999', 9)) });
      const out = phone.engine.patch('List', LIST, { FolderId: nothing });

      expect(missing).toMatchObject({ ok: false, reason: 'UnknownEntity' });
      expect(out.ok).toBe(true);
      expect(phone.engine.get(LIST)?.fields.FolderId).toEqual(nothing);
    });

    it('apply all of a multi-field edit or none of it', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);

      const result = phone.engine.patch('Task', TASK, { Starred: flag(true), Title: text('  ') });

      expect(result.ok).toBe(false);
      expect(phone.engine.get(TASK)?.fields.Starred).toEqual(flag(false));
      expect(phone.engine.getStatus().pending).toBe(2);
    });
  });

  describe('syncing', () => {
    it('sends the outbox, empties it, and leaves the replica equal to the server', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);

      await phone.engine.syncNow();
      await phone.engine.settled();

      expect(phone.engine.getStatus()).toMatchObject({ pending: 0, problem: null, syncing: false });
      expect(phone.storage.snapshot().outbox).toEqual([]);
      expect(phone.storage.snapshot().meta?.cursor).toBe(world.server.seqsSpent());
      expect(fieldsOf(phone.engine.get(TASK))).toEqual(
        fieldsOf(world.server.rows().find((r) => r.state.id === TASK)?.state),
      );
    });

    it('syncs by itself shortly after a write', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);

      await phone.scheduler.flush();

      expect(phone.engine.getStatus().pending).toBe(0);
      expect(world.server.rows()).toHaveLength(2);
    });

    it('a second device receives what the first sent', async () => {
      const world = createWorld(core);
      const { phone, desktop } = await twoDevices(world);
      listWithTask(phone);
      await phone.engine.syncNow();

      await desktop.engine.syncNow();

      expect(desktop.engine.all('List').map((l) => l.fields.Name)).toEqual([text('Errands')]);
      expect(desktop.engine.all('Task').map((t) => t.fields.Title)).toEqual([text('Water the plants')]);
    });

    it('pulls a long history page by page', async () => {
      const world = createWorld(core);
      const { phone, desktop } = await twoDevices(world);
      phone.engine.create('List', LIST, { Name: text('Big list') });
      for (let i = 1; i <= 7; i++)
        phone.engine.create('Task', guid('22222222', i), { ListId: id(LIST), Title: text(`Item ${i}`) });
      await phone.engine.syncNow();
      world.server.pageSize = 3;
      world.server.requests.length = 0;

      await desktop.engine.syncNow();

      expect(desktop.engine.all('Task')).toHaveLength(7);
      expect(world.server.requests.length).toBeGreaterThanOrEqual(3);
      expect(desktop.engine.getStatus().problem).toBeNull();
    });
  });

  describe('failures', () => {
    it('a lost response is retried and the server does not apply the operations twice', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);
      world.server.faults.push('drop-response');

      await phone.engine.syncNow();
      expect(phone.engine.getStatus()).toMatchObject({ pending: 2, problem: { kind: 'offline' } });
      expect(world.server.seqsSpent()).toBe(2); // the server did apply them
      await phone.scheduler.flush(); // the retry

      expect(phone.engine.getStatus()).toMatchObject({ pending: 0, problem: null });
      expect(world.server.seqsSpent()).toBe(2); // and applied nothing twice
      expect(world.server.rows()).toHaveLength(2);
    });

    it('a core that throws while the answer is taken in loses nothing, and the next try succeeds', async () => {
      const time = 1_800_000_000_000;
      const server = createFakeServer(core, () => time);
      const scheduler = createScheduler();
      let broken = false;
      const open = async (prefix: string, engineCore: Core, scheduleWith = createScheduler().schedule) => {
        let n = 0;
        const engine = createEngine({
          core: engineCore,
          storage: createMemoryStorage(),
          transport: server.transport,
          now: () => time,
          newId: () => guid(prefix, ++n),
          schedule: scheduleWith,
        });
        await engine.start();
        return engine;
      };
      const phone = await open(
        'cccccccc',
        {
          ...core,
          apply: (state, op, now) => {
            if (broken) throw new Error('The core failed.');
            return core.apply(state, op, now);
          },
        },
        scheduler.schedule,
      );
      const desktop = await open('eeeeeeee', core);
      phone.create('List', LIST, { Name: text('Errands') });
      await phone.syncNow();
      await desktop.syncNow();
      desktop.patch('List', LIST, { Name: text('From the desktop') });
      await desktop.syncNow();

      // An edit made while a request is out is replayed on top of the answer (which carries the desktop's change),
      // and replaying runs the core.
      phone.patch('List', LIST, { Name: text('From the phone') });
      const release = server.hold();
      const syncing = phone.syncNow();
      await settle();
      phone.patch('List', LIST, { Name: text('From the phone, again') });
      broken = true;
      release();
      await syncing; // must not reject: the failure is a problem to retry, not a crash
      expect(phone.getStatus()).toMatchObject({ pending: 2, problem: { message: 'The core failed.' } });
      expect(phone.get(LIST)?.fields.Name).toEqual(text('From the phone, again')); // still on screen

      broken = false;
      await scheduler.flush();
      expect(phone.getStatus()).toMatchObject({ pending: 0, problem: null });
      await desktop.syncNow();
      expect(fieldsOf(desktop.get(LIST))).toEqual(fieldsOf(phone.get(LIST))); // both agree
      expect(server.rows()).toHaveLength(1);
    });

    it('a server that keeps saying "more" without moving the cursor cannot make the app spin', async () => {
      let requests = 0;
      const engine = createEngine({
        core,
        storage: createMemoryStorage(),
        transport: {
          sync: async () => {
            requests++;
            return { schemaVersion: 3, results: [], changes: [], cursor: 0, hasMore: true };
          },
        },
        now: () => 1_800_000_000_000,
        newId: () => guid('dddddddd', 1),
        schedule: createScheduler().schedule,
      });
      await engine.start();

      await engine.syncNow();

      expect(requests).toBe(1);
      expect(engine.getStatus().problem).not.toBeNull();
    });

    it('a dropped request keeps every operation and backs off between retries', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);
      world.server.faults.push('drop-request', 'drop-request', 'drop-request');

      await phone.scheduler.flush();

      expect(phone.scheduler.delays.slice(1, 4)).toEqual([1000, 2000, 4000]); // after the first write's own delay
      expect(phone.engine.getStatus()).toMatchObject({ pending: 0, problem: null });
      expect(world.server.rows()).toHaveLength(2);
    });

    it('syncing now does not wait for a retry timer set while the network was down', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);
      world.server.faults.push('drop-request');
      await phone.engine.syncNow();
      expect(phone.scheduler.pending()).toBe(1); // a retry is waiting for its backoff
      const requests = world.server.requests.length;

      await phone.engine.syncNow(); // the network is back

      expect(world.server.requests.length).toBe(requests + 1); // it went out at once
      expect(phone.engine.getStatus()).toMatchObject({ pending: 0, problem: null });
      expect(phone.scheduler.pending()).toBe(0); // and the stale retry timer is gone
    });

    it('tells a server error from a refused request', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);

      world.server.faults.push('http-500');
      await phone.engine.syncNow();
      expect(phone.engine.getStatus().problem?.kind).toBe('server');

      world.server.faults.push('http-400');
      await phone.engine.syncNow();
      expect(phone.engine.getStatus().problem?.kind).toBe('request');
      expect(phone.engine.getStatus().pending).toBe(2);
    });

    it('keeps every change when the sign-in expires, and syncs them once it is back', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);

      world.server.faults.push('http-401');
      await phone.engine.syncNow();
      expect(phone.engine.getStatus()).toMatchObject({ pending: 2, problem: { kind: 'auth' } });
      expect(phone.scheduler.pending()).toBe(1); // it keeps retrying, so signing in on another tab is enough

      await phone.engine.syncNow();
      expect(phone.engine.getStatus()).toMatchObject({ pending: 0, problem: null });
    });

    it('an app killed mid-sync resumes from its outbox and the server recognizes what it already took', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);
      world.server.faults.push('drop-response');
      await phone.engine.syncNow();
      await phone.engine.settled();

      // The app is killed here; a new one starts on the same storage.
      const reopened = await world.device('aaaaaaaa', { storage: phone.storage as never });
      expect(reopened.engine.getStatus().pending).toBe(2);
      expect(reopened.engine.all('Task')).toHaveLength(1); // what was typed is still on screen
      await reopened.engine.syncNow();

      expect(reopened.engine.getStatus()).toMatchObject({ pending: 0, problem: null });
      expect(world.server.seqsSpent()).toBe(2);
      expect(reopened.deviceId).toBe(phone.deviceId); // same device after the restart
    });

    it('a list stored by the app before folders existed can be put in a folder', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      const FOLDER = guid('33333333', 1);
      phone.engine.create('List', LIST, { Name: text('Errands') });
      await phone.engine.syncNow();

      // What the previous version left in the device's storage: the same list, but with no FolderId field at all.
      const old = phone.storage.snapshot();
      for (const state of old.states) delete state.fields.FolderId;
      const reopened = await world.device('aaaaaaaa', { storage: createMemoryStorage(old) as never });

      expect(reopened.engine.create('Folder', FOLDER, { Name: text('Home') }).ok).toBe(true);
      expect(reopened.engine.patch('List', LIST, { FolderId: id(FOLDER) })).toEqual({ ok: true });
      expect(reopened.engine.get(LIST)?.fields.FolderId).toEqual(id(FOLDER));
    });

    it('a folder and the list in it reach another device', async () => {
      const world = createWorld(core);
      const { phone, desktop } = await twoDevices(world);
      const FOLDER = guid('33333333', 1);
      phone.engine.create('Folder', FOLDER, { Name: text('Home') });
      phone.engine.create('List', LIST, { Name: text('Errands'), FolderId: id(FOLDER) });

      await phone.engine.syncNow();
      await desktop.engine.syncNow();

      expect(desktop.engine.all('Folder').map((f) => f.fields.Name)).toEqual([text('Home')]);
      expect(desktop.engine.get(LIST)?.fields.FolderId).toEqual(id(FOLDER));
    });

    it('a server newer than the app stops syncing and keeps everything', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);
      world.server.schemaVersion = 99;

      await phone.engine.syncNow();
      const requests = world.server.requests.length;
      await phone.scheduler.flush();
      await phone.engine.syncNow();

      expect(phone.engine.getStatus().problem?.kind).toBe('update');
      expect(world.server.requests.length).toBe(requests); // it did not try again
      expect(phone.engine.getStatus().pending).toBe(2);
    });

    it('edits made while a request is in flight are not lost', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      listWithTask(phone);
      const release = world.server.hold();

      const syncing = phone.engine.syncNow();
      await settle();
      phone.engine.patch('Task', TASK, { Notes: text('Fern first') }); // typed while the request is out
      release();
      await syncing;

      expect(phone.engine.getStatus()).toMatchObject({ pending: 0, problem: null });
      expect(world.server.rows().find((r) => r.state.id === TASK)?.state.fields.Notes).toEqual(
        text('Fern first'),
      );
      expect(phone.engine.get(TASK)?.fields.Notes).toEqual(text('Fern first'));
    });
  });

  describe('conflicts and rebase', () => {
    it('an offline edit is not reverted when newer server data for other fields arrives', async () => {
      const world = createWorld(core);
      const { phone, desktop } = await twoDevices(world);
      listWithTask(phone);
      await phone.engine.syncNow();
      await desktop.engine.syncNow();

      world.time.now += 1000;
      phone.engine.patch('Task', TASK, { Starred: flag(true) }); // offline on the phone
      world.time.now += 1000;
      desktop.engine.patch('Task', TASK, { Title: text('Water the ferns') });
      await desktop.engine.syncNow();
      await phone.engine.syncNow(); // the phone receives the desktop's title and keeps its own star

      expect(phone.engine.get(TASK)?.fields).toMatchObject({
        Title: text('Water the ferns'),
        Starred: flag(true),
      });
      expect(phone.engine.getStatus().pending).toBe(0);
    });

    it('the greater clock wins on the same field, whichever device syncs first', async () => {
      const world = createWorld(core);
      const { phone, desktop } = await twoDevices(world);
      listWithTask(phone);
      await phone.engine.syncNow();
      await desktop.engine.syncNow();

      world.time.now += 1000;
      phone.engine.patch('Task', TASK, { Title: text('Phone title') });
      world.time.now += 1000;
      desktop.engine.patch('Task', TASK, { Title: text('Desktop title') }); // later
      await desktop.engine.syncNow();
      await phone.engine.syncNow();
      await desktop.engine.syncNow();

      expect(phone.engine.get(TASK)?.fields.Title).toEqual(text('Desktop title'));
      expect(desktop.engine.get(TASK)?.fields.Title).toEqual(text('Desktop title'));
    });

    it('an edit made after seeing newer data wins even when this device clock runs behind', async () => {
      const world = createWorld(core);
      const phone = await world.device('aaaaaaaa');
      const slow = await world.device('bbbbbbbb', { skewMillis: -60_000 }); // a minute behind
      listWithTask(phone);
      world.time.now += 1000;
      phone.engine.patch('Task', TASK, { Title: text('Phone title') });
      await phone.engine.syncNow();
      await slow.engine.syncNow(); // the slow device has now seen the phone's newer clock

      slow.engine.patch('Task', TASK, { Title: text('Seen it, then changed it') });
      await slow.engine.syncNow();
      await phone.engine.syncNow();

      expect(phone.engine.get(TASK)?.fields.Title).toEqual(text('Seen it, then changed it'));
      expect(slow.engine.get(TASK)?.fields.Title).toEqual(text('Seen it, then changed it'));
    });

    it('an edit later than a delete revives the task; an earlier one does not', async () => {
      const world = createWorld(core);
      const { phone, desktop } = await twoDevices(world);
      listWithTask(phone);
      phone.engine.create('Task', TASK2, { ListId: id(LIST), Title: text('Stay deleted') });
      await phone.engine.syncNow();
      await desktop.engine.syncNow();

      world.time.now += 1000;
      phone.engine.patch('Task', TASK2, { Starred: flag(true) }); // before the delete
      world.time.now += 1000;
      desktop.engine.remove('Task', TASK);
      desktop.engine.remove('Task', TASK2);
      world.time.now += 1000;
      phone.engine.patch('Task', TASK, { Starred: flag(true) }); // after the delete
      for (const device of [desktop, phone, desktop]) await device.engine.syncNow();

      expect(phone.engine.all('Task').map((t) => t.id)).toEqual([TASK]);
      expect(desktop.engine.all('Task').map((t) => t.id)).toEqual([TASK]);
    });
  });

  describe('refusals', () => {
    it('go to a list of issues, leave the outbox, and take their effect off the screen', async () => {
      const world = createWorld(core);
      const { phone } = await twoDevices(world);
      const wrongClock = await world.device('cccccccc', { skewMillis: 3 * 24 * 3600 * 1000 }); // days ahead
      wrongClock.engine.create('List', LIST, { Name: text('From the future') });
      phone.engine.create('List', guid('11111111', 2), { Name: text('Fine') });
      await phone.engine.syncNow();

      await wrongClock.engine.syncNow();

      const status = wrongClock.engine.getStatus();
      expect(status.pending).toBe(0);
      expect(status.issues).toHaveLength(1);
      expect(status.issues[0]).toMatchObject({ reason: 'ClockFromFuture' });
      expect(wrongClock.engine.get(LIST)).toBeUndefined(); // no longer shown as if it had worked
      expect(wrongClock.engine.all('List').map((l) => l.fields.Name)).toEqual([text('Fine')]); // and it still got the rest
    });

    it('can be dismissed or sent again', async () => {
      const world = createWorld(core);
      const wrongClock = await world.device('cccccccc', { skewMillis: 3 * 24 * 3600 * 1000 });
      wrongClock.engine.create('List', LIST, { Name: text('From the future') });
      await wrongClock.engine.syncNow();
      const opId = wrongClock.engine.getStatus().issues[0]!.op.opId;

      wrongClock.engine.retryIssue(opId);
      expect(wrongClock.engine.getStatus()).toMatchObject({ pending: 1, issues: [] });
      await wrongClock.engine.syncNow();
      expect(wrongClock.engine.getStatus().issues).toHaveLength(1); // refused again, same reason

      wrongClock.engine.dismissIssue(opId);
      expect(wrongClock.engine.getStatus().issues).toEqual([]);
      await wrongClock.engine.settled();
      expect(wrongClock.storage.snapshot().issues).toEqual([]);
    });
  });

  describe('convergence under random faults', () => {
    // Three devices make random edits at random times, sync at random moments, and lose requests and responses at
    // random. After the network heals, every device and the server must hold the same data and nothing may be pending.
    function random(seed: number) {
      let a = seed;
      return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    const runs = core === testCore ? 60 : 15;
    it.each(Array.from({ length: runs }, (_, i) => i + 1))('seed %i', async (seed) => {
      const rnd = random(seed);
      const pick = <T>(items: T[]): T => items[Math.floor(rnd() * items.length)]!;
      const world = createWorld(core);
      world.server.pageSize = 4;
      const devices = [
        await world.device('aaaaaaaa'),
        await world.device('bbbbbbbb', { skewMillis: -2000 }),
        await world.device('cccccccc', { skewMillis: 5000 }),
      ];
      let entities = 0;

      for (let step = 0; step < 60; step++) {
        world.time.now += Math.floor(rnd() * 3000);
        const device = pick(devices);
        const engine = device.engine;
        const lists = engine.all('List');
        const tasks = engine.all('Task');
        const roll = rnd();
        if (roll < 0.15 || lists.length === 0) {
          engine.create('List', guid('11111111', ++entities), { Name: text(`List ${entities}`) });
        } else if (roll < 0.4) {
          engine.create('Task', guid('22222222', ++entities), {
            ListId: id(pick(lists).id),
            Title: text(`Task ${entities}`),
          });
        } else if (roll < 0.8 && tasks.length > 0) {
          const task = pick(tasks);
          const edit = pick([
            { Title: text(`Title ${step}`) },
            { Notes: text(`Note ${step}`) },
            { Starred: flag(rnd() < 0.5) },
            {
              CompletedAt:
                rnd() < 0.5 ? { t: 'instant' as const, v: '2027-01-01T00:00:00.0000000Z' } : nothing,
            },
          ]);
          engine.patch('Task', task.id, edit);
        } else if (roll < 0.88 && tasks.length > 0) {
          engine.remove('Task', pick(tasks).id);
        } else {
          const fault = pick(['drop-request', 'drop-response', undefined, undefined] as const);
          if (fault) world.server.faults.push(fault);
          await engine.syncNow();
        }
      }

      // The network heals: every device syncs until nothing is pending and it has seen everything.
      world.server.faults.length = 0;
      for (let round = 0; round < 4; round++) {
        for (const device of devices) {
          await device.scheduler.flush();
          await device.engine.syncNow();
        }
      }

      const serverView = new Map(world.server.rows().map((r) => [r.state.id, fieldsOf(r.state)]));
      for (const device of devices) {
        expect(device.engine.getStatus()).toMatchObject({ pending: 0, problem: null });
        for (const [entityId, expected] of serverView) {
          expect(fieldsOf(device.engine.get(entityId))).toEqual(expected);
        }
      }
    });
  });
});
