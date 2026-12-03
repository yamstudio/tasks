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

## What exists today

| Identity | Kind | Purpose | May do |
|---|---|---|---|
| `theseus-export` | public client app registration, personal Microsoft accounts only, no secret | the Microsoft To Do export script (`docs/import.md`) | delegated Microsoft Graph `Tasks.Read` (read-only), consented by the owner at sign-in |

Client ids are public identifiers, but this one names the owner's tenant, so it goes in `~/.config/tasks/export.env`
and never into the repo.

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

## Bootstrap: the state backend (one time, owner, by hand)

Terraform cannot create the storage that holds its own state, so this is done once with the Azure CLI. The identity layer
creates only an Entra app registration, so nothing else has to exist first. Use placeholders below; the real names stay
in your gitignored `backend.hcl` and tfvars, never in the repo.

```zsh
az login
az group create --name <resource group> --location <region>
az storage account create --name <state account> --resource-group <resource group> --location <region> \
  --sku Standard_LRS --kind StorageV2 --min-tls-version TLS1_2 \
  --allow-blob-public-access false --allow-shared-key-access false
az storage account blob-service-properties update --account-name <state account> --resource-group <resource group> \
  --enable-versioning true
az role assignment create --assignee <your object id> --role "Storage Blob Data Contributor" \
  --scope "$(az storage account show --name <state account> --resource-group <resource group> --query id -o tsv)"
# Role assignments can take a few minutes to take effect; then:
az storage container create --account-name <state account> --name tfstate-identity --auth-mode login
```

The account is private, versioned and Entra-only (no shared keys), so access is by role only. The state account name must
be globally unique (3 to 24 lowercase letters and digits). Subscription Owner is enough to run all of this.

## Setting up the export app (one time, owner)

1. `cd infra/identity`, copy `terraform.tfvars.example` and `backend.hcl.example` to `terraform.tfvars` and `backend.hcl`,
   and fill them in (both gitignored). The backend from the bootstrap above must exist, and your user needs Storage Blob Data Contributor on it. Keep the key `theseus-identity.tfstate`.
2. `az login`, `terraform init -backend-config=backend.hcl`, `terraform plan`, read it, `terraform apply`.
3. `terraform output -raw export_client_id`, and put the value in `~/.config/tasks/export.env` (`chmod 600`) as
   `TASKS_CLIENT_ID=...`.

## Do not

- **Delete or recreate `theseus-export` while an export is in progress.**
- **Make a CI identity able to apply `infra/identity/`.** See the rule above.
- **Commit** `terraform.tfvars`, `backend.hcl`, state, or any name or id from them.
- **Add a client secret** to any registration here. If something seems to need one, stop and ask.
