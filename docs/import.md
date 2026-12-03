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

Done by the owner; Claude cannot sign in or apply for them.

1. Apply the identity layer (`infra/identity/`, Terraform, from a laptop): it creates the `theseus-export` app registration, a public client for personal Microsoft accounts with delegated `Tasks.Read` and no secret. Steps: `docs/identities.md`, "Setting up the export app".
2. Put its client id (`terraform output -raw export_client_id`) in a gitignored file outside the repo, `~/.config/tasks/export.env` (`chmod 600`) as `TASKS_CLIENT_ID=...`. The id is not a secret, but it identifies the owner's tenant, so it stays out of this public repository.
3. Run the script, open the printed URL, enter the code, and sign in (the personal account consents to `Tasks.Read` on first use).

## 4. The export script: `scripts/export-todo.zsh`

Conventions (from `CLAUDE.md`): zsh, `-h` help and `-n` dry run, never overwrites an existing export, needs only `curl`, `jq`, `sha256sum`, `awk` and `find`.

**Configuration** (all outside the repository)
- `TASKS_CLIENT_ID`, or `TASKS_CLIENT_ID=...` in `~/.config/tasks/export.env` (override the path with `TASKS_EXPORT_ENV`). The script warns if that file is readable by others.
- `TASKS_EXPORT_DIR` (default `~/.local/share/tasks/export`). The script **refuses to run if that directory is inside a git repository**.
- `TASKS_GRAPH_URL`, `TASKS_AUTH_URL` and `TASKS_RETRY_BASE` exist for the tests (a local fake service); real runs use the defaults.

**Behavior**
1. Device-code sign-in against the `consumers` authority, scope `Tasks.Read`. The script prints the URL and code and polls. The access token is held **in memory only**: never written to disk, never printed, and passed to `curl` on stdin, not on the command line where `ps` could see it.
2. Writes into `<dir>/<UTC timestamp>.partial/` (mode `700`) and renames it to `<UTC timestamp>` only when everything succeeded and validated. A directory still ending in `.partial` is an incomplete export; there is no resume, just run again.
3. Fetches lists, then per list its tasks (completed ones included), then per task its checklist items and linked resources, and for tasks that report attachments the attachment list plus each attachment's full content. Every response page is written verbatim, unmodified, with all `@odata.*` fields.
4. File names carry **no titles or ids**: `lists.p001.json`, `L0001/tasks.p001.json`, `L0001/T0001.checklist.p001.json`, `.linked.`, `.attachments.`, `.attachment.A001.json`. The numbers are positions in listing order (list 1 of N, task 1 of M).
5. Retries throttling (429, honoring `Retry-After`), 5xx and network errors with backoff (6 attempts). If the token expires mid-run (401), it signs in again once and continues. Other errors stop the run. Error messages never contain URLs, ids or response bodies.
6. Writes `manifest.json`: tool version, start and end time, a summary of aggregate counts, and the SHA-256 of every file. Counts only, no titles.
7. Validates every file with `jq`, then makes files read-only (`400`) and directories `700`.
8. Prints the summary locally (lists, tasks open and completed, with notes, starred, recurring, with reminder, with categories, with attachments, tasks with checklist items, with linked resources, attachment files, first and last creation date). **Aggregate numbers only, for the owner's eyes: never paste or commit them.** These numbers answer the open questions in `design.md`.
9. `-n` prints what it would do and touches neither the network nor the disk.

**Verification**
- The tests (`tests/export.test.zsh`) run the real script against a local fake sign-in and Graph service (`tests/fake_graph.py`, invented data) covering paging, a pending sign-in poll, throttling, an expired token, a persistent server error, the file layout and modes, manifest hashes, no token on disk, and that no ids or titles reach the output.
- For a real export: run it twice and compare the two directories (modification times will drift), spot-check a few lists in the To Do app against the files, and confirm the manifest hashes before any conversion with `cd <export> && jq -r '.files[] | "\(.sha256)  \(.path)"' manifest.json | sha256sum -c --quiet`.
- What the real service returns (for example whether attachments or list groups appear at all) is only known after the first real export.

**Raw JSON is the backup.** Back it up outside the working tree as well (an encrypted copy somewhere private). Conversion only ever reads it.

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
