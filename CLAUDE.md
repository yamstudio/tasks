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
Design, guardrails, CI, the identity layer and the one-time export are **done** (as of 2026-12-03). No C# or UI code exists yet. **The next real work is the C# side.** Decided (details in `docs/`): real database; .NET server; React PWA, online-first and then offline; C# sync core compiled to WASM (spike first, TypeScript fallback); Entra sign-in; Azure SQL; Terraform in two layers; backup outside the DB; a deliberately small data model (lists, tasks, notes, star, due date, done; no groups, manual order, reminders, recurrence or attachments).

**Next, in order** (each item its own PR; ask before designing anything with real tradeoffs):
1. .NET solution scaffold: `src/Core` (domain and sync rules, no I/O), `src/WebApi`, `tests/Core.Tests`, `tests/WebApi.Tests`, `global.json`, `.editorconfig`, format and warnings-as-errors, and a `dotnet` job in `ci.yml` (add its name to the `master` protection; the owner owns that setting).
2. Local dev database: `scripts/dev-db.zsh` (Podman SQL Server, generated password kept outside the repo) and a startup guard that refuses non-local databases.
3. Schema and EF migrations per `docs/design.md` section 5 (sync-ready from day one: client UUIDs, per-field clocks, tombstones, `Seq`).
4. Importer (`src/Importer`) reading the raw export at `~/.local/share/tasks/export/<timestamp>/` (outside the repo, read-only; verify the manifest hashes first), with synthetic fixtures only. Mapping: `docs/import.md` section 5.
5. REST API, then the React PWA (online-first); the WASM and iOS spike (`docs/sync.md` section 8) and the offline layer after; app-layer Terraform (CI grants, sign-in app, web app, SQL) when deploy is near.

**What the export showed** (general terms; the numbers stay local): `docs/import.md` section 7. Key points: notes plain text, date-only due dates, subtasks almost unused, no recurrence, categories or attachments, one very large mostly-completed list (the UI must stay instant on lists of several thousand items), and migrated tasks carry the migration day as creation time (originals lost, completion times kept).

**Open decisions** (`docs/design.md` section 15): build subtasks or not; how to import linked resources and flag migration-day creation times; edit-vs-delete conflict rule (proposed: edit wins); App Service tier and Azure SQL tier; backup destination; the CLI alias.

**State on the owner's machine** (not in the repo; never commit or paste values): the raw export under `~/.local/share/tasks/export/`; `~/.config/tasks/export.env`; gitignored `infra/identity/terraform.tfvars` and `backend.hcl`. The identity layer is applied: the state storage account and containers, the `theseus-export` app registration, and four CI identities (plan, infra, deploy, migrate) that have **no resource-specific rights yet**. Remote state is in use. Installed: .NET SDK 10, Podman, Node 26, Terraform, `az`, `jq`.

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
- `.github/workflows/ci.yml`: the `shell` job (script syntax, `check-no-data.zsh -a`, shell tests) and the `terraform` job (`fmt -check`, `validate`) on every PR and push to `master`.

## Environments
- Dev: WSL2 on Arch Linux, zsh.
- Local DB (next): a throwaway SQL Server container run by Podman, managed by `scripts/dev-db.zsh`. Production: Azure App Service plus Azure SQL, deployed only from GitHub Actions on an owner-published release.

## Commands
Verified on WSL2 Arch:
- `scripts/setup-hooks.zsh` (once per clone; `-n` dry run) enables the data guard hook.
- `scripts/test.zsh` runs the shell tests. `scripts/check-no-data.zsh -a` scans the whole repo.
- Terraform (no cloud access needed): `terraform fmt -check -recursive infra`, then `terraform -chdir=infra/identity init -backend=false` and `validate`. Never `apply`, `destroy`, `import` or `state`; `plan` only when the owner asks (it uses their Azure login). Details: `infra/README.md`.
- `zsh -n <file>` checks script syntax. Before pushing, run `scripts/test.zsh` and `scripts/check-no-data.zsh -a` (CI runs the same).

## Conventions
- Shell: idiomatic zsh. Shebang `#!/usr/bin/env zsh`, then `emulate -L zsh` and `setopt err_exit no_unset pipe_fail`. Use `zparseopts`, `$+commands[cmd]`, `print -u2`; `if` blocks, not `[[ ]] && cmd`; no `which`, no `echo` flags, no backticks; do not name variables after zsh specials. Anything that changes the system is idempotent, backs up rather than overwrites, and supports `-n` (dry run) and `-h`. Check syntax with `zsh -n`.
- Tests for logic in the same change as the code.
- Keep the sync layer small and pure; no features beyond `docs/sync.md` in it.
- Do not mention other personal projects in this repo.

## Git workflow
`master` is protected (PR required, branch up to date, admins included, no force-push, no deletion). Branch off `master`, open a PR, squash-merge (titles end with `(#N)`); branches delete on merge. The required check is `shell`; add each new job's name to the protection when the job lands (owner-owned GitHub setting). Claude merges only when the owner says so. Commit messages: short imperative summary.
