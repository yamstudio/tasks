import fs from 'node:fs';
import path from 'node:path';

import type { Core } from './core';
import { testCore } from './testSupport';
import { loadWasmCore } from './wasmCore';

// Tests run against a small stand-in for the Core everywhere, and against the real WebAssembly build too when it has
// been published locally (scripts/test-wasm.zsh, or `dotnet publish src/Wasm -c Release` with a new enough SDK).
// Importing this needs Vitest's node environment: the module's digest check fails under jsdom.
const wasmDir =
  process.env.TASKS_WASM_DIR ??
  path.resolve(__dirname, '../../../../Wasm/bin/Release/net10.0-netwasm/publish/browser');
const wasmEntry = path.join(wasmDir, 'TasksCore.node.mjs');

export const cores: [string, Core][] = [['stand-in core', testCore]];
if (fs.existsSync(wasmEntry)) {
  cores.push(['WebAssembly core', (await loadWasmCore(wasmEntry)).core]);
}
