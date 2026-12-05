# Tasks: initial design

Status: draft v2, 2026-12-03 (updated after the first real export). Decisions marked **proposed** are not yet confirmed; **open** items are listed at the end. Companion documents: [`sync.md`](sync.md) (offline and sync) and [`import.md`](import.md) (export from Microsoft To Do and import).

Examples in this repository are invented. Never put real task content in any file here (see "Data safety").

## 1. Goals and non-goals

**Goals**
1. Replace Microsoft To Do for one user before it retires on 2027-06-30, keeping the full history with original timestamps.
2. Cover the original Wunderlist feature set and nothing more: lists, tasks, due date, star, notes, subtasks, done.
3. Work well on an iPhone, including with no or flaky connectivity, without ever losing an edit.
4. Own the data: a database I run, plus an automatic plain-text export that is independent of it.
5. Stay small enough to maintain alone for another decade.

**Non-goals** (deliberately absent): reminders and push notifications, sharing and collaboration, recurring tasks, attachments (unless the export shows real use), a native iOS app, multi-user accounts, an API for third parties.

## 2. Principles

- **Single user.** No user table, no tenancy, no sharing model. Access control is the sign-in in front of the app.
- **The server is the source of truth; devices hold a replica.** The UI always reads and writes the local replica; syncing is a separate step ([`sync.md`](sync.md)).
- **Boring technology.** Prefer what is already known and maintained. The one novel part (sync) is kept small, pure and heavily tested.
- **Never trapped.** Every release must be able to dump everything to documented, human-readable files.
- **History is data.** Created and completed times are real fields that the importer can set, not side effects of insertion time.

## 3. Architecture

```
 iPhone (installed PWA)                      Azure
 ┌───────────────────────────┐        ┌────────────────────────────┐
 │ React UI                  │        │ Entra sign-in (one account)│
 │   │ reads/writes          │        │   │                        │
 │ IndexedDB replica + outbox│  HTTPS │ ASP.NET Core API           │
 │   │ pure functions        │◄──────►│   │ same C# core library   │
 │ C# core (WASM)            │        │ Azure SQL                  │
 └───────────────────────────┘        └────────────────────────────┘
        ▲ same sign-in                           │
 Desktop browser / zsh CLI (later)               ▼ scheduled export
                                          plain-text backup (private)
```

The **core library** (C#, no I/O) holds the domain rules: applying operations, merging, clocks, validation. The server references it directly; the browser runs it compiled to WebAssembly with NetWasm (`src/Wasm`). Shared test vectors (`tests/vectors`) run against both the C# core and the WebAssembly build; if NetWasm ever fails on a real phone or is abandoned, the core is reimplemented in TypeScript against the same vectors.

## 4. Stack

| Part | Choice | Notes |
|---|---|---|
| Server | ASP.NET Core (current LTS or newer), EF Core | Known quantity; one controller or endpoint group per entity. |
| Database | Azure SQL, Basic tier to start | Throwaway Postgres 17 container (Podman) for development, guarded so tools refuse non-local databases. |
| UI | Svelte 5 (runes, no SvelteKit) + TypeScript (strict) + Vite, installable PWA | API client generated from `openapi.json` with oazapfts (gitignored, `npm run gen`). A framework-agnostic store (`src/lib/data/store.ts`) holds state, optimistic edits and stale-response guards; components only render it. The UI reads and writes through the offline layer (`src/lib/sync`: replica, outbox and sync loop around the C# Core compiled to WebAssembly with NetWasm); `src/lib/data/engineApi.ts` presents it to the store as the same `Api` the REST client implements, and the app falls back to the REST client (online-only, and says so) if the core cannot load or another window already runs the engine. Service worker by `vite-plugin-pwa` (Workbox) precaches the shell and the core. Auth is a TODO (Entra). iOS check pending. See `sync.md` |
| Sync core | C# class library, WASM in the browser | **Decided**: NetWasm, accepted risk (pre-1.0). Fallback: TypeScript port. |
| Local storage | IndexedDB (via a small wrapper) | Replica, outbox, metadata. |
| Auth | Entra sign-in restricted to the owner's personal Microsoft account | CLI later uses a revocable personal token stored outside the repo. |
| Hosting | Azure App Service plus Azure SQL | Infrastructure as code with Terraform, in two layers (`infra/identity/` applied by the owner from a laptop; `infra/` applied by CI after approval). **Open:** App Service tier. |
| Scripts | zsh | `emulate -L zsh`, `setopt err_exit no_unset pipe_fail`, `-n` and `-h` on anything that changes the system, idempotent, back up rather than overwrite. |

## 5. Data model

Every synced table has the same bookkeeping columns:

| Column | Meaning |
|---|---|
| `Id` | UUID, **generated by the client**, so creating offline works. |
| `CreatedAt`, `UpdatedAt` | UTC instants. The importer sets `CreatedAt` explicitly. |
| `DeletedAt` | Tombstone (null = alive). Rows are never physically deleted by the app. |
| `Seq` | `bigint`, stamped on every write from the one-row `Meta` counter (not a SQL `SEQUENCE`; see below). The sync cursor: "give me everything with `Seq` greater than N". |
| `Clocks` | JSON map of field name to hybrid logical clock (plus `_life` for the delete register); the per-field last-writer-wins state (see `sync.md`). |

### Entities

**`Folder`**: `Name`, `Rank` (nullable sort key, see `TaskList`). Groups lists in the sidebar (owner decision, 2026-12-05, reversing the earlier "no groups": the source app's list groups are not in the export API, so they could not be imported and are sorted by hand in the app). Flat, no nesting; a separate synced entity so renaming is one edit and an empty folder can exist. Deleting a folder tombstones only the folder: its lists and tasks are untouched, the lists keep their now-stale `FolderId`, and every client reads a `FolderId` that is not a live folder as "no folder".

**`TaskList`**: `Name`, `FolderId` (nullable: no folder), `Rank` (nullable sort key). Lists and folders have a manual order (owner decision, 2026-12-05, reversing 2026-12-03: the owner misses it from the app being replaced, and old lists must be able to sink out of sight). The sidebar shows the folders, each with its lists, then the lists in no folder; each of those groups is ordered by `Rank`, and whatever has no `Rank` (never placed by hand, newly created, or just moved into another folder) follows, by name. `Rank` is a plain-text key of 1 to 64 ASCII letters and digits, compared as text (not with the locale): a base-62 fraction, so a key can always be found between two others and moving an item rewrites only that item, which makes order an ordinary last-writer-wins field with no special sync rule (`src/UI/src/lib/data/rank.ts`: `rankBetween`, `planMove`). The first move in a group nobody has ordered gives every item in it a key, once, in the order shown; keys that grow long are rebuilt the same way. Equal keys (two devices placing at once) tie-break by id. Each folder and list row has a grip: pressing it and dragging reorders the row within its group (`src/UI/src/lib/sortable.ts`, pointer events so it works by touch; only the grip starts a drag, so scrolling and the drawer's edge swipe are unaffected). A drop is one `placeFolder` / `placeList` call in the store (one edit once the group is ordered; the first drop in an unordered group writes one edit per item), which already takes a destination folder. The store and `planPlace` are ready for dragging a list into another folder; `sortable.ts` is not: it handles one flat vertical container per instance (a drag is cancelled if rows change under it, or the app is hidden, resized or loses focus). Dropping into a folder needs one controller shared by all the containers, with drop targets on folder headers and collapsed folders; that is the later UI step, after which the "Move to folder" menu entry can go. Dragging is tested in Chromium (mouse and emulated touch) only; iOS Safari has not been tested by the suite. A "Reorder" menu (to the top, up one, down one, to the bottom) stays as the keyboard and screen-reader route. Tasks still have no manual order.

**`TaskItem`**: `ListId`, `Title`, `Notes` (nullable plain text; the export has no HTML notes), `DueDate` (a calendar date; the importer takes the date part of the export's due instants, see `import.md`), `Starred` (bool), `CompletedAt` (null = open). No manual order: open tasks sort by `CreatedAt` (direction to decide).

**`Step`** (subtask): `TaskId`, `Title`, `CompletedAt`. Flat checklist, one level. **Decided (2026-12-04): built after the first schema, before the importer (done: table `Step`, class `TaskStep`, since `Step` is a reserved word in other .NET languages).** The export uses subtasks very little, but the importer must preserve the structure of the imported data, so no import runs until `Step` exists. It is an additive migration.

**Not stored** (unused in the export, or the owner does not care): reminders, recurrence, attachments, categories, manual order of tasks, "My Day", list cosmetics, deleted tasks. The raw export keeps what the API exposes, so nothing is lost. Linked resources (links back to the source email on tasks created by flagging an email) are not imported (decided 2026-12-04).

### Relationships

```
Folder   1 ──< TaskList 1 ──< TaskItem 1 ──< Step      (a list's folder is optional)

Meta          one row: Seq counter, schema version, server clock   (no relations)
AppliedOp     OpId, DeviceId, AppliedAt              (no FK; idempotency log)
ImportMap     EntityId (key), Kind + SourceId unique (soft pointer to any entity)
```

The only foreign keys are `TaskList.FolderId` (nullable), `TaskItem.ListId` and `Step.TaskId`, with no cascades: deletion is tombstoning. Every synced table carries the bookkeeping columns above.

### How `Seq` is assigned

A SQL sequence would break the cursor: a transaction can take Seq 5, a second takes Seq 6 and commits, a client syncs up to 6, and then 5 commits and is never delivered. Instead every write takes `UPDATE "Meta" SET "Seq" = "Seq" + n WHERE "Id" = 1 RETURNING "Seq"` **inside the same transaction as the rows**. The counter row's lock is held until commit, so writers are serialized and `Seq` order equals commit order; one user and tiny transactions make the lost concurrency irrelevant. Rules:

- One choke point: `TasksDbContext.SaveChangesAsync` stamps every added or modified synced row. Raw SQL and `ExecuteUpdate` on synced tables are forbidden.
- A unit of work that reads before it writes (the sync endpoint) starts with `BeginSerializedWriteAsync`, which takes the counter lock first, so no one holds row locks while waiting for the counter (deadlock).
- Reads never see uncommitted rows (Postgres read committed is multi-version, nothing to switch on); the cursor a client stores is the highest `Seq` it actually received.
- `SeqConcurrencyTests` runs stalled concurrent writers against a cursor reader on a real Postgres; it fails if the counter is taken outside the transaction.

### Infrastructure tables

- `AppliedOp(OpId, DeviceId, AppliedAt)`: idempotency record for sync operations.
- `ImportMap(EntityId, Kind, SourceId)`: maps Microsoft Graph ids to our ids so re-importing is idempotent and an incremental final import is possible. Graph ids are case-sensitive and many differ only by case, so `SourceId` has a binary collation and uniqueness is a unique index on `(Kind, SourceId)`; the entity id is the key because EF's identity map would otherwise fold ids that differ only by case.

### Rules

- Completed tasks stay in `TaskItem` with `CompletedAt` set. The UI shows them collapsed per list, loaded on demand.
- The dataset is small for a database, so the replica syncs everything, completed history included. The size problem is in the UI instead: the owner has one very large list (design target: lists of several thousand items, mostly completed, must stay instant on a phone), so completed items are folded and loaded on demand, and long lists are virtualized.
- Tasks migrated from Wunderlist into Microsoft To Do carry the **migration day** as their creation time; the original creation times are not recoverable from the API. Completion times are preserved. Import creation times as they are, with no flag (decided 2026-12-04).
- Titles are trimmed, non-empty and length-limited. Due dates are dates. These checks live in the core library, so the client and server cannot disagree.
- Search starts as a simple case-insensitive substring match; full-text search only if it proves slow.

## 6. API

Stage 1 (online): plain REST under `/api`, implemented in `src/WebApi/Api`: lists (`/api/lists`), tasks (`/api/tasks`) and steps (`POST /api/tasks/{id}/steps`, `/api/steps/{id}`), each with get, create, `PATCH` and delete (tombstone). `GET /api/tasks?listId=&includeCompleted=&q=&limit=&offset=` returns `{ items, hasMore }`: open tasks first, completed ones (only with `includeCompleted=true`) newest first. A tombstoned entity, and the children of one, read as 404.

- **One rules path.** Every write is turned into Core operations (create, one set per field, delete) and applied by `OpApplier`, through `RowMapper` (rows to `EntityState` and back) inside `BeginSerializedWriteAsync`. Rejections are 400 problem details named after the Core's reason; a missing parent in a body is `Invalid reference`.
- **`PATCH` is JSON Merge Patch.** An absent property is left alone; a property that is present, even as `null`, is written (`"dueDate": null` clears it). An empty patch writes nothing and takes no `Seq`.
- **Server clock.** A REST call has no client clock, so the server stamps one. It lives in `Meta.ServerClock` (never goes backwards, advanced inside the write transaction) and is first moved past every clock already stored on the entity being edited, so an edit made through the API is never silently lost to a device whose clock runs fast. The server's clocks use a fixed device id (`EntityWriter.ServerDevice`).
- **Contract.** The API's OpenAPI document is committed as `src/WebApi/openapi.json`, and a test fails when the API drifts from it (`UPDATE_OPENAPI=1` rewrites it). The TypeScript client is generated from that file (oazapfts and `fetch`; the UI that uses it comes later) and is not committed. `/api/sync` is not generated: its wire format is `Core/Sync/SyncJson.cs` and the shared vectors.

Stage 2 (offline), implemented in `src/WebApi/Api/SyncEndpoint.cs`: `POST /api/sync` with `{ deviceId, cursor, ops[] }` (at most 500 operations, in the Core's wire JSON), returning `{ schemaVersion, results[], changes[], cursor, hasMore }`. One serialized transaction applies the operations under the Core's rules; `AppliedOp` makes a resent operation a `Duplicate`; a refused operation (`Rejected` with the Core's reason) does not block the others and is not remembered. A task or step must point at a parent that exists, deleted or not. `changes` are rows with `Seq` above the cursor, at most 500 per response (`hasMore` says to ask again). Details in [`sync.md`](sync.md).

Rules: the API has no user model. It must never be reachable outside the sign-in layer, and tombstoning (not SQL `DELETE`) is the only deletion path.

## 7. Authentication

Entra sign-in in front of the whole app, limited to one personal Microsoft account. Risks to verify in the spike: sign-in redirects inside an iOS Home Screen web app (cookies can be isolated from the browser's), and how API calls authenticate while the app runs offline. Fallback if the sign-in flow is unworkable in an installed iOS app: a longer-lived app token issued after one sign-in and stored by the app, with a server-side revoke.

**Expired sign-in (decided 2026-12-04).** The host's sign-in answers an expired session with a redirect to the login page, not a 401. The sync transport does not follow redirects: a redirect, or a web page where JSON was expected, becomes a 401, the engine records an `auth` problem ("Signed out: sign in to sync"), keeps everything it has and retries, and Diagnostics offers a full-page "Sign in again" link. Pending changes are never dropped because of it. The online-only REST client does not do this yet.

**Hosting and the database guard.** One App Service serves the API and the built UI (a `static` folder next to the app; `TASKS_UI_ROOT` overrides it). Only the bundler's hashed files under `/assets` are cached for good; the shell, service worker, manifest and WebAssembly core are revalidated each time. A database counts as local when its host is a loopback address, `localhost` or a unix-socket directory (a path starting with `/`; production is a socket). Anything else is allowed only with `TASKS_ALLOW_REMOTE_DB=1` for one command; the ASP.NET environment name plays no part. The app signs in to Azure SQL with its managed identity (`Authentication="Active Directory Default"`, the driver's Azure extension package is a dependency).

The CLI (late) authenticates with a revocable personal token kept in `~/.config/`, never in the repository.

## 8. Offline and sync

Summarized here, specified in [`sync.md`](sync.md): local replica plus outbox in IndexedDB, idempotent operations with unique ids, per-field last-writer-wins using hybrid logical clocks, tombstones, the greatest clock decides edit-versus-delete (decided 2026-12-04), rebasing pending operations over fresh server state, and a visible pending-changes indicator. The app must be installed to the Home Screen on iOS, which is where storage is durable.

## 9. Import from Microsoft To Do

Specified in [`import.md`](import.md): a read-only export script (Microsoft Graph, device-code sign-in, no stored tokens, raw JSON kept outside the repo), then an importer that reproduces the original created and completed times and is idempotent. This is step zero and has the deadline.

## 10. Backup and export

A database is not a backup: the cheap tiers have short point-in-time restore, and a sync bug can corrupt data quietly. A scheduled job writes a complete dump (JSON, plus a readable markdown rendering) to a **private location outside this repository and outside the database** (**open**: private repo or storage account with retention). Restoring from the dump is a tested path, not an assumption. The dump format is documented here once settled, so any future tool can read it.

## 11. Environments and repository layout

- **Dev:** WSL2 (Arch), zsh. A Podman Postgres container managed by `scripts/dev-db.zsh`; the API refuses non-local databases at startup unless running in the real environment.
- **Production:** App Service plus Azure SQL, deployed only from GitHub Actions on an owner-published release; merging does not deploy. No cloud credentials stored in GitHub (OIDC).

Layout:

```
README.md  CLAUDE.md
docs/            design  sync  import  releasing  identities  migrations
infra/           Terraform: identity/ (laptop) and the app layer (CI, after approval)
scripts/         export-todo  convert-export  dev-db  dev-api  publish-wasm  test-wasm  check-no-data ...
src/Core/        sync and domain rules (C#, no I/O)
src/Wasm/        the Core compiled to WebAssembly (NetWasm) for the browser
src/WebApi/      ASP.NET Core API, EF Core, migrations, openapi.json
src/Importer/    reads the converted export, writes the database
src/UI/          Svelte PWA (offline layer in src/lib/sync)
tests/           Core.Tests  WebApi.Tests  vectors/ (shared by C# and WASM)  wasm/  *.test.zsh
.github/         workflows (ci, deploy, infra-plan, verify-prod-db) and composite actions
```

## 12. Testing and CI

- Logic gets tests in the same change as the code.
- **Core:** pure unit tests, including property-style tests (any order of delivery converges) and a fault-injecting fake server (dropped responses, duplicates, reordering, two devices).
- **API:** integration tests against a real Postgres container and the real migrations, one fresh database per run.
- **Importer:** synthetic export fixtures shaped like the Graph payloads. No real data in fixtures, ever.
- **UI:** pure logic and the store are unit tested (Vitest); rendered behavior is covered by Playwright end-to-end tests against a scratch database at desktop and phone-emulation widths (Chromium; WebKit and real iOS are not covered, so iOS-specific changes get a manual check on a phone). Look at the result with a screenshot for visual changes.
- **CI** on every PR and push to `master`: the `shell`, `terraform`, `dotnet` and `ui` jobs (build with warnings as errors, format check, tests, type check, lint, e2e). Those four are the required checks.

## 13. Delivery plan

| Phase | Deliverable | Notes |
|---|---|---|
| 0 | Context, design, guardrails, CI, identity layer | **Done** |
| 1 | Export script and report | **Done 2026-12-03** (one-time, raw JSON kept outside the repo) |
| 2 | Schema, importer, core, REST API | **Done** (sync-ready model from day one) |
| 3 | PWA (online-first), deploy, cut over | PWA and deploy **done** (v0.1.0, 2026-12-04); the cutover (production import) is the owner's step |
| 4 | WASM spike, then the offline layer | **Done**: spike, offline layer (`sync.md` section 13) and the iOS check on the live site (2026-12-04) |
| 5 | Backup job | **Open**; required before the production import |
| 6 | zsh CLI | Thin API client, last |

Cutover: freeze To Do edits, take a final export, run an incremental import (idempotent through `ImportMap`), verify counts, then switch.

## 14. Data safety

This repository is **public**. The owner's real data (imported or created later) must never reach it.

- No real task content (titles, list names, notes, dates, counts) in committed files, fixtures, commit messages, PR titles or bodies, issues, CI logs or screenshots.
- Raw exports, tokens, tenant and client ids, connection strings and backups live outside the working tree (for example `~/.local/share/tasks/`, `~/.config/tasks/`), with restrictive permissions. Never print or commit them.
- Keep the raw JSON export untouched as the backup before any conversion. Convert copies, never originals.
- `.gitignore` and a pre-commit check block likely data and secrets. Reports from the export script print aggregate counts locally only.
- No script runs against a non-local database unless explicitly allowed by the owner.

## 15. Open questions

Resolved by the first export (2026-12-03), in general terms: notes are plain text; due dates are date-only; subtasks are almost unused; no recurring tasks, categories or attachments; reminders exist but are not modeled; some tasks carry links back to source emails; one list is very large; migrated tasks share a creation day (originals lost).

1. ~~Linked resources~~ Decided: not imported. ~~`Step`~~ Decided: built before the importer. (No open importer questions remain.)
2. ~~Marking migration-day creation times~~ Decided: import as is, no flag.
3. ~~Edit versus delete conflict rule~~ Decided 2026-12-04: the greatest clock decides (`sync.md` section 3).
4. ~~App Service tier; Azure SQL tier~~ Decided: Azure SQL Basic, App Service Linux B1.
5. Backup destination and retention.
6. ~~Sign-in behavior inside an installed iOS web app~~ Checked on the live site, 2026-12-04: works.
7. ~~Size and load time of the WASM runtime on the phone~~ Spike done; decided (accepted risk) to ship the C# core as WebAssembly with a TypeScript fallback (`sync.md` section 8).
8. Name and shape of the CLI command (alias to be decided).
