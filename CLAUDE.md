# CLAUDE.md

## What this is
Tasks: a personal to-do app for one user, replacing Microsoft To Do (retiring 2027-06-30). Lists, tasks, due date, star, notes, subtasks, done; installable phone PWA that works offline; real database behind it. Premise in `README.md`; design in `docs/design.md`, `docs/sync.md`, `docs/import.md`. Read those before designing anything.

## Data safety rules (read first)
- **This repo is public. Never leak the owner's real to-do data**, imported from Microsoft To Do or created in Tasks: no task titles, list names, notes, dates or counts in committed files, fixtures, commit messages, PR titles or bodies, issues, CI logs, screenshots or comments. Fixtures and examples are invented.
- Raw exports, tokens, tenant and client ids, connection strings and backups live **outside the working tree** (`~/.local/share/tasks/`, `~/.config/tasks/`), mode 700/600. Never print or commit them.
- Keep the raw JSON export untouched as the backup; convert copies only.
- You may read the real export locally to design the schema. Describe what you find only in general terms in anything committed or pasted.
- Never run a script, importer or API against a non-local database without the owner's explicit say-so. Never merge, release, deploy or touch cloud resources unasked.

## Status and next steps
Phase 0, design. Nothing runs yet. Decided: real database, .NET server, React PWA, C# sync core compiled to WASM (spike first, TypeScript fallback), Entra sign-in, staged delivery (online-first, then offline), backup outside the DB. See `docs/design.md` section 13 for phases and section 15 for open questions.
- **Next:** (1) `scripts/export-todo.zsh` per `docs/import.md`; the owner does the Entra app registration and the interactive sign-in. (2) `.gitignore` and a pre-commit data guard, before any real data exists on this machine.
- **How to work:** branch, change with tests, run the checks, open a PR, merge only when the owner says. Ask before designing anything with real tradeoffs.

## Layout
Planned in `docs/design.md` section 11 (`src/Core`, `src/WebApi`, `src/Importer`, `src/UI`, `scripts/`, `tests/`). Only docs exist so far; update this section when code lands.

## Environments
- Dev: WSL2 on Arch Linux, zsh.
- Local DB (later): a throwaway SQL Server container run by Podman, managed by `scripts/dev-db.zsh`. Production: Azure App Service plus Azure SQL, deployed only from GitHub Actions on an owner-published release.

## Commands
None yet. Add the verified commands here with the first code.

## Conventions
- Shell: idiomatic zsh. Shebang `#!/usr/bin/env zsh`, then `emulate -L zsh` and `setopt err_exit no_unset pipe_fail`. Use `zparseopts`, `$+commands[cmd]`, `print -u2`; `if` blocks, not `[[ ]] && cmd`; no `which`, no `echo` flags, no backticks; do not name variables after zsh specials. Anything that changes the system is idempotent, backs up rather than overwrites, and supports `-n` (dry run) and `-h`. Check syntax with `zsh -n`.
- Tests for logic in the same change as the code.
- Keep the sync layer small and pure; no features beyond `docs/sync.md` in it.
- Do not mention other personal projects in this repo.

## Git workflow
`master` is protected (PR required, branch up to date, admins included, no force-push, no deletion). Branch off `master`, open a PR, squash-merge (titles end with `(#N)`); branches delete on merge. Required CI check names get added to protection when the first workflow exists. Claude merges only when the owner says so. Commit messages: short imperative summary.
