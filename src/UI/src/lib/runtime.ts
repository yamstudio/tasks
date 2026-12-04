import { createEngineApi } from './data/engineApi';
import { httpApi } from './data/httpApi';
import { createStore, type Store } from './data/store';
import { newId } from './ids';
import type { Core } from './sync/core';
import { createEngine, type Engine } from './sync/engine';
import { createHttpTransport } from './sync/httpTransport';
import { openIdbStorage, requestPersistentStorage } from './sync/idbStorage';
import { acquireEngineLock } from './sync/tabLock';
import { attachSyncTriggers } from './sync/triggers';
import { loadWasmCore } from './sync/wasmCore';
import type { Mode } from './syncLabel';

export interface Runtime {
  store: Store;
  /** The offline layer; null in online-only mode. */
  engine: Engine | null;
  core: Core | null;
  mode: Mode;
  wasmBootMs: number | null;
  /** Why there is no offline layer, in online-only mode. */
  problem: string | null;
}

/** Where `npm run wasm` puts the WebAssembly core, relative to the app. */
const CORE_URL = `${import.meta.env.BASE_URL}core/TheseusCore.mjs`;

/**
 * Starts the app's data layer: the WebAssembly core, the IndexedDB storage and the sync engine, with the store reading
 * and writing through them. If any of that cannot start (a browser without WebAssembly or IndexedDB, a core that did
 * not load) the app still works online-only against the REST API, says so, and records why for the diagnostics page.
 */
export async function createRuntime(): Promise<Runtime> {
  try {
    if (!(await acquireEngineLock())) {
      throw new Error(
        'Tasks is open in another window, which keeps the changes offline. Close that one to edit offline here.',
      );
    }
    const [{ core, bootMillis }, storage] = await Promise.all([loadWasmCore(CORE_URL), openIdbStorage()]);
    const engine = createEngine({
      core,
      storage,
      transport: createHttpTransport(),
      now: () => Date.now(),
      newId,
      schedule: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
    });
    await engine.start();
    void requestPersistentStorage();
    attachSyncTriggers(engine);

    const store = createStore(createEngineApi(engine, newId));
    // When a sync brings data the person did not make here (or refuses something), re-read what is on screen.
    let seen = engine.getRemoteVersion();
    let timer: ReturnType<typeof setTimeout> | undefined;
    engine.subscribe(() => {
      if (engine.getRemoteVersion() === seen) return;
      seen = engine.getRemoteVersion();
      clearTimeout(timer);
      timer = setTimeout(() => void store.refresh(), 50);
    });
    return { store, engine, core, mode: 'offline', wasmBootMs: bootMillis, problem: null };
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    console.error('Offline layer unavailable; running online only.', error);
    return {
      store: createStore(httpApi),
      engine: null,
      core: null,
      mode: 'online-only',
      wasmBootMs: null,
      problem,
    };
  }
}
