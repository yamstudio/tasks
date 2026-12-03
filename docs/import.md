# Exporting from Microsoft To Do and importing into Tasks

Status: draft v1, 2026-12-02. This is step zero and the only part with a deadline. Read [`design.md`](design.md) first, in particular "Data safety": the real export is personal data and **never** goes into this repository.

## 1. Context and timeline

Microsoft announced on 2026-11-18/19 that To Do retires on 2027-06-30 ([Microsoft's announcement](https://support.microsoft.com/en-us/planner/to-do-to-planner); news coverage: [Office Watch](https://office-watch.com/2026/microsoft-to-do-retirement/), [MacRumors](https://www.macrumors.com/2026/11/20/microsoft-to-retire-to-do-apps/)). Reported details that matter here: Microsoft says it plans an export option (contents unknown), and says the underlying service and APIs retire on separate, later timelines. We do not depend on either. Plan:

1. **Now:** register the app, take the first export, keep the raw JSON, and learn what the data contains.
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

Known gaps to **verify with the first export**, not assume: list groups (I do not believe Graph exposes them), manual task order within a list, smart lists such as "My Day" and "Planned" (derived, not stored), and whether time-of-day exists on due dates.

## 3. One-time setup (owner, interactive)

Done by the owner; Claude cannot sign in for them.

1. Register an application in the Microsoft Entra portal (any personal account can do this; no paid subscription needed). Supported account types: personal Microsoft accounts (and, if offered, any organizational directory). Name it generically.
2. Authentication: enable **allow public client flows** (device code sign-in). No client secret and no certificate.
3. API permissions: Microsoft Graph, delegated, `Tasks.Read` (plus `offline_access` is not needed).
4. Put the application (client) id in a gitignored file outside the repo, for example `~/.config/tasks/export.env` (`chmod 600`). The id is not a secret, but it identifies the owner's tenant, so it stays out of this public repository.
5. Run the script, open the printed URL, enter the code, and sign in.

## 4. The export script: `scripts/export-todo.zsh`

Design constraints (shell conventions from `CLAUDE.md`): zsh with `emulate -L zsh` and `setopt err_exit no_unset pipe_fail`; `-h` help and `-n` dry run; idempotent; never overwrites existing exports; needs only `curl` and `jq` (checked with `$+commands[...]`, with a clear message if missing).

**Behavior**
1. Load the client id from the env file. Fail clearly if missing.
2. Device-code flow against the `consumers`/common authority: request a device code, print the URL and code, poll for the token. The access token is held **in memory only**, never written to disk, never printed, never put in a command line visible to `ps` (headers passed via stdin or a private temp file with `chmod 600`, removed on exit via a trap).
3. Create `${TASKS_EXPORT_DIR:-$HOME/.local/share/tasks/export}/<UTC timestamp>/` with mode `700`. Refuse to reuse an existing directory.
4. Fetch lists, then for each list all tasks (including completed), then per task the checklist items and linked resources, and attachments only where `hasAttachments` is true. Write each response page verbatim as JSON (`lists.json`, `tasks-<n>.json`, and so on, named by index, **not** by list title, so names do not leak through the file system).
5. Token expiry (about an hour): if a request returns 401 mid-run, re-run the device-code step and continue; the script is resumable by skipping files already written.
6. `manifest.json`: tool version, start and end time, counts per kind, SHA-256 of every file. Counts only, no titles.
7. Validate every file with `jq empty`, and make the export read-only (`chmod -R a-w` on files, directory stays `700`).
8. Print a short **local** summary: counts of lists, tasks (open and completed), tasks with notes, with checklist items, with attachments, with recurrence, with reminders, with categories, starred, and the date range of `createdDateTime`. Aggregate numbers only. This feeds the open questions in `design.md`; the numbers stay on the owner's machine and are not committed or pasted into PRs.
9. `-n` prints what would be done (endpoints, output location) and does not authenticate or write anything.

**Verification**
- Run the export twice and diff the two (ignoring paging order and `lastModifiedDateTime` drift): the data should be stable.
- Spot-check a few lists in the To Do app against the files, by hand.
- Confirm the manifest hashes still match before any conversion.
- Script tests run against a local fake Graph server serving synthetic pages (paging, a 429, an expired token), so no real account is needed in tests.

**Raw JSON is the backup.** Back it up outside the working tree as well (encrypted copy somewhere private). Conversion only ever reads it.

## 5. Mapping to Tasks

| Graph | Tasks | Notes |
|---|---|---|
| list `displayName` | `TaskList.Name` | `wellknownListName` kept in import metadata only. |
| list order | `TaskList.Position` | Order is probably not exposed; fall back to creation order of the oldest task and let the owner reorder once. |
| task `title` | `TaskItem.Title` | |
| `body` (`content`, `contentType`) | `Notes` | If HTML, convert to plain text deliberately and keep the original in the raw export. Check what the data contains first. |
| `dueDateTime` | `DueDate` (date only) | Take the date in the task's own time zone. Report any with a meaningful time of day. |
| `importance == high` | `Starred` | |
| `status == completed` | `CompletedAt = completedDateTime` | |
| `createdDateTime` | `CreatedAt` | Written explicitly, not insertion time. |
| `lastModifiedDateTime` | `UpdatedAt` | |
| `checklistItems` | `Step` | If used at all. `checkedDateTime` to `CompletedAt`. |
| `reminderDateTime`, `isReminderOn`, `recurrence`, `categories`, `linkedResources`, attachments | not modeled | Counted in the report. Preserved in the raw export. Revisit only if the counts justify it. |
| Graph ids | `ImportMap` | Idempotent re-import and an incremental final import. |

## 6. The importer: `src/Importer`

- Reads an export directory, verifies the manifest hashes first, and refuses to run if they do not match.
- Writes via the same core rules as the API, but with explicit `CreatedAt`, `UpdatedAt` and `CompletedAt`.
- Idempotent through `ImportMap`: running it twice changes nothing; running it on a newer export adds and updates only what changed (by `lastModifiedDateTime`).
- `-n` dry run that reports counts of what would be created, updated and skipped.
- Writes only to a local database unless the owner explicitly allows another target; the production run is a deliberate, owner-initiated step.
- Verification after a run: counts match the manifest, every Graph task id is in `ImportMap`, and a field-by-field comparison against the raw JSON passes for all rows. A random sample is shown to the owner locally for eyeballing.
- Tests use synthetic exports shaped like the Graph payloads (invented titles, invented ids). Nothing real is ever a fixture.

## 7. Decisions this unblocks

Once the first export exists, record the answers here (in general terms only) and update `design.md`: whether notes, subtasks, attachments and list groups are used; whether order can be recovered; how large the history is; whether any due date carries a time. Those decide the final shape of `Step`, `ListGroup` and the attachment question.
