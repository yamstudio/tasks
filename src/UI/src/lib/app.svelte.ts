import type { AppState } from './data/store';
import { createRuntime } from './runtime';
import type { SyncStatus } from './sync/engine';
import { registerServiceWorker } from './updates';

// The data layer starts before the first render (a few hundred milliseconds: the WebAssembly core, the local database).
export const runtime = await createRuntime();
export const store = runtime.store;

/**
 * The store's latest state and the sync status as reactive values. Both are replaced by a fresh immutable snapshot on
 * every change, so `$state.raw` (no deep proxying) is the right container: components read `app.state` and `app.sync`
 * and re-render when they are replaced.
 */
class AppView {
  state = $state.raw<AppState>(store.getState());
  sync = $state.raw<SyncStatus | null>(runtime.engine?.getStatus() ?? null);
  /** A new version of the app has been downloaded and is waiting for the person to switch to it. */
  updateReady = $state(false);
  applyUpdate: () => Promise<void>;

  constructor() {
    store.subscribe((snapshot) => {
      this.state = snapshot;
    });
    runtime.engine?.subscribe(() => {
      this.sync = runtime.engine?.getStatus() ?? null;
    });
    this.applyUpdate = registerServiceWorker(() => {
      this.updateReady = true;
    });
  }
}

export const app = new AppView();
