import { describe, expect, it } from 'vitest';

import type { SyncStatus } from './sync/engine';
import { describeSync } from './syncLabel';

const NOW = 1_800_000_000_000;
const base: SyncStatus = {
  ready: true,
  pending: 0,
  syncing: false,
  lastSyncedAt: NOW - 5000,
  problem: null,
  issues: [],
};
const label = (change: Partial<SyncStatus>, mode: 'offline' | 'online-only' = 'offline') =>
  describeSync({ ...base, ...change }, mode, NOW);

describe('describeSync', () => {
  it('says when everything is synced, and how long ago', () => {
    expect(label({})).toEqual({ text: 'Synced just now', tone: 'ok' });
    expect(label({ lastSyncedAt: NOW - 5 * 60_000 }).text).toBe('Synced 5 min ago');
    expect(label({ lastSyncedAt: NOW - 3 * 3600_000 }).text).toBe('Synced 3 h ago');
  });

  it('counts the changes that are waiting', () => {
    expect(label({ pending: 1 }).text).toBe('1 change waiting to sync');
    expect(label({ pending: 3, syncing: true }).text).toBe('Syncing (3 changes waiting)');
  });

  it('says it is offline, and what is waiting, instead of pretending', () => {
    expect(label({ pending: 2, problem: { kind: 'offline', message: 'x' } })).toEqual({
      text: 'Offline (2 changes waiting)',
      tone: 'warn',
    });
  });

  it('says when the sign-in has expired and changes are waiting', () => {
    expect(label({ pending: 2, problem: { kind: 'auth', message: 'x' } }).text).toBe(
      'Signed out: sign in to sync (2 changes waiting)',
    );
  });

  it('tells a server problem, a too-old app, and a storage problem apart', () => {
    expect(label({ problem: { kind: 'server', message: 'x' } }).text).toBe('Sync problem');
    expect(label({ problem: { kind: 'update', message: 'x' } }).text).toBe('Update the app to keep syncing');
    expect(label({ pending: 1, problem: { kind: 'storage', message: 'x' } }).text).toBe(
      'Cannot save on this device (1 change waiting)',
    );
  });

  it('reports changes the server refused', () => {
    const issue = { op: {} as never, reason: 'ClockFromFuture', detail: '', at: 0 };
    expect(label({ issues: [issue] }).text).toBe('1 change was refused by the server');
  });

  it('waits for a first sync before claiming to be synced', () => {
    expect(label({ lastSyncedAt: null }).text).toBe('Waiting for the first sync');
  });

  it('says so plainly when there is no offline engine', () => {
    expect(describeSync(null, 'online-only', NOW)).toMatchObject({ tone: 'warn' });
  });
});
