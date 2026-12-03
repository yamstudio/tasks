# Terraform for the Azure resources

Two layers, two state files, two appliers. **Read `docs/identities.md` first.**

| Directory | Manages | Applied by | State |
|---|---|---|---|
| `infra/identity/` | Entra app registrations (today: `theseus-export`; later the CI identities and the web sign-in app) and role assignments | the owner, from a laptop, rarely | container `tfstate-theseus-identity`, key `theseus-identity.tfstate` |
| `infra/` (not yet created) | web app, its plan, the SQL server and database | the release workflow, after approval | container `tfstate-theseus`, key `theseus.tfstate` |

Resource groups are created by hand and only read by Terraform.

**This repo is public.** Environment-specific names and ids (tenant, subscription, resource group, state storage, the
owner's object id) live in gitignored files in each layer, never in `.tf`:

- `terraform.tfvars`: values for every variable in that layer's `variables.tf`. Copy `terraform.tfvars.example`.
- `backend.hcl`: copy that layer's `backend.hcl.example` and fill it in.

The data guard blocks `*.tfvars`, `backend.hcl`, `*.tfstate*` and `.terraform/` from being committed. The provider lock
file (`.terraform.lock.hcl`) is committed.

State is in a private, versioned, Entra-only blob container. Container and key names carry the codename so they can never collide with another project's state on a shared storage account: pointing two projects at the same container and key would make one plan against the other's resources. The signed-in user needs a data-plane role (Storage Blob Data Contributor) on the container; subscription Owner is not enough. State can contain whatever an attribute holds, so treat it
as sensitive even though this layer holds no secrets.

## Use (owner)

```zsh
az login
cd infra/identity
terraform init -backend-config=backend.hcl
terraform plan
```

Read the plan before anything else, apply only when you are sure, and do not paste plan output anywhere public.
`terraform output export_client_id` prints the client id for the export script (see `docs/import.md`).

## Rules for Claude

- Allowed without asking: `terraform fmt`, `terraform init -backend=false`, `terraform validate`.
- `terraform plan` or anything using the owner's Azure login only when the owner asks. Never `apply`, `destroy`,
  `import` or `state`.
- Never commit or paste a name or id from the tfvars or backend files.

## In CI

`ci.yml`, job `terraform`: `terraform fmt -check` and `validate` with no backend and no credentials. A read-only plan job
and the release apply job come with the app layer.
