# Moving Tasks to union

Status: **plan approved by the owner (2026-12-06); nothing implemented yet.** This file is the single source of truth for a change that spans several PRs. A session that picks up any one of them must read it first and update the progress log (section 13) in the same PR.

## 1. What and why

Tasks runs today on Azure SQL plus App Service (`docs/releasing.md`, `docs/identities.md`). The owner built **union** (public repo `yamstudio/union`), a shared single-VM host, to stop paying per app. Tasks is the **pilot tenant**: its production database is still empty, so the move costs no data. The goal is that a release tag builds an image, uploads it, and union runs it rootless behind its edge, with its own Postgres role and database, and Entra as the only auth.

Out of scope: the data model, the sync protocol, the UI behaviour. They must not change except where a section below says so.

## 2. Read first

In the union repo (read-only from here; never edit it from a tasks session):

- `docs/APP-CONTRACT.md`: what an app must be and what it gets. Authoritative for the contract.
- `docs/DESIGN.md` sections 3.3 (namespace, label, contract), 5 (runtime), 5.3 (sign-in, D6), 6 (Postgres), 7 (deploy service), 13 (per-app design), 14 (release, rollback).
- The code, when the docs lag: `deploy/internal/descriptor`, `request`, `token`, `host` (`containerArgs`), `ops/deploy-client/deploy.sh`, `.github/actions/{deploy,contract}`.

Then, here: `docs/design.md`, `docs/sync.md`, `docs/migrations.md`, `docs/releasing.md`, `docs/identities.md`.

## 3. Rules for every PR of this change

- This repo is public. No tenant, subscription, client or object ids, hostnames, domain, label-to-host mapping or union's API ids in any tracked file, log, comment or PR text. Examples use `example.com` and placeholders. Real values live in gitignored tfvars and GitHub **environment** secrets.
- No client secret, key or password anywhere. All auth is Entra (sign-in, deploy). The only place auth is not Entra is Postgres peer authentication over a unix socket, which union decided (D7).
- Do not run `terraform apply`, create tags or releases, approve or run deploy workflows, or touch cloud resources. `plan` only when the owner asks. The owner applies the identity layer.
- Pin union's actions by **commit sha**. Keep `show-log: failure` (the default): this repo's CI logs are public and app output may land in them.
- Keep `prevent_destroy` on the deploy identity: the namespace is its object id, so recreating it orphans the app (union `RUNBOOK.md` has the recovery).
- Use trusted Postgres extensions only (a restore runs as the app role).
- Do not release until the cutover (section 11). Old Azure files stay until then.
- Never use `TASKS_*` as a deploy `env` key: union only allows `APP_*`, `ASPNETCORE_*` and `DOTNET_*`.

## 4. The contract, in short (verify against union's `APP-CONTRACT.md`)

| Topic | What union does or requires |
|---|---|
| Identity | Namespace = object id of the deploy identity (from the validated token). Label = hostname label and unix user, claimed on first deploy. |
| Image | One archive per deploy: `podman save --format docker-archive IMAGE \| gzip`, single image, **arm64** (the host's architecture). Not an OCI archive, not a manifest list. Name `<tag>-<sha256>.tar.gz` under `<oid>/`. |
| Labels | `union.label`, `union.database=postgres`, `union.health-path` (default `/health`), `union.memory` (default 256 MiB, max 512), `union.migrate` (absolute path or a JSON argv, at most 8 plain args), `union.public-paths` (parsed, not enforced). Unknown `union.*` keys are refused. |
| Runtime | Rootless Podman as the namespace user: read-only root, all capabilities dropped, no-new-privileges, `--userns=keep-id`, umask 0007, 64 MiB `/tmp`, `/data` writable, `/run/app` for the socket. |
| Injected | `APP_SOCKET=/run/app/app.sock`, `APP_DATA=/data`, `APP_PUBLIC_URL=https://<label>.<domain>`, `PGHOST` (socket directory), `PGUSER` and `PGDATABASE` (both the label), plus the deploy `env`. |
| Serving | HTTP on the unix socket. The edge sends `Host` and `X-Forwarded-Proto: https`, and the **client address only** in `X-Real-IP` (and as the whole `X-Forwarded-For`). 8 MiB body cap, 60 s read timeout. |
| Health | `GET <health-path>` over the socket with the app's host name and `X-Forwarded-Proto: https`. Only 200 counts, within 60 s; a redirect fails. No sign-in on this path. |
| Migrate | After load and a safety `pg_dump`, run as the namespace user with **no network**, same limits, 10-minute cap, same env and `PG*`. Non-zero exit: nothing new starts, the old version keeps running, output goes to the job log. |
| Switch | Restart of the same unit, then probe. A failed probe restores the previous container. Rollback swaps current and previous and never changes the schema. |
| API | `POST /v1/deployments`, `GET /v1/deployments/{id}` (+ `/log`), `GET /v1/status` (`contract`, current and previous sha256, running), `POST /v1/rollback` (no id). |
| Deploy token | Entra app-only token via the job's OIDC federated credential (no secret). Union checks issuer, audience, `roles` contains `deploy`, no `scp`, `oid`. **S11 is open**: the real token's audience and issuer forms are not yet recorded. Do not hardcode them; pass them as inputs. |
| Not provided | Secrets, scheduled jobs, a second process, a restore from an arbitrary dump, a hard disk quota. Offsite backup exists but the owner must enable it. |

## 5. Decisions already made with the owner

1. In-app OpenID Connect, **public client with PKCE, no secret**, single tenant, assignment required, owner assigned. Plain ASP.NET `AddOpenIdConnect`, not Microsoft.Identity.Web (it assumes a confidential client). `fallback_public_client_enabled = false`.
2. Checks the app makes itself: tenant, audience (the client id), and the **owner's object id** (from config).
3. Behaviour kept from today: 8-hour cookie, **401 (not a redirect) for `/api`**, anonymous only for `/health` and the icons and manifest, Data Protection keys under `$APP_DATA`.
4. CSRF becomes the app's job (Easy Auth's Referer behaviour is gone): Lax cookie plus a `Sec-Fetch-Site` check; then revisit the `Referrer-Policy: same-origin` workaround in `Hardening.cs`.
5. **Dev and test skip auth** with `TASKS_DEV_NO_AUTH=1`, signing in a fixed fake owner so the owner check, the 401 rule and the anonymous exceptions still run. It fails closed: the app **exits at startup if the flag is set and `APP_SOCKET` is present** (union always sets it; a deploy cannot unset it), and union cannot inject a `TASKS_*` key. A test covers both. `DatabaseGuard` cannot be the guard here: it treats a unix socket as local, which is exactly production.
6. Migrations run as a **small separate `Migrate` project** in the image (not an EF bundle), referenced by `union.migrate`. It must be idempotent.
7. The connection comes from `PG*` (Npgsql reads them), because `TASKS_DB_CONNECTION` cannot be injected. The guard and the importer accept this form.
8. **Production import is one-time and manual**: the owner uploads the converted seed to storage, runs a script on the host as the app's user (union run-command), then deletes the seed **and its blob versions** (the platform storage keeps versions and soft-deletes for 14 days). No import code in the app. Backup must be enabled and a restore tested first.
9. Image build: UI and WASM stage on `$BUILDPLATFORM` (needs Node, the .NET SDK and zsh, because `npm run wasm` runs a zsh script), API published with `-a $TARGETARCH` (no emulation), runtime stage on the ASP.NET image, non-root, world-readable files.
10. Deploy path: union's pinned `deploy` and `contract` actions; the `production` environment gets a required reviewer, so one approval covers schema and deploy. Rollback by `workflow_dispatch` uses `POST /v1/rollback`.

## 6. The four PRs

Order matters. 1 and 2 are testable without the real tenant. 3 needs the owner to apply Terraform. Each PR keeps CI green and the old Azure path untouched.

### PR 1: image and runtime

- `Containerfile`, `.dockerignore`, labels, the `Migrate` project (own `src/Migrate`, in `Theseus.slnx`), tests.
- Kestrel on `$APP_SOCKET` (clear `ASPNETCORE_HTTP_PORTS`, which the official image sets). Forwarded headers: **`X-Forwarded-Proto` only**; clear `KnownProxies` and `KnownNetworks` because a unix socket has no remote address and the default check would skip the header (verify in a test). Do not trust `X-Forwarded-For`; read `X-Real-IP` if the client address is ever needed.
- Data Protection keys under `$APP_DATA`. `/tmp` is 64 MiB. Nothing may write next to the binaries. Put `DOTNET_gcConcurrent=0` and similar in the image `ENV`.
- `/health`: a real database ping (replace the constant), no auth, answers with the app's host name over HTTP (no HTTPS redirect, `AllowedHosts` set to the public host from `APP_PUBLIC_URL`).
- Connection from `PG*`; `DatabaseGuard` and `Importer` accept it. Remove `WEBSITE_SITE_NAME`-style assumptions.
- CI: build the image, `podman save` the archive, run union's `contract` action on an arm64 runner (or qemu). Add the migration-twice check (the contract tool already does it).
- Acceptance: the contract check passes on the arm64 archive; unit and integration tests pass; the old deploy workflow is unchanged.
- As built: `DatabaseConnection` (in `WebApi`, shared by the API, the importer and `src/Migrate`) resolves `TASKS_DB_CONNECTION`, else `PGHOST`/`PGUSER`/`PGDATABASE`. `src/Migrate` is the migrate executable (exit 0 ok, 1 migration failed, 2 bad settings), published to `/migrate/YamStudio.Theseus.Migrate` and named in the `union.migrate` label as a JSON argv. The `Containerfile` takes the label from `ARG UNION_LABEL` (default `tasks`; override at build time). `.dockerignore` is a whitelist so nothing outside `src/` and the build files can reach a layer. The `image` CI job builds on an Arm runner and runs union's `contract` action pinned to a commit; the owner must add `image` to the branch protection's required checks.
- To check an image locally without Go: build union's `deploy/cmd/union-contract` in a Go container (source mounted read-only), then run it on the saved archive. It needs an image of the machine's own architecture.

### PR 2: sign-in

- OIDC handler, cookie, fallback policy, 401 for `/api`, anonymous exceptions, owner/tenant/audience checks, sign-out, CSRF checks, `TASKS_DEV_NO_AUTH` and its startup refusal.
- Config keys (flat names, injected as `APP_*`): `APP_ENTRA_TENANT_ID`, `APP_ENTRA_CLIENT_ID`, `APP_ENTRA_OWNER_OBJECT_ID`. The public host comes from `APP_PUBLIC_URL`. Use `MapInboundClaims=false` and compare the `oid` and `tid` claims.
- Tests: integration tests against a stub identity provider (wrong tenant, wrong audience, wrong owner, expired, missing claim); an unauthenticated `/api` call is 401 not 302; the startup refusal; Playwright runs with the dev flag.
- Acceptance: every request except the anonymous exceptions is refused without a valid owner session; the sync engine's existing `auth` path still works (it maps 401 to "sign in again" and keeps pending changes).
- Manual, before cutover (union S8): sign in from the installed iOS app at the new origin with a throwaway label.

- PR 2 as built: `src/WebApi/SignIn.cs` (OIDC code flow with PKCE, public client, no secret, `ResponseMode` query; cookie `__Host-tasks`, Lax, 8 h, no sliding; middleware gate for everything except `SignIn.AnonymousPaths`: `/health`, `/signin`, the icons and the manifest; 401 for `/api`; `tid` and `oid` checked at sign-in and on every request; `Sec-Fetch-Site` CSRF check on non-GET `/api`; `/signin` endpoint for the "Sign in again" link; `/signin-oidc` is the callback). Dev switch `TASKS_DEV_NO_AUTH=1` signs in a fixed fake owner (`scripts/dev-api.zsh` sets it, so Playwright uses it) and the app refuses to start with it when `APP_SOCKET` is set. Startup refusals are thrown from `UseSignIn` (after the host is built), not from registration, because the EF tools build the host with no sign-in settings. `Referrer-Policy` is now `no-referrer`. Config: `APP_ENTRA_TENANT_ID`, `APP_ENTRA_CLIENT_ID`, `APP_ENTRA_OWNER_OBJECT_ID` (flat names) plus `APP_PUBLIC_URL`. Tests: `SignInTests` with `StubIdentityProvider` (all test hosts run with the dev switch on via a module initializer; sign-in tests turn it off). The CI `image` job writes invented sign-in settings (random UUIDs) to a temp env file for union's contract check, because the app fails closed without them. Never write GUID literals in tracked files: the data guard blocks them (only all-zero ids pass); compute test ids instead. UI: the service-worker denylist and the "Sign in again" link use `/signin`.
- Still to do for PR 2: push and open the PR, then wait for CI on the head commit; a manual check of the installed iOS app at the new origin (union S8) belongs to cutover, not to this PR.

### PR 3: identity layer and deploy workflow

- Terraform in `infra/identity/`, **added alongside** the old identities: deploy application and service principal with a federated credential for `environment:production` in the immutable subject form; the `deploy` app-role assignment; the image-writer role assignment on the images container with the path condition on the identity's own object id (`prevent_destroy`); the sign-in registration (public client, one https redirect, no secret, assignment required, owner assigned, fallback public client off). New variables only, never values; update `terraform.tfvars.example`. Needed from the owner (names only): the label and public host, union's API client id, identifier URI, service principal object id and `deploy` role id, the images container id, the image-writer role name, the tenant and owner object ids, the repo's immutable subject.
- `deploy.yml`: keep `guard`, `checks` and the migration SQL summary; build the image and archive; run `contract`; one gated `deploy` job (`environment: production`, `id-token: write`) using union's `deploy` action with the env map from environment secrets. A second workflow, `workflow_dispatch`, runs `rollback` and `status`. Remove nothing Azure-specific yet.
- Acceptance: `terraform fmt -check` and `validate` pass; the owner applies; a manual `status` run succeeds; S11 is recorded.

### PR 4: docs and decommission notes

- Update `README`, `design.md`, `releasing.md`, `identities.md`, `migrations.md` and `CLAUDE.md`: the new shape, how to deploy and roll back, and the one-time seed procedure. The Azure removal list goes in `docs/releasing.md` as an owner-applied checklist (drop the app layer, the plan, infra, migrate and old deploy identities and environments, the old state container, `TF_VARS` and `TF_BACKEND`).

## 7. Rollback and schema versions

Rollback swaps the image and keeps the schema, so migrations stay additive (`docs/migrations.md`). The risk specific to tasks: `Meta.SchemaVersion` is seeded by migrations, and clients stop when their core is older than the server's. Write a test for old server code on a database whose `SchemaVersion` is newer, and document the rule before the first release that bumps it. A bad migration is undone by the owner from union's pre-migration dump, never over the internet.

## 8. Seeding and backup (owner steps, later)

1. Owner enables union's offsite backup and proves a restore. (Required by `CLAUDE.md` before the production import.)
2. Owner uploads the converted seed (`scripts/convert-export.zsh` output) to the platform storage, runs the importer as the app's user on the host, then deletes the blob, its versions and the soft-deleted copies. Claude never runs this.
3. A session may prepare the host-side script text with placeholders, never real paths or data.

## 9. Cutover

1. PRs 1 to 4 merged, identity layer applied, real token checked (S11), a first deploy to the label, `status` shows the built sha256.
2. Installed phone app: finish a full sync on the old site, then reinstall at the new host (the PWA is bound to its origin; union R13). The production database is empty, so little is lost.
3. Hold the old App Service and database for a verification period, then the owner decommissions (section 6, PR 4).

## 10. Open or unproven

- **S11**: real token claims (audience and issuer forms). Needs the identity applied and a manual `status` run in `production`; the owner helps. Record the result in union's `APP-CONTRACT.md` (union session) and here.
- S4: the blob write condition against the real account. Proven by the first deploy.
- S8: installed iOS app signing in at the new origin.
- The CDN's `X-Forwarded-For` behaviour (we do not rely on it), `journalctl --user` for job logs on a real host, the deploy action against real Azure.
- No hard disk quota (union caps database size and reports data size only).

## 11. Questions to raise with union, not work around

New gaps go to the union session as a list (what, severity, proposed fix, union or tenant). Candidates already noted: a union-side sign-in termination once a second tenant exists, run-once verbs for data seeding. Do not edit the union repo from here.

## 12. Why these choices (short)

- Sign-in in the app, not at union: union decided it (D12) and a shared sign-in would be a new security-critical component on the shared host; revisit when a second tenant would duplicate the code.
- Separate `Migrate` project: plain, testable code; an EF bundle needs extra design-time glue to read the injected environment.
- Skip-auth flag over a test launcher: simpler, and fail-closed by two independent facts (section 5, item 5).
- Manual seeding: a one-time step does not justify new infrastructure.

## 13. Progress log

| PR | Scope | State |
|---|---|---|
| 1 | Image and runtime | **merged (#53)**. The arm64 CI job `image` works; a `USER` line in the Containerfile broke the socket on the runner (older Podman), so there is none; keep-id picks the uid. The owner still has to add `image` to the required checks |
| 2 | Sign-in | implemented and committed on branch `union-signin` (local, **not pushed**, no PR yet); see "PR 2 as built" |
| 3 | Identity layer and deploy workflow | not started |
| 4 | Docs and decommission notes | not started |
