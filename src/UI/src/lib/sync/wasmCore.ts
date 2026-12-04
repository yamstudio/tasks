import type { Core } from './core';
import type { ApplyResult } from './wire';

/** The shape of the module NetWasm generates for `src/Wasm` (see `TheseusCore.d.mts` in its publish output). */
interface WasmModule {
  apply(stateJson: string | null, opJson: string, nowMillis: number): string;
  tick(lastClock: string, deviceId: string, nowMillis: number): string;
}

export interface WasmLoaded {
  core: Core;
  /** How long opening the module took, for the diagnostics page. */
  bootMillis: number;
}

/**
 * Opens the WebAssembly core. `moduleUrl` is the `TheseusCore.mjs` that `npm run wasm` copies next to the app (or
 * `TheseusCore.node.mjs` under Node). The module is imported by URL at run time, so the bundler never sees it.
 */
export async function loadWasmCore(moduleUrl: string): Promise<WasmLoaded> {
  const started = performance.now();
  const { open } = (await import(/* @vite-ignore */ moduleUrl)) as { open: () => Promise<WasmModule> };
  const wasm = await open();
  const bootMillis = performance.now() - started;
  const core: Core = {
    apply: (state, op, nowMillis) =>
      JSON.parse(
        wasm.apply(state === null ? null : JSON.stringify(state), JSON.stringify(op), nowMillis),
      ) as ApplyResult,
    tick: (lastClock, deviceId, nowMillis) => {
      const clock = wasm.tick(lastClock, deviceId, nowMillis);
      if (clock === '')
        throw new Error(`The core refused to tick (last clock "${lastClock}", device "${deviceId}").`);
      return clock;
    },
  };
  return { core, bootMillis };
}
