# Offline editing and sync

Status: draft v1, 2026-12-02. This is the one hard part of the app, so it is specified in detail and kept small. Read [`design.md`](design.md) first.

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
- `baseSeq`: the cursor the device had when it made the change. It tells the server what the device had *seen*, which is how concurrent changes are recognized.
- `create` carries the initial field values; `set` changes one field; `delete` tombstones the entity.

### Hybrid logical clocks

A clock value is `(wallMillis, counter, deviceId)`, compared in that order. A device sets its clock to `max(local wall time, last clock seen) + counter bump` on every operation and whenever it receives server data. This keeps ordering sane even if a phone's clock is wrong: a device cannot generate a clock smaller than anything it has already seen, and a wildly wrong future clock is rejected by the server (bounded drift).

## 3. Conflict rules

| Situation | Rule |
|---|---|
| Two `set`s on the same field | The one with the greater clock wins (per-field last writer wins). Fields are independent: editing the title on the phone and the due date on the desktop both survive. |
| Same operation delivered twice | The second is acknowledged and ignored (`AppliedOp`). |
| `set` or `create` concurrent with a `delete` of the same entity (the editing device had not seen the delete, i.e. `baseSeq` is lower than the delete's `Seq`) | **Edit wins**: the tombstone is cleared. **Proposed**; see design open question 4. Losing typed text is worse than a stray task. |
| `set` or `create` of a child under a tombstoned parent, concurrently | The same rule: the parent is revived. |
| `delete` of something already deleted | No-op. |
| Operation for an unknown entity (non-`create`) | Rejected with a clear error; the client reports it in a "sync issues" list and keeps the operation for inspection, not silently dropped. |
| Manual order | Not modeled (owner decision, 2026-12-03): lists and tasks have no manual order, so there is no position field to conflict. |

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
| Edit offline on phone, delete on desktop | Edit wins; the task reappears. |
| Phone clock is days ahead | Server rejects operations beyond the drift bound, and the client shows a clear "check your device clock" issue. |
| Local storage evicted | Only unsynced operations are lost; the replica is rebuilt from the server. Mitigations: install to the Home Screen, request persistent storage, sync promptly, show the pending count. |
| Server schema newer than the cached app | The sync response carries a version; the client refuses to sync and prompts for an update instead of corrupting data. |
| Reordered or duplicated delivery in any combination | Same final state (property test). |

## 7. Client storage

IndexedDB stores: `replica` (lists, tasks, steps keyed by id, tombstones included), `outbox` (operations in order), `meta` (device id, clock, cursor, schema version, last-synced time, sync issues). The Cache API (via the service worker) holds only the app shell, including the WASM runtime, so the app opens with no network.

### iOS notes (verify in the spike on the real device)

- A page in a browser tab can have its storage evicted after about a week of non-use. An app added to the Home Screen has its own, more durable storage. Every iOS browser, including Edge, uses WebKit here. Installing is a setup step, and the app should detect it is running in a plain tab and say so.
- Storage inside the installed app is separate from the browser's, so the first launch syncs from scratch.
- Sign-in inside an installed iOS web app can behave differently from a tab (see `design.md` section 7).

## 8. The core library and WASM

The core is pure C#: `Apply(state, op)`, clock functions, validation, rebase. No I/O, no clocks read from the system (time is passed in), no randomness (ids are passed in), so it is deterministic and testable. The server calls it directly; the browser calls it through the .NET WebAssembly runtime with data crossing as JSON strings.

**Spike (before committing):** a toy function compiled to WASM and called from a Vite React page on the real phone. Measure the runtime download size and cold start, confirm the service worker caches it for offline use, and check the airplane-mode edit, kill, reopen and later sync sequence. If it fails, port the core to TypeScript and keep both implementations honest with shared JSON test vectors.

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

The per-object revision idea (a write must name the version it is based on, so stale writes are detected) is how Wunderlist's public API handled concurrent updates; `baseSeq` plays a similar role here, and per-field clocks reduce how often it matters.
