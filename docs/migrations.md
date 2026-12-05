# Database migrations

The schema lives in EF Core migrations (`src/WebApi/Data/Migrations`). Production gets them from the release pipeline, never by hand; see `docs/releasing.md` for the approval gate and `docs/identities.md` for the identity that applies them.

## Writing one
- `dotnet ef migrations add <Name> --project src/WebApi --output-dir Data/Migrations` (the tool is pinned in `dotnet-tools.json`). Read the generated SQL before committing: `dotnet ef migrations script --idempotent --project src/WebApi`.
- The integration tests apply the real migrations to a fresh database, so a migration that does not apply fails CI.
- **Additive only.** The release applies the migration first and deploys the new code after, so for a while the old code runs on the new schema (and a rollback runs old code on it for good). Add tables, columns (nullable or with a default) and indexes; do not rename or drop anything the running code reads. A destructive change is two releases: stop using it, then drop it.
- **One baseline.** The history starts again with a single `Initial` migration generated for Postgres (the SQL Server history was deleted with the port; production was empty). Postgres identifiers are quoted in any raw SQL (`"Meta"`, `"Seq"`), since unquoted names fold to lowercase.
- **No `ALTER DATABASE`.** The migration identity (`theseus-migrate`) has only `db_ddladmin`, `db_datareader` and `db_datawriter`, so a migration cannot change database settings (snapshot isolation, collation and so on). Guard a setting with a check that does nothing when it is already right, or ask the owner to change it by hand.
- **Synced entities.** Adding or changing a synced entity or field bumps the schema version on both sides in the same change: `Meta.SchemaVersion` (the seed in `TasksDbContext`, applied by the migration, and the entity default) and `SCHEMA_VERSION` in `src/UI/src/lib/sync/wire.ts`. Installed apps with an older core then stop and ask for an update instead of mishandling the new data.
- **Synced rows are written through `TasksDbContext.SaveChangesAsync`, never raw SQL.** Every change to a synced row gets a new `Seq` from the `Meta` counter; a migration that changes such rows with plain SQL would be invisible to every device that already pulled past them. If a migration must change synced data, give the rows new `Seq` values from the counter inside the same transaction, and say so in the migration.

## What a release does
1. The `changes` job notices that `src/WebApi/Data/Migrations` changed since the previous release.
2. It generates the idempotent script and prints the SQL in the run summary.
3. The run pauses for approval of the `production-migrations` environment. Read the SQL, then approve (the owner does this; Claude never does).
4. `migrate` opens the SQL firewall for the runner, applies the migrations as `theseus-migrate`, prints a restore point (UTC), and closes the firewall again. Only then does `deploy` run.

## If a migration goes wrong
- A migration that fails part-way leaves the database as the failed statement left it (the history table shows what was applied). Fix forward with a new migration and a new release where you can.
- Azure SQL keeps a **7-day point-in-time restore**. A restore creates a new database from the restore point printed in the release's `migrate` step; it does not overwrite the live one, so switching the app to it (and what to do with the old one) is an owner decision and a cloud change. Restoring loses every change made after that point, so it is the last resort.
- A database is not a backup (`docs/design.md` section 10): the backup destination is still to be decided and must exist before the production import.
