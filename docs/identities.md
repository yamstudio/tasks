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
| `theseus-infra` | `terraform apply` in a release (approval-gated environment) | Reader on the resource group (to look it up); Storage Blob Data Contributor on the app-state container | Contributor on the App Service plan, web app and SQL server (each one) |
| `theseus-deploy` | the release deploy job | nothing yet | Website Contributor on the web app only |
| `theseus-migrate` | the release migration job | nothing yet | a custom role limited to SQL firewall rules on the SQL server, plus a database user created by hand |

The CI identities trust exactly one GitHub subject each (a pull request, or one environment); the subjects are in
`infra/identity/main.tf`. The grants table in that file is the source of truth for what each may do. The app layer's
resources do not exist yet, so the rows that refer to them, and the `theseus-web` sign-in app registration with its
managed identity and "assignment required" setting, are added with the app layer.

Client ids are public identifiers, but they name the owner's tenant, so they go in `~/.config/tasks/export.env` (the
export one) or into GitHub variables, and never into the repo.

## What GitHub will hold (same model as the owner's other infrastructure)

Not set up yet; this is the plan the app layer will follow.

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

## Do not

- **Destroy or remove from state the state account or its containers.** They hold the state itself.
- **Delete or recreate `theseus-export` while an export is in progress.**
- **Make a CI identity able to apply `infra/identity/`.** See the rule above.
- **Commit** `terraform.tfvars`, `backend.hcl`, state, or any name or id from them.
- **Add a client secret** to any registration here. If something seems to need one, stop and ask.

## Adding an identity

Add an entry to `local.identities` and rows to `local.grants` in `infra/identity/main.tf`, name it `theseus-<purpose>`,
bind its subject to one environment, apply from the laptop, and update the table above.
