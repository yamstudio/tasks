import type { SyncStatus } from './sync/engine';

export type Mode = 'offline' | 'online-only';

export interface SyncLabel {
  text: string;
  /** How the indicator should look: nothing to worry about, work in progress, or needs attention. */
  tone: 'ok' | 'busy' | 'warn';
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Honest UI" (docs/sync.md section 9): always say whether changes are waiting, and why they are. */
export function describeSync(status: SyncStatus | null, mode: Mode, now: number): SyncLabel {
  if (mode === 'online-only' || status === null) {
    return { text: 'Online only: changes are not kept offline', tone: 'warn' };
  }
  const waiting = status.pending > 0 ? ` (${plural(status.pending, 'change', 'changes')} waiting)` : '';
  const problem = status.problem;
  if (problem?.kind === 'update') return { text: 'Update the app to keep syncing', tone: 'warn' };
  if (problem?.kind === 'auth') return { text: `Signed out: sign in to sync${waiting}`, tone: 'warn' };
  if (problem?.kind === 'storage') return { text: `Cannot save on this device${waiting}`, tone: 'warn' };
  if (problem?.kind === 'offline') return { text: `Offline${waiting}`, tone: 'warn' };
  if (problem) return { text: `Sync problem${waiting}`, tone: 'warn' };
  if (status.issues.length > 0) {
    return {
      text: `${plural(status.issues.length, 'change was', 'changes were')} refused by the server`,
      tone: 'warn',
    };
  }
  if (status.syncing) return { text: `Syncing${waiting}`, tone: 'busy' };
  if (status.pending > 0)
    return { text: `${plural(status.pending, 'change', 'changes')} waiting to sync`, tone: 'busy' };
  if (status.lastSyncedAt === null) return { text: 'Waiting for the first sync', tone: 'busy' };
  const seconds = Math.max(0, Math.round((now - status.lastSyncedAt) / 1000));
  if (seconds < 60) return { text: 'Synced just now', tone: 'ok' };
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return { text: `Synced ${minutes} min ago`, tone: 'ok' };
  return { text: `Synced ${Math.round(minutes / 60)} h ago`, tone: 'ok' };
}
