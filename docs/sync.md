# Offline editing and sync

Status: draft v1, 2026-12-02; implemented 2026-12-04 (section 13). This is the one hard part of the app, so it is specified in detail and kept small. Read [`design.md`](design.md) first.

## 1. What it must guarantee

1. **No lost edits.** Anything the user typed survives app kills, crashes, dead zones and eviction of nothing but unsynced work.
2. **Convergence.** All devices end in the same state, whatever order operations arrive in and however often they are retried.
3. **Honest UI.** The user can always see whether changes are waiting to sync.
4. **Simple conflicts.** One person, two devices: conflicts are rare and resolved by fixed rules, not dialogs.

## 2. Model

Offline-first with a server as the authority.

- Each device holds a **replica** of the data and an **outbox** of operations not yet acknowledged by the server.
- The UI reads only the replica and writes only by creating operations.
- The server holds the canonical state, assigns each change a monotonically increasing `Seq`, and tells devices what changed since the last `Seq` they saw (the **cursor**).

### Operations

An operation is a small, self-describing change:

```
{ opId, deviceId, clock, baseSeq, kind, entity, entityId, field?, value? }
kind: create | set | delete
```

- `opId`: UUID, the idempotency key.
- `clock`: a hybrid logical clock (below).
- `baseSeq`: the cursor the device had when it made the change. **Reserved:** the conflict rules below are decided by clocks alone and do not use it; it may be dropped before the sync layer ships.
- `create` carries the initial field values; `set` changes one field; `delete` tombstones the entity.

### Hybrid logical clocks

A clock value is `(wallMillis, counter, deviceId)`, compared in that order. A device sets its clock to `max(local wall time, last clock seen) + counter bump` on every operation and whenever it receives server data. This keeps ordering sane even if a phone's clock is wrong: a device cannot generate a clock smaller than anything it has already seen, and a wildly wrong future clock is rejected by the server (bounded drift).

## 3. Conflict rules

| Situation | Rule |
|---|---|
| Two `set`s on the same field | The one with the greater clock wins (per-field last writer wins). Fields are independent: editing the title on the phone and the due date on the desktop both survive. |
| Same operation delivered twice | The second is acknowledged and ignored (`AppliedOp`). |
| `set` or `create` versus a `delete` of the same entity | **The greatest clock decides** (decided 2026-12-04, replacing "edit wins via `baseSeq`"). Whether an entity is deleted is a register holding the greatest clock among its create, set and delete operations: an edit later than the delete revives it, an edit earlier than the delete is stored in the fields but does not revive it, and a delete older than an edit does not delete. The typed text of an earlier edit is therefore never lost, only hidden with the deleted entity. Order-independent, so it needs no server state. |
| A child (step, task) whose parent is deleted | Nothing revives the parent implicitly. The child is hidden with it; only an operation on the parent itself revives it. |
| `delete` of something already deleted | No-op. |
| Operation for an unknown entity (non-`create`) | Rejected with a clear error; the client reports it in a "sync issues" list and keeps the operation for inspection, not silently dropped. |
| Manual order | Lists and folders only: an optional `Rank` text field (`docs/design.md` section 5), merged last-writer-wins like any other field; a move rewrites one item, so concurrent moves of different items never conflict. Tasks have no manual order (owner decision, 2026-12-03). |

No rule needs user interaction. Anything the rules reject appears in a visible sync-issues list rather than being discarded.

## 4. Server algorithm (`POST /api/sync`)

Input: `{ deviceId, cursor, ops[] }`.

1. For each op, in order, inside one database transaction per request:
   - If `opId` is in `AppliedOp`, record "already applied" and continue.
   - Validate with the core library. If invalid, record a rejection with a reason and continue (one bad op must not block the rest).
   - Apply under the conflict rules, stamping `Seq` from the `Meta` counter on every row it touches (the transaction starts by taking the counter lock; see `design.md` section 5). Insert `AppliedOp`.
2. Read all rows with `Seq` greater than `cursor` (including tombstones).
3. Return per-op results, the changed rows, and the new cursor.

A request that fails partway is rolled back and simply retried by the client; idempotency makes that safe.

## 5. Client algorithm

**Local write** (one IndexedDB transaction): apply the operation to the replica, append it to the outbox, and update the clock. Atomic, so a crash cannot leave one without the other. The pure core computes the new state first; JS then persists it.

**Sync loop** (triggers: app open, regaining focus, the `online` event, after a local write while connected, and periodically while open):
1. Send the outbox (oldest first) with the current cursor.
2. On a successful response: remove acknowledged and rejected-with-reason operations (rejections go to the sync-issues list), store the server's changes into the replica, advance the cursor.
3. **Rebase:** the visible state is the server state with all still-pending outbox operations replayed on top, so an offline edit never visually reverts when newer server data arrives.
4. On a timeout or network error: treat the outcome as **unknown**. Keep every operation, retry with backoff. `navigator.onLine` is not trusted; only completed requests count.

iOS has no background sync: changes made with no signal upload the next time the app is opened with signal.

## 6. Failure scenarios (each becomes a test)

| Scenario | Expected result |
|---|---|
| Request reaches the server, response lost | Client resends; server recognizes the `opId`; no duplicate effect. |
| App killed mid-sync | Outbox is intact; next launch resumes. |
| App killed between "apply to replica" and "append to outbox" | Impossible by construction (one transaction). |
| Phone offline for days, desktop edits meanwhile | Phone's ops apply by the rules on reconnect; both sets of edits survive unless the same field was edited on both (greater clock wins). |
| Same field edited on both devices offline | Greater clock wins; the loser is overwritten (acceptable for one user). |
| Edit offline on phone, delete on desktop | The later clock decides: an edit made after the delete revives the task; an edit made before it stays on the deleted task. |
| Phone clock is days ahead | Server rejects operations beyond the drift bound, and the client shows a clear "check your device clock" issue. |
| Local storage evicted | Only unsynced operations are lost; the replica is rebuilt from the server. Mitigations: install to the Home Screen, request persistent storage, sync promptly, show the pending count. |
| Server schema newer than the cached app | The sync response carries a version; the client refuses to sync and prompts for an update instead of corrupting data. Any change to the synced entities or fields (a new entity, a new field) bumps `Meta.SchemaVersion` (the seed in `TasksDbContext`, applied by the migration) and `SCHEMA_VERSION` in `src/UI/src/lib/sync/wire.ts` together. Folders made it 2. |
| Reordered or duplicated delivery in any combination | Same final state (property test). |

## 7. Client storage

IndexedDB stores: `replica` (folders, lists, tasks, steps keyed by id, tombstones included), `outbox` (operations in order), `meta` (device id, clock, cursor, schema version, last-synced time, sync issues). The Cache API (via the service worker) holds only the app shell, including the WASM runtime, so the app opens with no network.

### iOS notes (verify in the spike on the real device)

- A page in a browser tab can have its storage evicted after about a week of non-use. An app added to the Home Screen has its own, more durable storage. Every iOS browser, including Edge, uses WebKit here. Installing is a setup step, and the app should detect it is running in a plain tab and say so.
- Storage inside the installed app is separate from the browser's, so the first launch syncs from scratch.
- Sign-in inside an installed iOS web app can behave differently from a tab (see `design.md` section 7).

## 8. The core library and WASM

The core is pure C#: `Apply(state, op)`, clock functions, validation, rebase. No I/O, no clocks read from the system (time is passed in), no randomness (ids are passed in), so it is deterministic and testable. The server calls it directly; the browser calls it through the .NET WebAssembly runtime with data crossing as JSON strings.

**Implemented** in `src/Core/Sync`: `Hlc` (clock, `Send`, `Receive`, fixed-width string form that sorts like the clock), `Op` and `FieldValue` (a closed set of value types), `FieldRules` (fields per entity, required fields, validation and normalization: titles trimmed, empty notes become null, instants cut to milliseconds), `OpApplier.Apply` (the conflict rules; returns the new state, whether anything changed, which fields changed, or a rejection reason) and `ClocksJson` (the `Clocks` column: field name to clock string, plus `_life` for the delete register). Never-written fields have no clock, so an imported row's `{}` is older than any real operation. Referential checks (does the parent exist) are the caller's foreign keys, not Core's. Tests include FsCheck property tests: any delivery order with duplicates converges, and the result matches a clock-maximum oracle.

**Decided: NetWasm.** `src/Wasm` compiles the Core sources into one module and exports `apply` and `tick`, strings in and out (the JSON of `Core/Sync/SyncJson.cs`). `scripts/test-wasm.zsh` publishes it and runs `tests/vectors/apply.json` against it; the C# core runs the same file. Desktop Chromium results from the comparison spike (same Core, 200 generated scenarios, byte-identical output): NetWasm about 284 KB Brotli, about 85 ms to boot, about 1 ms per scenario; Mono interpreter 1.5 MB and about 6 ms; Mono AOT 2.0 MB and about 2.4 ms. NetWasm is pre-1.0 and the risk is accepted. The repo uses one .NET SDK for everything (`global.json`), installed from Microsoft's `dotnet-install` script into `~/.dotnet`; the distro package is not used. Still to verify on the phone with the first deployed PWA shell: measure the runtime download size and cold start, confirm the service worker caches it for offline use, and check the airplane-mode edit, kill, reopen and later sync sequence. If it fails, port the core to TypeScript and keep both implementations honest with shared JSON test vectors.

## 9. UI states

- A pending count ("3 changes waiting") and a last-synced time, always reachable.
- A sync-issues list for rejected operations, with the operation visible and a way to discard or retry.
- A "update available" prompt when the cached app and the server disagree on schema.
- No spinner-and-block: every action completes locally and immediately.

## 10. Testing

- Pure core tests: each conflict rule, clock behavior, rebase, validation.
- Property tests: random operation sequences delivered in random orders, with duplicates, to two or three simulated devices always converge to the same state.
- A fault-injecting fake server for the client loop: drop responses, duplicate requests, delay, reorder, return errors.
- API integration tests of `/api/sync` against a real database.
- No real data in any test.

## 11. Staging

1. The data model is sync-ready from the start (client ids, clocks, tombstones, `Seq`), and the online-only app writes through the same core rules.
2. After the spike, add the replica, outbox and sync loop. This ships only when the fault tests pass.
3. Do not add features to the sync layer. Anything not in this document is out of scope for it.

## 12. Inspiration

The per-object revision idea (a write must name the version it is based on, so stale writes are detected) is how Wunderlist's public API handled concurrent updates; here per-field clocks play that role: they resolve every concurrent write without rejecting any.

## 13. As built (2026-12-04)

**Server.** `POST /api/sync` (`src/WebApi/Api/SyncEndpoint.cs`, tests in `SyncTests`): section 4, with a 500-operation cap per request, pages of 500 changed rows (`hasMore`), per-operation results (`Applied`, `Unchanged`, `Duplicate`, `Rejected` with reason), and `schemaVersion`. A refused operation is not stored in `AppliedOp`, so it can be corrected and sent again under the same id.

**Client** (`src/UI/src/lib/sync`). `createEngine` holds the last state the server sent for each entity (persisted) and the outbox (persisted); what the person sees is the first with the second replayed on top, recomputed for the entities a sync touched. This is the rebase of section 5, and it also makes a refused operation simply disappear from the screen. A local write runs the Core's `apply`, refuses what the Core refuses (nothing is stored), and otherwise queues the operation, persists it with the new clock in one IndexedDB transaction, and asks for a sync after 150 ms. The loop is single-flight, sends the oldest 500 operations, treats any failure as "outcome unknown" (everything kept, retry after 1, 2, 4 ... 60 s), and stops with a prompt to update if the server's `schemaVersion` is newer than the app's. `Core` is an interface: the app passes the WebAssembly module (`wasmCore.ts`), tests pass a small stand-in and, when the core has been published locally, the real module too. No conflict rule lives in the engine.

**Triggers** (`triggers.ts`): app open, `online`, window focus, the page becoming visible, and every 60 s while visible; each calls `syncNow`, which cancels a pending retry timer. iOS has no background sync.

**Reading and writing from the UI.** `engineApi.ts` implements the store's `Api` over the engine, so the store, the components and their tests did not change. `apiContract.test.ts` runs one set of expectations against the in-memory fake and against the engine API (with both cores), so the two cannot drift. When a sync brings data the person did not make here, the store refreshes what is on screen without resetting the selection.

**One window.** Only one window may run the engine (a Web Lock, `tabLock.ts`): two would share one IndexedDB and one device id with separate clocks. A second window runs online-only, against the REST API, and says so.

**Fallback.** If the core, IndexedDB or the lock is unavailable, the app runs online-only through the REST client; the sync indicator says "Online only" and the diagnostics page says why.

**Shell.** The service worker (`vite-plugin-pwa`, Workbox `generateSW`, prompt-to-update) precaches the build and `public/core/` (the WebAssembly core, copied by `npm run wasm`); it never handles `/api`. The sync indicator (sidebar) and the diagnostics page (`#/diagnostics`) show pending changes, last sync, problems, refused changes (send again or dismiss), the core's start-up time and a self-test, install state, storage persistence and the service worker.

**Tests.** `SyncTests` (server); `engine.test.ts` (the section 6 scenarios, plus a seeded convergence fuzz with three devices, skewed clocks and dropped requests and responses; run with the stand-in core and the real one); `idbStorage.test.ts` (atomic batches, on `fake-indexeddb`); `apiContract.test.ts`; `engineApi.scale.test.ts` (6000 tasks); and `e2e/offline.spec.ts` in a real browser: edits with no network, reload offline from the service worker, sync on return, two devices through the real API, a second window, the diagnostics page, and the online-only fallback.

**Constraints found.** Service workers and `crypto.randomUUID` need a secure context, so the offline layer needs HTTPS (or `localhost`); over plain http the app still works but without a service worker. Files in `public/core/` are integrity-checked by the module: they must never be reformatted (they are in `.prettierignore` and the lint ignores). The core is copied there by `npm run wasm` (publish with `scripts/publish-wasm.zsh`) and is gitignored; CI publishes it before the tests and the e2e run.

### The iOS check (passed on the live site, 2026-12-04)

Aim: confirm on a real iPhone, in the installed app, what section 8 lists. It passed against the deployed app; this procedure stays as the way to repeat it (for example after a change that touches the service worker, the WebAssembly loader or the drawer). Use a scratch database with invented data, never the dev database, and never expose the dev database to the internet (a local API has no sign-in; Easy Auth exists only on the hosted site).

1. `npm run wasm` in `src/UI`, then `scripts/dev-api.zsh -d tasks_ios -r -p 5291` and, in `src/UI`, `TASKS_UI_PORT=5276 TASKS_API_URL=http://localhost:5291 npm run build && npx vite preview --host` (the preview proxies `/api`).
2. Put an HTTPS URL in front of the preview (a tunnel or `tailscale serve`; the owner's choice, because it makes the scratch app reachable from outside).
3. On the phone: open the URL in Safari, Share, Add to Home Screen, open the installed app.
4. Open the diagnostics page: the core should start (note the time and download behaviour), the self-test should pass, "Installed app" should read yes, storage should be kept. Create a list and tasks.
5. Airplane mode: add and complete tasks, force-quit the app, reopen it still in airplane mode (the shell and the data must load), confirm the pending count, turn the network on and confirm it syncs.
6. If the core fails to load or the self-test fails on iOS, the fallback is the TypeScript port with the shared vectors (section 8).
