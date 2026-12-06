# CLAUDE.md

## What this is
Tasks: a personal to-do app for one user, replacing Microsoft To Do (retiring 2027-06-30). Lists, tasks, due date, star, notes, subtasks, done; installable phone PWA that works offline; real database behind it. Premise in `README.md`; design in `docs/design.md`, `docs/sync.md`, `docs/import.md`. Read those before designing anything.

## Data safety rules (read first)
- **This repo is public. Never leak the owner's real to-do data**, imported from Microsoft To Do or created in Tasks: no task titles, list names, notes, dates or counts in committed files, fixtures, commit messages, PR titles or bodies, issues, CI logs, screenshots or comments. Fixtures and examples are invented.
- Raw exports, tokens, tenant and client ids, connection strings and backups live **outside the working tree** (`~/.local/share/tasks/`, `~/.config/tasks/`), mode 700/600. Never print or commit them.
- Keep the raw JSON export untouched as the backup; convert copies only.
- You may read the real export locally to design the schema. Describe what you find only in general terms in anything committed or pasted.
- Never run a script, importer or API against a non-local database without the owner's explicit say-so. Never merge, release, deploy or touch cloud resources unasked.
- Terraform tfvars, backend config and state hold environment names and ids (tenant, subscription, resource group, owner's object id): gitignored, never committed or pasted, in anything public.

## Status and next steps
As of 2026-12-05 (latest release v0.4.0). **Done:** design, guardrails, CI, the identity layer, the one-time export, the .NET scaffold, the local dev database, the schema (including `Step`, `Folder`, `Rank`), the converter and the importer, the REST API, `POST /api/sync`, the offline PWA (`docs/sync.md` section 13), Entra sign-in, the app-layer Terraform, the release pipeline (`docs/releasing.md`) and drag to reorder. The iOS check passed on the live site (installed app). Decided (details in `docs/`): real database; .NET server; React PWA, online-first and then offline; C# sync core compiled to WASM with NetWasm (decided, accepted risk; `src/Wasm`, TypeScript fallback); Entra sign-in; Azure SQL; Terraform in two layers; backup outside the DB; a deliberately small data model (folders, lists, tasks, steps, notes, star, due date, done; a manual order for folders and lists only (`Rank`), none for tasks; no reminders, recurrence or attachments). `Seq` comes from a one-row `Meta` counter taken inside the write transaction (`docs/design.md` section 5), never a SQL sequence.

**In progress (2026-12-06): moving hosting to union**, a shared single-VM host, in four PRs. Read `docs/union.md` first: it holds the plan, the decisions, the rules and a progress log to update in each PR. It overrides the "do not release until the cutover" note below only after its cutover section is done.

**Next, in order** (ask before designing anything with real tradeoffs):
1. Cleanup from the 2026-12-05 triage, in small themed PRs: correctness and API hardening (merged), then accessibility, docs and repo hygiene, a modern-C# pass (enums, options class, projections, `internal` types, central package versions), and the split of `store.ts` plus test structure. Dragging a list into a folder (so the "Move to folder" menu entry can go) needs a shared drag controller; the store side is ready (`docs/design.md` section 5).
2. Keep a second copy of the Azure data dump and prove union's backup and a restore (required before the old Azure stack is destroyed). Production holds real data; it is not empty.
3. The data move to union is a deliberate, owner-run step with throwaway tooling kept outside the repo (`docs/union.md` section 8); never run it, or touch Azure or union, unasked.

**Hosting facts.** The plan stays on B1 (an in-place move to F1 via `app_service_sku` was tried and could not be applied). Linux plan in a region chosen with `web_location` (App Service quota is per region, and the resource group's own region had none; the region lives in the gitignored tfvars). New repos get GitHub's immutable OIDC subject (`repo:<owner>@<id>/<repo>@<id>`), so the identity tfvars `github_repo` uses that form. The migration identity has only `db_ddladmin`, `db_datareader` and `db_datawriter`, so no migration may need `ALTER DATABASE` (`docs/migrations.md`).

**What the export showed** (general terms; the numbers stay local): `docs/import.md` section 7. Key points: notes plain text, date-only due dates, subtasks almost unused, no recurrence, categories or attachments, one very large mostly-completed list (the UI must stay instant on lists of several thousand items), and migrated tasks carry the migration day as creation time (originals lost, completion times kept).

**Open decisions** (`docs/design.md` section 15): backup destination (the real data is dumped outside the repo; a proven restore on union is required before the Azure stack is destroyed); the CLI alias. Tiers are decided: Azure SQL Basic, App Service Linux B1.

**State on the owner's machine** (not in the repo; never commit or paste values): the raw export under `~/.local/share/tasks/export/`; `~/.config/tasks/export.env`; gitignored `infra/identity/terraform.tfvars` and `backend.hcl`. The identity layer is applied: the state storage account and containers, the `theseus-export` app registration, and four CI identities (plan, infra, deploy, migrate) with their resource grants (part two applied). The app layer is applied and the latest release is live. Remote state is in use. Installed: .NET SDK 11 (from Microsoft's install script into `~/.dotnet`), Podman, Node 26, Terraform, `az`, `jq`.

## Working preferences (from the owner)
- **A question gets an answer in text.** Change files, commit or push only when asked.
- **Keep effort on the app.** One-off tooling stays small and untested; no fake services for throwaways. Real tests for C# and UI logic, in the same change as the code.
- **Do not over-slice PRs.** Prerequisites that belong together (for example Terraform plus the resources it needs) go in one PR.
- **Merge only when told** ("merge"). Before reporting CI green, confirm the run is for the PR's head commit.
- The data guard has already caught real mistakes; never bypass it, fix the file.

## Layout
Planned in `docs/design.md` section 11 (`src/Core`, `src/WebApi`, `src/Importer`, `src/UI`). Exists so far:
- `scripts/check-no-data.zsh`: blocks staged paths and content that look like real data or secrets (`-a` scans all tracked files). `scripts/setup-hooks.zsh` enables `.githooks/pre-commit`, which runs it. Never bypass it (`--no-verify`); fix the file instead.
- `scripts/export-todo.zsh`: the one-time Microsoft To Do export (`docs/import.md`). Deliberately no tests. Output goes outside the repo and is the owner's personal data. Needs `jq` (Arch: `sudo pacman -S jq`).
- `scripts/test.zsh` runs `tests/*.test.zsh`.
- `infra/`: Terraform in two layers (`infra/identity/` applied by the owner from a laptop; the app layer later, applied by CI after approval). Read `docs/identities.md` and `infra/README.md` before touching it or any Azure role. Names carry the codename prefix (`theseus-<purpose>`).
- `scripts/convert-export.zsh`: one-time converter from the raw export to the flat file the importer reads (outside the repo; deliberately no tests). `src/Importer`: the one-time importer (`docs/import.md` section 6).
- `scripts/dev-db.zsh`: the local Postgres 17 container (`up`, `down`, `reset`, `status`; `-n`, `-h`), TCP on 127.0.0.1:54329. Password and connection string in `~/.config/tasks/dev-db.env`.
- `src/Core` (pure domain code; `Safety/DatabaseGuard` refuses non-local databases), `src/WebApi` (ASP.NET Core, EF Core entities, `TasksDbContext`, migrations in `Data/Migrations`), `tests/Core.Tests`, `tests/WebApi.Tests` (integration tests on a fresh database per class).
- `src/Wasm` (NetWasm project, compiles Core from source, exports `apply` and `tick`), `tests/vectors/apply.json` (shared vectors, run by `Core.Tests` and by `tests/wasm/vectors.test.mjs`), `scripts/test-wasm.zsh` (the normal solution build never touches `src/Wasm`).
- `src/WebApi/Api` (REST endpoints, `EntityWriter`, DTOs) and `src/WebApi/openapi.json` (the committed API contract; after an API change run the WebApi tests once with `UPDATE_OPENAPI=1` and commit the file; a test fails on drift).
- `src/UI`: the Svelte 5 PWA (Vite, strict TypeScript). `src/lib/sync` is the offline layer (engine, IndexedDB storage, HTTP transport, triggers, tab lock, WASM loader, and `testSupport.ts` with a stand-in core and a fault-injecting fake server); `src/lib/data/engineApi.ts` gives the store the `Api` over the engine, `httpApi.ts` is the online-only fallback; `src/lib/data/store.ts` is the framework-agnostic store (unit-tested against `fakeApi.ts`; `apiContract.test.ts` keeps the fake and the engine API identical); `src/lib/runtime.ts` starts everything; components in `src/lib/components`; Playwright e2e in `e2e/` runs against a scratch database `tasks_e2e` via `scripts/dev-api.zsh` on ports 5290 (API) and 5274 (UI), never the real dev database. Commands, from `src/UI`: `npm run wasm` (publish the core with `scripts/publish-wasm.zsh` and copy it to the gitignored `public/core/`; `wasm:copy` only copies), `npm run gen` (client from `openapi.json`), `npm run dev` (port 5273, API proxied to `TASKS_API_URL`, default `http://localhost:5247`), `npm run check` (svelte-check, a11y included), `lint`, `format:check`, `npm test`, `npm run e2e`. **Never run Prettier or ESLint over `public/core/`** (the module checks its files' integrity; both are configured to ignore it). Without the published core the app runs online-only and the offline tests skip or fail. The e2e server step runs `wasm:copy`, and the `tasks` specs assert the offline layer is on. Only one window runs the engine (Web Lock). Svelte: never name a variable `state`; draft inputs are plain `$state` set once, not `$derived` from props. `test-results/` and `playwright-report/` are gitignored (traces can contain app content).
- `scripts/publish-wasm.zsh`: `dotnet publish src/Wasm`; `scripts/test-wasm.zsh` calls it and runs the Node vectors.
- `scripts/dev-api.zsh`: runs the API against a chosen local database (`-d name`, `-r` to recreate, `-p port`); refuses non-local servers.
- `.github/workflows/ci.yml`: the `shell` job (script syntax, `check-no-data.zsh -a`, shell tests), the `terraform` job (`fmt -check`, `validate`) the `ui` job (builds the WASM core, npm ci, check, lint, format, tests including the real core, build, Playwright e2e against a Postgres container) and the `dotnet` job (format check, build with warnings as errors, tests against a Postgres container) on every PR and push to `master`.

## Environments
- Dev: WSL2 on Arch Linux, zsh.
- Local DB: a throwaway Postgres 17 container run by Podman, managed by `scripts/dev-db.zsh`. The app now targets Postgres (production: a unix socket, no password; `Host=<socket directory>;Username=<unix user>;Database=<name>`). **The Azure release pipeline (`docs/releasing.md`) still describes Azure SQL and App Service and will not work with this code; do not release until the cutover.**

## Commands
Verified on WSL2 Arch:
- `scripts/setup-hooks.zsh` (once per clone; `-n` dry run) enables the data guard hook.
- `scripts/test.zsh` runs the shell tests. `scripts/check-no-data.zsh -a` scans the whole repo.
- Terraform (no cloud access needed): `terraform fmt -check -recursive infra`, then `terraform -chdir=infra/identity init -backend=false` and `validate`. Never `apply`, `destroy`, `import` or `state`; `plan` only when the owner asks (it uses their Azure login). Details: `infra/README.md`.
- .NET: `scripts/dev-db.zsh up`, then `set -a; source ~/.config/tasks/dev-db.env; set +a` (tests and the API read `TASKS_DB_CONNECTION`). `dotnet build -warnaserror`, `dotnet test`, `dotnet format --verify-no-changes`. New migration: `dotnet ef migrations add <Name> --project src/WebApi --output-dir Data/Migrations` (tool pinned in `dotnet-tools.json`). Every write to a synced table goes through `TasksDbContext.SaveChangesAsync`; no raw SQL or `ExecuteUpdate` on them.
- `zsh -n <file>` checks script syntax. Before pushing, run `scripts/test.zsh` and `scripts/check-no-data.zsh -a` (CI runs the same).

## Conventions
- Shell: idiomatic zsh. Shebang `#!/usr/bin/env zsh`, then `emulate -L zsh` and `setopt err_exit no_unset pipe_fail`. Use `zparseopts`, `$+commands[cmd]`, `print -u2`; `if` blocks, not `[[ ]] && cmd`; no `which`, no `echo` flags, no backticks; do not name variables after zsh specials. Anything that changes the system is idempotent, backs up rather than overwrites, and supports `-n` (dry run) and `-h`. Check syntax with `zsh -n`.
- **Theseus vs Tasks.** `Theseus` is the codename: the identity of code and infrastructure (C# root namespace `YamStudio.Theseus.<Project>`, project and assembly names, the solution `Theseus.slnx`, the WASM module `TheseusCore`, Azure resources and identities `theseus-<purpose>`). `Tasks` is the product and its domain: the UI title and manifest, the `Task` entity, `DbSet<Task>`/`TasksDbContext`, table names, the IndexedDB name, `TASKS_*` environment variables, `~/.config/tasks`, scratch database names. Never use `Tasks` as a namespace: it clashes with `System.Threading.Tasks` and the entity names.
- Adding or changing a synced entity or field bumps the schema version on both sides in the same change: `Meta.SchemaVersion` (seed in `TasksDbContext`, applied by the migration) and `SCHEMA_VERSION` in `src/UI/src/lib/sync/wire.ts`. Installed apps with an older core then stop and ask for an update instead of mis-handling the new data.
- Tests for logic in the same change as the code.
- Keep the sync layer small and pure; no features beyond `docs/sync.md` in it.
- Do not mention other personal projects in this repo.

## Git workflow
`master` is protected (PR required, branch up to date, admins included, no force-push, no deletion). Branch off `master`, open a PR, squash-merge (titles end with `(#N)`); branches delete on merge. The required checks are `shell`, `terraform`, `dotnet` and `ui`; add each new job's name to the protection when the job lands (owner-owned GitHub setting). Claude merges only when the owner says so. Commit messages: short imperative summary.
