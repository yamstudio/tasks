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

Not exposed by the API (confirmed by the first export), and out of scope by owner decision: list groups, manual order, "My Day", list cosmetics, deleted tasks.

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
| `dueDateTime` | `DueDate` (date only) | The export's due dates carry no time of day. |
| `importance == high` | `Starred` | |
| `status == completed` | `CompletedAt = completedDateTime` | |
| `createdDateTime` | `CreatedAt` | Written explicitly, not insertion time. For tasks migrated from Wunderlist this is the migration day (originals are lost); import as is, no flag (decided 2026-12-04). |
| `lastModifiedDateTime` | `UpdatedAt` | |
| `checklistItems` | `Step` | Almost unused, but the import preserves structure, so the importer waits until `Step` is built. `checkedDateTime` to `CompletedAt`. |
| `linkedResources` | appended to `Notes` | **Proposed**: a few tasks have links. |
| `reminderDateTime`, `isReminderOn`, `recurrence`, `categories`, attachments | not modeled | Reminders exist in the data; the rest are unused. All are preserved in the raw export. |
| Graph ids | `ImportMap` | Idempotent re-import and an incremental final import. |

## 6. The importer: `src/Importer`

- Reads an export directory, verifies the manifest hashes first, and refuses to run if they do not match.
- Writes via the same core rules as the API, but with explicit `CreatedAt`, `UpdatedAt` and `CompletedAt`.
- Idempotent through `ImportMap`: running it twice changes nothing; running it on a newer export adds and updates only what changed (by `lastModifiedDateTime`).
- `-n` dry run that reports counts of what would be created, updated and skipped.
- Writes only to a local database unless the owner explicitly allows another target; the production run is a deliberate, owner-initiated step.
- Verification after a run: counts match the manifest, every Graph task id is in `ImportMap`, and a field-by-field comparison against the raw JSON passes for all rows. A random sample is shown to the owner locally for eyeballing.
- Tests use synthetic exports shaped like the Graph payloads (invented titles, invented ids). Nothing real is ever a fixture.

## 7. What the first export showed (2026-12-03, general terms only)

Notes are plain text and used on a small share of tasks. Due dates carry no time of day. Subtasks are almost unused. Recurrence, categories and attachments are unused. Reminders are used but not modeled. A few tasks have linked resources. There is one very large list (mostly completed items) and a handful of small ones; the whole dataset is small for a database. Microsoft's import from Wunderlist stamped the migration day as the creation time of the migrated tasks, so their original creation times are gone, while completion times survive. The exact numbers stay on the owner's machine.

Still to settle (see `design.md` section 15): how to import linked resources. Subtasks (`Step`) will be built before the importer, and migration-day creation times are imported as they are. A final export and incremental import happen right before cutover.
