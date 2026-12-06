# Hosting

Tasks runs on **union** (public repo `yamstudio/union`), a shared single-VM host. Union's `docs/APP-CONTRACT.md` is the authority on what an app must be and what it gets; this file says how Tasks meets it. Releasing is in [`releasing.md`](releasing.md), identities in [`identities.md`](identities.md).

**This repo is public.** Tenant, subscription and object ids, host names, the domain and union's own values never appear in a tracked file, log, comment or PR. They live in gitignored `terraform.tfvars` and in GitHub environment secrets.

## The image

`Containerfile` builds one arm64 image: the API, the built UI in `static/` next to it, and a separate migrate executable in `/migrate`. The UI and WebAssembly stages build on the build machine's architecture, so no emulation is needed. `.dockerignore` is a whitelist, so nothing outside the listed sources can reach a layer. There is no `USER` line on purpose: union runs the container with `--userns=keep-id`, and an image user can break the socket and `/data`.

The `union.*` labels describe it. `union.label` (build argument `UNION_LABEL`) is the host name label, the unix user and the database name; the first deploy claims it for the deploy identity.

## At run time

- The root filesystem is read-only, `/tmp` is small, and only the data directory and the socket directory are writable. Nothing may write next to the binaries.
- The app listens on the unix socket `APP_SOCKET`. There is no TCP port.
- `APP_PUBLIC_URL` gives the one host name the app answers to.
- Only `X-Forwarded-Proto` is trusted from the edge. `X-Forwarded-For` is never read.
- Sign-in cookie keys live under `$APP_DATA`.
- The database is Postgres over a unix socket with peer authentication: `PGHOST`, `PGUSER`, `PGDATABASE`, no password. `TASKS_DB_CONNECTION` overrides it locally and in CI.
- `DatabaseGuard` refuses any database that is not on this machine (loopback or a unix socket). There is no override.
- `GET /health` answers 200 only when the database answers. It needs no sign-in.
- Settings passed at deploy can only be `APP_*`, `ASPNETCORE_*` or `DOTNET_*`, never `TASKS_*`.

## Sign-in

The app signs people in itself (`src/WebApi/SignIn.cs`): OpenID Connect, authorization code with PKCE, as a **public client with no secret**, single tenant, assignment required.

- Configuration: `APP_ENTRA_TENANT_ID`, `APP_ENTRA_CLIENT_ID`, `APP_ENTRA_OWNER_OBJECT_ID`. The app refuses to start without them.
- Tenant and owner object id are checked at sign-in and on every request.
- The cookie is `__Host-tasks`, Lax, 8 hours, not sliding.
- Everything needs a session except `SignIn.AnonymousPaths` (health, the sign-in start, the icons and the manifest). An `/api` call without one is a 401, never a redirect.
- Non-GET `/api` requests are checked with `Sec-Fetch-Site`.
- `TASKS_DEV_NO_AUTH=1` signs in a fixed fake owner for development and tests, so the same checks still run. The app refuses to start with it when `APP_SOCKET` is set.

## Migrations

`union.migrate` names the `Migrate` executable. For each deploy union dumps the database, then runs it with no network before the new version starts. It must be safe to repeat, and migrations stay additive ([`migrations.md`](migrations.md)). A failure leaves the running version in place.

## Constraints from the platform

- Requests: 8 MiB body, 60 s read timeout.
- Memory and database size are capped by union.
- No secrets, scheduled jobs or second process are provided.
- Use trusted Postgres extensions only: a restore runs as the app's own role.
- Offsite backup is union's, and the owner has to enable it (union's `RUNBOOK.md`).

## Working with union

Union's repository is read-only from here. Report gaps to the owner or a union session (what, severity, proposed fix, union's side or this one); do not work around them.
