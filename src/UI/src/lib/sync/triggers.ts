import type { Engine } from './engine';

/** What the triggers listen on: the window, the document, and a timer. Real ones by default, fakes in tests. */
export interface TriggerEnvironment {
  window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  document: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
  setInterval: (fn: () => void, ms: number) => number;
  clearInterval: (id: number) => void;
}

/**
 * When to sync (docs/sync.md section 5): the app comes back into view, the network comes back, and periodically while
 * the app is open. iOS has no background sync, so this is all there is. Returns a function that stops listening.
 */
export function attachSyncTriggers(
  engine: Pick<Engine, 'syncNow'>,
  environment?: Partial<TriggerEnvironment>,
  everyMs = 60_000,
): () => void {
  const env: TriggerEnvironment = {
    window,
    document,
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (id) => window.clearInterval(id),
    ...environment,
  };
  // `syncNow`, not `requestSync`: coming back online must not wait for a retry timer set while the network was down.
  const now = () => void engine.syncNow();
  const visible = () => {
    if (env.document.visibilityState === 'visible') void engine.syncNow();
  };
  env.window.addEventListener('online', now);
  env.window.addEventListener('focus', now);
  env.document.addEventListener('visibilitychange', visible);
  const timer = env.setInterval(visible, everyMs);
  return () => {
    env.window.removeEventListener('online', now);
    env.window.removeEventListener('focus', now);
    env.document.removeEventListener('visibilitychange', visible);
    env.clearInterval(timer);
  };
}
