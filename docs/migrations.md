# Database migrations

The schema lives in EF Core migrations (`src/WebApi/Data/Migrations`). Production gets them from a deploy, never by hand: union dumps the database, then runs the image's `Migrate` executable before the new version starts ([`hosting.md`](hosting.md)).

## Writing one
- `dotnet ef migrations add <Name> --project src/WebApi --output-dir Data/Migrations` (the tool is pinned in `dotnet-tools.json`). Read the SQL before committing: `dotnet ef migrations script --idempotent --project src/WebApi`.
- The integration tests apply the real migrations to a fresh database, so one that does not apply fails CI.
- **Additive only.** A rollback runs old code on the new schema. Add tables, columns (nullable or with a default) and indexes; do not rename or drop what running code reads. A destructive change is two releases: stop using it, then drop it.
- The app role owns its database but is not a superuser: trusted extensions only.
- Raw SQL quotes identifiers (`"Meta"`, `"Seq"`), since unquoted names fold to lowercase.
- **Synced entities.** Adding or changing a synced entity or field bumps the schema version on both sides in the same change: `Meta.SchemaVersion` (the seed in `TasksDbContext`, applied by the migration, and the entity default) and `SCHEMA_VERSION` in `src/UI/src/lib/sync/wire.ts`. Installed apps with an older core then stop and ask for an update.
- **Synced rows are written through `TasksDbContext.SaveChangesAsync`.** Each change gets a new `Seq` from the `Meta` counter. A migration that changes such rows with plain SQL would be invisible to devices that already pulled past them, so it must also give them new `Seq` values in the same transaction.

## If a migration goes wrong
- A failed migration fails the deploy and the previous version keeps running. Fix forward with a new migration and release where you can.
- Otherwise the owner restores union's pre-migration dump on the host (union's `RUNBOOK.md`). Everything written after it is lost, so it is the last resort.
