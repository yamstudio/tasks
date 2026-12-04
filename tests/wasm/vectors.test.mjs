// Runs tests/vectors/apply.json through the WebAssembly build of the core and compares with the expected
// results (which the C# core produces and checks). Usage: node --test tests/wasm/vectors.test.mjs
// TASKS_WASM_DIR points at the publish directory (default: src/Wasm/bin/Release/net11.0-netwasm/publish).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const publish = process.env.TASKS_WASM_DIR ?? path.join(root, 'src/Wasm/bin/Release/net11.0-netwasm/publish');
const { open } = await import(pathToFileURL(path.join(publish, 'browser/TheseusCore.node.mjs')).href);
const core = await open();
const { vectors } = JSON.parse(fs.readFileSync(path.join(root, 'tests/vectors/apply.json'), 'utf8'));

for (const vector of vectors) {
  test(vector.name, async () => {
    let state = null;
    const results = [];
    for (const op of vector.ops) {
      const result = JSON.parse(await core.apply(state === null ? null : JSON.stringify(state), JSON.stringify(op), vector.now));
      results.push(`${result.status}/${result.reason}`);
      if (result.status !== 'Rejected') state = result.state;
    }
    assert.deepEqual(results, vector.expect.results);
    assert.deepEqual(state, vector.expect.state);
  });
}

test('tick starts a fresh device and refuses garbage', async () => {
  const device = 'aaaaaaaa-0000-0000-0000-000000000001';
  assert.equal(await core.tick('', device, 1000), '0000000001000:000000:aaaaaaaa000000000000000000000001');
  assert.equal(await core.tick('garbage', device, 1000), '');
  assert.equal(await core.tick('', 'not-a-guid', 1000), '');
});

test('malformed input is a rejected result, never an exception', async () => {
  const result = JSON.parse(await core.apply('{"nope"', '{}', 1000));
  assert.equal(result.status, 'Rejected');
});
