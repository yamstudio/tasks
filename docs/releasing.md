# Releasing

Merging to `master` does **not** deploy. Production changes when the owner publishes a GitHub Release with a `v*` tag.

## Cut a release
1. Make sure what you want is merged and `master`'s CI is green.
2. Pick the version from the latest tag (`git tag --sort=-v:refname`): minor for features, patch for fixes.
3. `gh release create vX.Y.Z --target master --title vX.Y.Z --generate-notes` (or use the Releases page). Release notes are public.
4. The run ("Deploy Tasks to union") checks the tag, runs CI, and lists the changes. If migrations changed, read the SQL in the run summary.
5. Approve the **production** environment. One approval covers the schema and the app.
6. The run ends when union reports the new version healthy and records the archive's sha256. Open the app: healthy only means `/health` answered.

## What the workflow does
- Only a `v*` tag on `master`'s history can deploy.
- The `image` CI job builds the archive and checks it against union's app contract; the deploy ships that very archive (kept one day).
- Union dumps the database, runs the migration, restarts the app and probes it. If the new version is not healthy, the previous one is restored. A deploy is a short outage.
- Every action is pinned by commit sha. **This repository's logs are public**, so the deploy action's `show-log` is `never`: a failed deploy reports only its state and reason, and the app's output is in the journal on the host. The app must still never print task content or secrets.

## Status and rollback
Actions, "Tasks on union - status and rollback", from `master` or a `v*` tag. `status` shows the current and previous archive. `rollback` swaps them; running it again swaps back. A rollback never changes the schema.

## If a run fails
- A run uses the workflow as it is at the tag. Fix a workflow or code problem on `master` and cut a new tag.
- A settings or platform problem can be fixed and the run re-run, within the archive's one-day life.

## GitHub settings
The `production` environment: the owner as required reviewer; deployment rules for `v*` tags and the `master` branch (status and rollback); and these secrets (secrets, not variables, so logs mask them):

| Secret | Value |
|---|---|
| `UNION_TENANT_ID` | Entra tenant id |
| `UNION_DEPLOY_CLIENT_ID` | the deploy identity's client id (`union_deploy_client_id` output) |
| `UNION_DEPLOY_OBJECT_ID` | the deploy identity's object id, only to mask it in logs; both union workflows stop without it |
| `UNION_API_AUDIENCE` | identifier URI of union's API |
| `UNION_DEPLOY_URL` | `https://union.<domain>` |
| `UNION_IMAGES_URL` | union's images container URL |
| `UNION_APP_ENV` | JSON object: `APP_ENTRA_TENANT_ID`, `APP_ENTRA_CLIENT_ID` (the sign-in registration), `APP_ENTRA_OWNER_OBJECT_ID` |

Setting one from a script: pipe the value to `gh secret set NAME --env production` with **no** `--body` (`--body -` stores a literal `-`).

## Rules for Claude
- Cut a release only when the owner asks in that session. Never approve an environment or run the deploy or rollback workflows unasked.
- Before cutting one, say what it ships and whether it carries a migration. Watch the run to the end and report each job.
