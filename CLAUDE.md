# CLAUDE.md

## What this is
Tasks: a personal to-do app for one user. Lists, tasks, due date, star, notes, subtasks, done; an installable phone PWA that works offline, a .NET server and Postgres, hosted on **union** (a shared single-VM platform, public repo `yamstudio/union`). Premise in `README.md`; design in `docs/design.md`, `docs/sync.md`, `docs/hosting.md`. Read those before designing anything.

## Data safety rules (read first)
- **This repo is public. Never leak the owner's real to-do data**: no task titles, list names, notes, dates or counts in committed files, fixtures, commit messages, PR titles or bodies, issues, CI logs, screenshots or comments. Fixtures and examples are invented.
- **Never write real tenant, subscription, client or object ids, host names or the domain** in anything tracked or public. The data guard accepts only all-zero GUID placeholders; compute test ids instead of writing GUID literals.
- Exports, dumps, tokens, ids, connection strings and backups live **outside the working tree** (`~/.local/share/tasks/`, `~/.config/tasks/`), mode 700/600. Never print or commit them. Keep original exports untouched; convert copies.
- Never run anything against a non-local database or the host without the owner's explicit say-so. Never merge, release, deploy or touch cloud resources unasked.
- `terraform.tfvars`, `backend.hcl` and state are gitignored and never pasted anywhere public.
- No client secret, key or password anywhere. All auth is Entra (sign-in and deploy).

## Status
- Production runs on union (`docs/releasing.md`).
- **The owner's data has not been loaded into production yet.** It is a one-time, owner-run step with tooling outside the repo; the load refuses a non-empty database, so nothing may write to production until it is done. Remove this item afterwards.
- Open: union's offsite backup and a proven restore; the installed-app check on a phone (`docs/sync.md`); dropping the unused `ImportMap` table (only after the data load).
- Cleanup backlog, in small themed PRs: accessibility; repo hygiene; a modern-C# pass (enums, options class, projections, `internal` types, central package versions); splitting `store.ts` and its tests. More in `docs/design.md` section 12.

## Decisions to keep
- A deliberately small data model: folders, lists, tasks, steps, notes, star, due date, done; a manual order for folders and lists only. No reminders, recurrence or attachments.
- The UI must stay instant on lists of several thousand items, mostly completed.
- `Seq` comes from a one-row `Meta` counter taken inside the write transaction (`docs/design.md` section 5), never a sequence.
- Union: pin its actions by commit sha; keep the deploy action's `show-log` at `failure` (public logs); never recreate the deploy identity (`prevent_destroy`); trusted Postgres extensions only. Union's repo is read-only from here; send gaps to the owner or a union session.

## Working preferences (from the owner)
- **A question gets an answer in text.** Change files, commit or push only when asked.
- **Keep effort on the app.** One-off tooling stays small and untested; no fake services for throwaways. Real tests for C# and UI logic, in the same change as the code.
- **Do not over-slice PRs.** Prerequisites that belong together (for example Terraform plus the resources it needs) go in one PR.
- **Ask before settling anything with a real tradeoff**, options and a recommendation first.
- **Merge only when told** ("merge"). Before reporting CI green, confirm the run is for the PR's head commit.
- The data guard has already caught real mistakes; never bypass it, fix the file.

## Layout
Overview in `docs/design.md` section 10.
- `scripts/check-no-data.zsh`: blocks staged paths and content that look like real data or secrets (`-a` scans all tracked files). `scripts/setup-hooks.zsh` enables `.githooks/pre-commit`, which runs it. Never bypass it (`--no-verify`); fix the file instead.
- `scripts/test.zsh` runs `tests/*.test.zsh`.
- `infra/identity/`: Terraform for the deploy and sign-in identities, applied by the owner (`docs/identities.md`). Names carry the codename prefix (`theseus-<purpose>`).
- `Containerfile`: the image union runs (`docs/hosting.md`). `src/Migrate`: its migrate executable.
- `scripts/dev-db.zsh`: the local Postgres 17 container (`up`, `down`, `reset`, `status`; `-n`, `-h`), TCP on 127.0.0.1:54329. Password and connection string in `~/.config/tasks/dev-db.env`.
- `src/Core` (pure domain code; `Safety/DatabaseGuard` refuses non-local databases), `src/WebApi` (ASP.NET Core, EF Core entities, `TasksDbContext`, migrations in `Data/Migrations`), `tests/Core.Tests`, `tests/WebApi.Tests` (integration tests on a fresh database per class).
- `src/Wasm` (NetWasm project, compiles Core from source, exports `apply` and `tick`), `tests/vectors/apply.json` (shared vectors, run by `Core.Tests` and by `tests/wasm/vectors.test.mjs`), `scripts/test-wasm.zsh` (the normal solution build never touches `src/Wasm`).
- `src/WebApi/Api` (REST endpoints, `EntityWriter`, DTOs) and `src/WebApi/openapi.json` (the committed API contract; after an API change run the WebApi tests once with `UPDATE_OPENAPI=1` and commit the file; a test fails on drift).
- `src/UI`: the Svelte 5 PWA (Vite, strict TypeScript). `src/lib/sync` is the offline layer (engine, IndexedDB storage, HTTP transport, triggers, tab lock, WASM loader, and `testSupport.ts` with a stand-in core and a fault-injecting fake server); `src/lib/data/engineApi.ts` gives the store the `Api` over the engine, `httpApi.ts` is the online-only fallback; `src/lib/data/store.ts` is the framework-agnostic store (unit-tested against `fakeApi.ts`; `apiContract.test.ts` keeps the fake and the engine API identical); `src/lib/runtime.ts` starts everything; components in `src/lib/components`; Playwright e2e in `e2e/` runs against a scratch database `tasks_e2e` via `scripts/dev-api.zsh` on ports 5290 (API) and 5274 (UI), never the real dev database. Commands, from `src/UI`: `npm run wasm` (publish the core with `scripts/publish-wasm.zsh` and copy it to the gitignored `public/core/`; `wasm:copy` only copies), `npm run gen` (client from `openapi.json`), `npm run dev` (port 5273, API proxied to `TASKS_API_URL`, default `http://localhost:5247`), `npm run check` (svelte-check, a11y included), `lint`, `format:check`, `npm test`, `npm run e2e`. **Never run Prettier or ESLint over `public/core/`** (the module checks its files' integrity; both are configured to ignore it). Without the published core the app runs online-only and the offline tests skip or fail. The e2e server step runs `wasm:copy`, and the `tasks` specs assert the offline layer is on. Only one window runs the engine (Web Lock). Svelte: never name a variable `state`; draft inputs are plain `$state` set once, not `$derived` from props. `test-results/` and `playwright-report/` are gitignored (traces can contain app content).
- `scripts/publish-wasm.zsh`: `dotnet publish src/Wasm`; `scripts/test-wasm.zsh` calls it and runs the Node vectors.
- `scripts/dev-api.zsh`: runs the API against a chosen local database (`-d name`, `-r` to recreate, `-p port`); refuses non-local servers.
- `.github/workflows/`: `ci.yml` (`shell`, `terraform`, `dotnet`, `image`, `ui` on every PR and push to `master`), `deploy.yml` and `union-ops.yml` (`docs/releasing.md`).

## Environments
- Dev: WSL2 on Arch Linux, zsh. .NET SDK per `global.json` (in `~/.dotnet`), Podman, Node, Terraform.
- Local DB: a throwaway Postgres 17 container run by Podman (`scripts/dev-db.zsh`). Production is Postgres over a unix socket on union.

## Commands
- `scripts/setup-hooks.zsh` (once per clone; `-n` dry run) enables the data guard hook.
- `scripts/test.zsh` runs the shell tests. `scripts/check-no-data.zsh -a` scans the whole repo. Run both before pushing.
- Terraform (no cloud access needed): `terraform fmt -check -recursive infra`, then `terraform -chdir=infra/identity init -backend=false` and `validate`. Details and limits: `docs/identities.md`.
- .NET: `scripts/dev-db.zsh up`, then `set -a; source ~/.config/tasks/dev-db.env; set +a` in the same shell command (tests and the API read `TASKS_DB_CONNECTION`). `dotnet build -warnaserror`, `dotnet test`, `dotnet format --verify-no-changes`. Migrations: `docs/migrations.md`. Every write to a synced table goes through `TasksDbContext.SaveChangesAsync`; no raw SQL or `ExecuteUpdate` on them.
- UI commands are listed under Layout. `zsh -n <file>` checks script syntax.

## Conventions
- Shell: idiomatic zsh. Shebang `#!/usr/bin/env zsh`, then `emulate -L zsh` and `setopt err_exit no_unset pipe_fail`. Use `zparseopts`, `$+commands[cmd]`, `print -u2`; `if` blocks, not `[[ ]] && cmd`; no `which`, no `echo` flags, no backticks; do not name variables after zsh specials. Anything that changes the system is idempotent, backs up rather than overwrites, and supports `-n` (dry run) and `-h`. Check syntax with `zsh -n`.
- **Theseus vs Tasks.** `Theseus` is the codename: the identity of code and infrastructure (C# root namespace `YamStudio.Theseus.<Project>`, project and assembly names, the solution `Theseus.slnx`, the WASM module `TheseusCore`, Azure resources and identities `theseus-<purpose>`). `Tasks` is the product and its domain: the UI title and manifest, the `Task` entity, `DbSet<Task>`/`TasksDbContext`, table names, the IndexedDB name, `TASKS_*` environment variables, `~/.config/tasks`, scratch database names. Never use `Tasks` as a namespace: it clashes with `System.Threading.Tasks` and the entity names.
- Adding or changing a synced entity or field bumps the schema version on both sides in the same change: `Meta.SchemaVersion` (seed in `TasksDbContext`, applied by the migration) and `SCHEMA_VERSION` in `src/UI/src/lib/sync/wire.ts`. Installed apps with an older core then stop and ask for an update instead of mis-handling the new data.
- Tests for logic in the same change as the code.
- Keep the sync layer small and pure; no features beyond `docs/sync.md` in it.
- Do not mention other personal projects in this repo.

## Git workflow
`master` is protected (PR required, branch up to date, admins included, no force-push, no deletion). Branch off `master`, open a PR, squash-merge (titles end with `(#N)`); branches delete on merge. The required checks are `shell`, `terraform`, `dotnet`, `image` and `ui`; add each new job's name to the protection when the job lands (owner-owned GitHub setting). Claude merges only when the owner says so. Commit messages: short imperative summary.
