# Exporting from Microsoft To Do and importing into Tasks

Status: v2, 2026-12-03. The export is **done**; the importer is next. This was step zero and the only part with a deadline. Read [`design.md`](design.md) first, in particular "Data safety": the real export is personal data and **never** goes into this repository.

## 1. Context and timeline

Microsoft announced on 2026-11-18/19 that To Do retires on 2027-06-30 ([Microsoft's announcement](https://support.microsoft.com/en-us/planner/to-do-to-planner); news coverage: [Office Watch](https://office-watch.com/2026/microsoft-to-do-retirement/), [MacRumors](https://www.macrumors.com/2026/11/20/microsoft-to-retire-to-do-apps/)). Reported details that matter here: Microsoft says it plans an export option (contents unknown), and says the underlying service and APIs retire on separate, later timelines. We do not depend on either. Plan:

1. **Done (2026-12-03):** the app is registered, the first export is taken and kept, and the data was read (see section 7).
2. Build the schema and importer against the real shape (with synthetic fixtures for tests).
3. Before cutover: take a final export and run an incremental import.
4. Aim to be fully off To Do well before the deadline; treat 2027-06-30 as the latest date, not the target.

## 2. Source API

Microsoft Graph To Do API, personal Microsoft account, delegated permission **`Tasks.Read`** (read-only is enough and is the least privilege; the export never writes).

| Call | Returns |
|---|---|
| `GET /me/todo/lists` | `todoTaskList`: `id`, `displayName`, `isOwner`, `isShared`, `wellknownListName` |
| `GET /me/todo/lists/{id}/tasks` | `todoTask`: `title`, `body`, `importance`, `status`, `dueDateTime`, `completedDateTime`, `createdDateTime`, `lastModifiedDateTime`, `reminderDateTime`, `isReminderOn`, `recurrence`, `categories`, `hasAttachments` |
| `.../tasks/{id}/checklistItems` | Subtasks: `displayName`, `isChecked`, `createdDateTime`, `checkedDateTime` |
| `.../tasks/{id}/linkedResources` | Links attached to a task |
| `.../tasks/{id}/attachments` | Only for tasks with `hasAttachments` |

Paging follows `@odata.nextLink`. Throttling (HTTP 429) is honored via `Retry-After`. All raw fields, including `@odata.*` annotations and unknown ones, are preserved untouched.

Not exposed by the API (confirmed by the first export), and out of scope by owner decision: list groups (the app has its own folders, filed by hand after the import), manual order (lists and folders get it in the app, placed by hand after the import), "My Day", list cosmetics, deleted tasks.

## 3. One-time setup (owner, interactive)

Done by the owner; Claude cannot sign in or apply for them.

1. Apply the identity layer (`infra/identity/`, Terraform, from a laptop): it creates the `theseus-export` app registration, a public client for personal Microsoft accounts with delegated `Tasks.Read` and no secret. Steps: `docs/identities.md`, "Setting up the export app".
2. Put its client id (`terraform output -raw export_client_id`) in a gitignored file outside the repo, `~/.config/tasks/export.env` (`chmod 600`) as `TASKS_CLIENT_ID=...`. The id is not a secret, but it identifies the owner's tenant, so it stays out of this public repository.
3. Run the script, open the printed URL, enter the code, and sign in (the personal account consents to `Tasks.Read` on first use).

## 4. The export script: `scripts/export-todo.zsh`

A one-time tool, so deliberately **no automated tests**. Needs `curl`, `jq`, `sha256sum`, `awk`, `find`. Configuration, all outside the repo: `TASKS_CLIENT_ID` or `~/.config/tasks/export.env`; `TASKS_EXPORT_DIR` (default `~/.local/share/tasks/export`, refused if inside a git repository). `-n` dry run, `-h` help.

- Device-code sign-in (`Tasks.Read`, read-only). The token is in memory only and goes to `curl` on stdin.
- Fetches lists, tasks (completed included), checklist items, linked resources, and attachments where flagged, following paging. Writes every page verbatim into `<dir>/<UTC timestamp>.partial/`, then renames it when complete. File names carry no titles or ids: `lists.p001.json`, `L0001/tasks.p001.json`, `L0001/T0001.checklist.p001.json`, `.linked.`, `.attachments.`. There is no resume: an incomplete run stays `.partial`; run again.
- Retries throttling and transient errors, signs in again once if the token expires, and never prints URLs, ids or bodies.
- Writes `manifest.json` (aggregate summary and the SHA-256 of every file), validates the JSON, and makes files read-only. Verify before any conversion: `cd <export> && jq -r '.files[] | "\(.sha256)  \(.path)"' manifest.json | sha256sum -c --quiet`.
- Prints the aggregate summary locally only: never paste or commit it.

**Raw JSON is the backup.** Never modify it; the importer only reads it. Back it up outside the working tree as well (an encrypted copy somewhere private).

## 5. Mapping to Tasks

| Graph | Tasks | Notes |
|---|---|---|
| list `displayName` | `TaskList.Name` | `wellknownListName` kept in import metadata only. |
| task `title` | `TaskItem.Title` | |
| `body` (`content`) | `Notes` | The export has plain text only. |
| `dueDateTime` | `DueDate` (date only) | The export stores a due date as local midnight expressed as a UTC instant, so the **UTC date part** is the intended day. No time-zone conversion (it would shift the date). A time in the second half of the UTC day is reported as a warning. |
| `importance == high` | `Starred` | |
| `status == completed` | `CompletedAt = completedDateTime` | |
| `createdDateTime` | `CreatedAt` | Written explicitly, not insertion time. For tasks migrated from Wunderlist this is the migration day (originals are lost); import as is, no flag (decided 2026-12-04). |
| `lastModifiedDateTime` | `UpdatedAt` | |
| `checklistItems` | `Step` | Almost unused, but the import preserves structure, so the importer waits until `Step` is built. `checkedDateTime` to `CompletedAt`. |
| `linkedResources` | not imported | Decided 2026-12-04. They are links back to source emails on tasks that Microsoft created from flagged emails. The raw export keeps them. |
| Microsoft's system list for flagged emails (`wellknownListName == flaggedEmails`) | skipped, with all its tasks | Decided 2026-12-04. Skipped by the converter; the importer refuses a file that still contains it. |
| `reminderDateTime`, `isReminderOn`, `recurrence`, `categories`, attachments | not modeled | Reminders exist in the data; the rest are unused. All are preserved in the raw export. |
| Graph ids | `ImportMap` | Idempotent re-import and an incremental final import. |

## 6. Converter and importer

Two steps, so the application code never touches the raw export.

**`scripts/convert-export.zsh`** (one-time tool, deliberately no tests): verifies the manifest hashes (refuses on a mismatch), then writes one flat JSON file (lists, tasks, steps) to `~/.local/share/tasks/converted/<export timestamp>.json`, outside the repository, mode 600, never overwriting. Graph field names are kept; it drops the flagged-emails list, linked resources, reminders, categories and attachments. `-n` reports counts only.

**`src/Importer`** (`dotnet run --project src/Importer -- <converted.json> [-n] [--allow-remote]`):

- Writes through `TasksDbContext`, so every row gets its `Seq` and the database constraints apply, with explicit `CreatedAt`, `UpdatedAt` and `CompletedAt`. Instants are stored with millisecond precision; the raw export keeps the full precision.
- Validates every row first and writes everything in **one transaction**: a bad row stops the run before anything is written.
- Idempotent through `ImportMap`: an already imported item is skipped, or updated only when the source's modification time is newer than the stored row (so an edit made in the app after the export is kept). Lists have no modification time and are only created. Steps are imported with their task.
- `-n` dry run: reports what would be created, updated and skipped, writes nothing.
- Refuses a non-local database (`DatabaseGuard`) unless the owner passes `--allow-remote`; the production run is a deliberate, owner-initiated step. It also refuses a database with pending migrations.
- After writing it re-reads the database and compares every imported row with what the file maps to. It prints counts and positions only, never task content.
- Tests (`tests/WebApi.Tests/Import`) use invented data and a real SQL Server: mapping rules, idempotency, update rules, all-or-nothing, ids that differ only by case, and the verification itself.

## 7. What the first export showed (2026-12-03, general terms only)

Notes are plain text and used on a small share of tasks. Due dates are whole days (stored as a fixed time of day in UTC). Subtasks are almost unused. Recurrence, categories and attachments are unused. Reminders are used but not modeled. A few tasks have linked resources. There is one very large list (mostly completed items) and a handful of small ones; the whole dataset is small for a database. Microsoft's import from Wunderlist stamped the migration day as the creation time of the migrated tasks, so their original creation times are gone, while completion times survive. The exact numbers stay on the owner's machine.

Settled (see `design.md` section 15): linked resources are dropped, subtasks (`Step`) exist, and migration-day creation times are imported as they are. A final export and incremental import happen right before cutover.
