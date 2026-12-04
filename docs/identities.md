# Identities and secrets: who can do what, and why

Read this before touching `infra/`, `.github/workflows/`, or any Azure role assignment for this app.

**The repo is public.** Never put a tenant, subscription, resource group, SQL server, storage account or the owner's
login into a committed file, a workflow log, a PR or a commit message. They live in gitignored `terraform.tfvars` and
`backend.hcl` files locally (see `infra/README.md`) and, once CI applies infrastructure, in two masked GitHub secrets.

## The model in one paragraph

Nothing in GitHub or Azure holds a password, key or client secret for this app. People and the export script sign in
interactively as the owner. Each future workflow job will prove who it is with a short-lived token that GitHub signs,
and Entra hands back an Azure access token only if that token names a context pre-approved for exactly one purpose.

## Naming

Entra's app list is flat, so every name carries the app prefix (the codename) and says what the thing is for. Never use a
generic name.

| Thing | Pattern | Examples |
|---|---|---|
| Azure resources | prefixed with the codename, no hyphen (some names must be globally unique) | `theseusweb`, `theseusdb` |
| App registrations | `theseus-<purpose>` | `theseus-export`, later `theseus-plan`, `theseus-infra`, `theseus-deploy`, `theseus-migrate` |
| User sign-in app registration | `theseus-web` | later |
| Managed identities | `theseus-<what it does>` | later |

## Two Terraform layers, two appliers

```
infra/identity/   Entra apps + role assignments.  Applied by the OWNER from a laptop, rarely.  State: container tfstate-identity, key theseus-identity.tfstate
infra/            web app, plan, SQL, database.   Applied by CI after approval (later).          State: container tfstate (decide at the app layer), key theseus.tfstate
```

**The rule: the identity that can change infrastructure must never be able to change who is allowed to.** So the CI
infra identity will have no rights over Entra or role assignments, and CI never applies `infra/identity/`. Do not give CI
that ability "to save a manual step": a compromised pipeline could then grant itself anything.

## The identities

Each identity serves one purpose and is named `theseus-<purpose>`. The names say *what they protect*, not where they are
called from. Never widen one to cover another.

| Identity | Used by | May do today | Gains with the app layer |
|---|---|---|---|
| `theseus-export` | the Microsoft To Do export script (`docs/import.md`); a public client for personal Microsoft accounts, no secret | delegated Graph `Tasks.Read` (read-only), consented by the owner at sign-in | nothing |
| `theseus-plan` | `terraform plan` on pull requests | Reader on the resource group; Storage Blob Data Reader on the app-state container | |
| `theseus-infra` | `terraform apply` in a release (approval-gated environment) | Reader on the resource group; Storage Blob Data Contributor on the app-state container; Contributor on the App Service plan, the web app and the SQL server (each one); Managed Identity Operator on the sign-in identity | |
| `theseus-deploy` | the release deploy job | Website Contributor on the web app only | |
| `theseus-migrate` | the release migration job | a custom role limited to SQL firewall rules on the SQL server, plus a database user created by hand | |
| `theseus-web` | the sign-in page: an app registration, not a CI identity (`infra/identity/signin.tf`, `prevent_destroy`) | "assignment required" with the owner as the one assigned user; trusts the managed identity `theseus-web-signin` (no client secret) | |

The CI identities trust exactly one GitHub subject each (a pull request, or one environment); the subjects are in
`infra/identity/main.tf`. The grants table in that file is the source of truth for what each may do. Rows that name a resource of
the app layer (plan, web app, SQL server) apply only when `app_layer_applied` is true; see the first-deploy order below.

Client ids are public identifiers, but they name the owner's tenant, so they go in `~/.config/tasks/export.env` (the
export one) or into GitHub variables, and never into the repo.

## What GitHub will hold (same model as the owner's other infrastructure)

The plan the app layer follows (set up by the owner, step 4 below).

| Kind | Name | Where | What |
|---|---|---|---|
| secret | `TF_VARS` | repository | contents of `infra/terraform.tfvars` |
| secret | `TF_BACKEND` | repository | contents of `infra/backend.hcl` |
| variable | `AZURE_CLIENT_ID_PLAN` | repository | client id of `theseus-plan` (PR jobs have no environment) |
| variable | `AZURE_CLIENT_ID` | environments `production` (deploy), `production-migrations` (migrate), `production-infra` (infra) | client id of that identity |

The two secrets are identifiers, not credentials. Tenant and subscription ids are deliberately **not** GitHub
variables: variables print in plain text in public logs, so a composite action derives them from the masked `TF_VARS`.
Each CI identity gets one purpose, binds to one GitHub subject (a pull request, or one environment with a required
reviewer and a branch or tag rule), and is never widened to cover another purpose.

## First apply: the state storage, then the identities (owner, one time)

`infra/identity/` creates the storage account that holds its own state (`state.tf`), so the first apply runs with local
state and is then migrated into the account it created. Only the resource group is made by hand (resource groups are
never managed by Terraform here). Use placeholders below; the real names stay in your gitignored `terraform.tfvars` and
`backend.hcl`, never in the repo.

1. By hand: `az login`, then `az group create --name <resource group> --location <region>`.
2. `cd infra/identity`. Copy `terraform.tfvars.example` and `backend.hcl.example` to `terraform.tfvars` and
   `backend.hcl` and fill them in (both gitignored). The state account name must be globally unique (3 to 24 lowercase
   letters and digits). Keep the keys `theseus-identity.tfstate` (this layer) and `theseus.tfstate` (the app layer).
3. Local state for the first apply: create `local_override.tf` (gitignored) containing
   `terraform { backend "local" {} }`, then `terraform init`, `terraform plan`, read it, `terraform apply`. The plan
   creates the state account, its two containers and your blob role, five app registrations with service principals,
   the CI federated credentials, and four role assignments, and nothing else.
4. Migrate: delete `local_override.tf`, wait a few minutes for your new Storage Blob Data Contributor role to take
   effect, then `terraform init -migrate-state -backend-config=backend.hcl` and answer yes to copying the state. Run
   `terraform plan`: it must report no changes. Only then delete the local `terraform.tfstate*` files.
5. `terraform output -raw export_client_id`, and put the value in `~/.config/tasks/export.env` (`chmod 600`) as
   `TASKS_CLIENT_ID=...`. `terraform output client_ids` lists the CI client ids, which become GitHub variables later.

The account is private, versioned, Entra-only (no shared keys) and soft-delete protected, and its resources carry
`prevent_destroy`. Every later apply uses the remote state as usual (`terraform init -backend-config=backend.hcl`).

## First deploy (owner, in this order)

CI can change the app layer's resources but cannot create a top-level one, and this layer can grant rights only on
resources that exist, so the first time goes in three steps.

1. **Identity layer, part one.** In `infra/identity/terraform.tfvars` add `sql_server_name` (the SQL server's name; the
   app layer creates it) and `web_url` (the web app's address, `https://theseusweb.` plus App Service's domain). `terraform plan`, read it, `terraform apply`. This creates the `theseus-web` registration, the
   `theseus-web-signin` managed identity, "assignment required" with your assignment, and the sign-in output
   (`terraform output signin_client_id`). The role grants on the app's resources are skipped
   (`app_layer_applied` is false).
2. **App layer, once, from the laptop.** In `infra/`, copy `terraform.tfvars.example` and `backend.hcl.example`, fill them in
   (`aad_client_id` is the output above; the SQL admin is you), `terraform init -backend-config=backend.hcl`,
   `terraform plan`, read it, `terraform apply`. It creates the plan, web app, SQL server (Entra-only), firewall rule for Azure
   services and the database. The plan is Linux B1 (about a quarter of Windows B1's price; this app needs nothing
   Windows-only). F1 is free but not the default, and App Service quota is per region: where a subscription has none, the
   apply fails with "additional quota" after the SQL parts are created (re-running is safe). Set `web_location` (and
   `app_service_sku`) to a region that has quota; `az appservice plan create` with a throwaway name probes one.
3. **Identity layer, part two.** Set `app_layer_applied = true` in `infra/identity/terraform.tfvars`, `plan`, `apply`:
   it creates the custom firewall-rule role and the grants on the plan, web app and SQL server.
4. **Database users** (manual: Terraform cannot create SQL users and the server is Entra-only). In the Azure portal's query
   editor, or `sqlcmd` with Entra sign-in, connect to the database as the SQL admin (you) and run:
   ```sql
   CREATE USER [theseusweb] FROM EXTERNAL PROVIDER;      -- the web app's system-assigned identity
   ALTER ROLE db_datareader ADD MEMBER [theseusweb];
   ALTER ROLE db_datawriter ADD MEMBER [theseusweb];

   CREATE USER [theseus-migrate] FROM EXTERNAL PROVIDER; -- the CI migration identity
   ALTER ROLE db_ddladmin   ADD MEMBER [theseus-migrate]; -- create and alter tables
   ALTER ROLE db_datareader ADD MEMBER [theseus-migrate]; -- read the migrations history
   ALTER ROLE db_datawriter ADD MEMBER [theseus-migrate]; -- record applied migrations
   ```
   Deliberately not `db_owner`. If `FROM EXTERNAL PROVIDER` cannot find the principal, create the user with
   `WITH SID = <client id as binary(16)>, TYPE = E` instead. Delete the temporary client-IP firewall rule the query editor
   adds. The first migrations are applied by the first release's `migrate` job (not yet written).
5. **GitHub.** Environments `production` (deploy), `production-migrations` and `production-infra`, each with you as
   required reviewer where gated and a deployment rule that allows `v*` tags. Set the variables and secrets in the table
   above (`gh secret set TF_VARS < infra/terraform.tfvars`, likewise `TF_BACKEND`).

## Do not

- **Destroy or remove from state the state account or its containers.** They hold the state itself.
- **Delete or recreate `theseus-export` while an export is in progress.**
- **Delete or recreate `theseus-web`.** Losing it locks everyone out of the app.
- **Make a CI identity able to apply `infra/identity/`.** See the rule above.
- **Commit** `terraform.tfvars`, `backend.hcl`, state, or any name or id from them.
- **Add a client secret** to any registration here. If something seems to need one, stop and ask.

## Adding an identity

Add an entry to `local.identities` and rows to `local.grants` in `infra/identity/main.tf`, name it `theseus-<purpose>`,
bind its subject to one environment, apply from the laptop, and update the table above.
