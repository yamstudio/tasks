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
Phase 0, design. Nothing runs yet. Decided: real database, .NET server, React PWA, C# sync core compiled to WASM (spike first, TypeScript fallback), Entra sign-in, staged delivery (online-first, then offline), backup outside the DB. See `docs/design.md` section 13 for phases and section 15 for open questions.
- **Done:** `.gitignore` and the pre-commit data guard (`scripts/check-no-data.zsh`).
- **Done:** the identity-layer scaffold (`infra/identity/`, the `theseus-export` app registration; the owner applies it).
- **Done:** `scripts/export-todo.zsh` (tested against a fake Graph service). The owner has applied the identity layer.
- **Next:** the owner runs the first real export and we read the local summary to settle the open data-model questions (`docs/design.md` section 15); then the schema and importer; the app layer (`infra/`, grants for the CI identities, deploy) follows.
- **How to work:** branch, change with tests, run the checks, open a PR, merge only when the owner says. Ask before designing anything with real tradeoffs.

## Layout
Planned in `docs/design.md` section 11 (`src/Core`, `src/WebApi`, `src/Importer`, `src/UI`). Exists so far:
- `scripts/check-no-data.zsh`: blocks staged paths and content that look like real data or secrets (`-a` scans all tracked files). `scripts/setup-hooks.zsh` enables `.githooks/pre-commit`, which runs it. Never bypass it (`--no-verify`); fix the file instead.
- `scripts/export-todo.zsh`: the read-only Microsoft To Do export (`docs/import.md`). Output goes outside the repo and is the owner's personal data.
- `scripts/test.zsh` runs `tests/*.test.zsh`. `tests/fake_graph.py` is the fake sign-in and Graph service (invented data) the export tests run against.
- `infra/`: Terraform in two layers (`infra/identity/` applied by the owner from a laptop; the app layer later, applied by CI after approval). Read `docs/identities.md` and `infra/README.md` before touching it or any Azure role. Names carry the codename prefix (`theseus-<purpose>`).
- `.github/workflows/ci.yml`: the `shell` job (script syntax, `check-no-data.zsh -a`, shell tests) and the `terraform` job (`fmt -check`, `validate`) on every PR and push to `master`.

## Environments
- Dev: WSL2 on Arch Linux, zsh.
- Local DB (later): a throwaway SQL Server container run by Podman, managed by `scripts/dev-db.zsh`. Production: Azure App Service plus Azure SQL, deployed only from GitHub Actions on an owner-published release.

## Commands
Verified on WSL2 Arch:
- `scripts/setup-hooks.zsh` (once per clone; `-n` dry run) enables the data guard hook.
- Tools needed: `jq`, `curl`, `python3` (export script and its tests; Arch: `sudo pacman -S jq`).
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
