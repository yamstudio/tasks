// Copies the published WebAssembly core into public/core/, where Vite serves it in development and copies it into the
// build (and the service worker precaches it). Publish it first: scripts/publish-wasm.zsh.
// Usage: node scripts/copy-wasm.mjs   (TASKS_WASM_DIR overrides where it reads from)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const from =
  process.env.TASKS_WASM_DIR ?? path.join(here, '../../Wasm/bin/Release/net11.0-netwasm/publish/browser');
const to = path.join(here, '../public/core');

if (!fs.existsSync(path.join(from, 'TheseusCore.mjs'))) {
  console.error(`No published core in ${from}. Run scripts/publish-wasm.zsh first.`);
  process.exit(1);
}
fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to, { recursive: true });
let bytes = 0;
for (const name of fs.readdirSync(from)) {
  // The Node host and the type declarations are for tests and editors, not for the browser.
  if (name.includes('.node.') || name.endsWith('.d.mts')) continue;
  fs.copyFileSync(path.join(from, name), path.join(to, name));
  bytes += fs.statSync(path.join(to, name)).size;
}
console.log(`Copied the core to public/core (${(bytes / 1024).toFixed(0)} KB, before compression).`);
