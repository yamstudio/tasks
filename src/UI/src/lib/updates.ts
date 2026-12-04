import { registerSW } from 'virtual:pwa-register';

/**
 * Registers the service worker (production builds only) and calls `onReady` when a new version has been downloaded and
 * is waiting. Returns a function that switches to it and reloads, which the person triggers from the update prompt.
 */
export function registerServiceWorker(onReady: () => void): () => Promise<void> {
  if (!import.meta.env.PROD) return () => Promise.resolve();
  const update = registerSW({ onNeedRefresh: onReady });
  return () => update(true);
}
