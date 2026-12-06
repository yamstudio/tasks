# Identities and secrets

Read this before touching `infra/`, `.github/workflows/` or any Azure role.

**The repo is public.** No tenant, subscription, resource group, storage account, object id or host name in a committed file, log, comment or PR.

**No password, key or client secret exists** for this app. People sign in interactively; a workflow proves who it is with a short-lived GitHub OIDC token. If something seems to need a secret value, stop and ask.

## One Terraform layer, applied by the owner

`infra/identity/` is applied by the owner from a laptop, never by CI: the thing that deploys must not be able to change who may deploy. It holds:

| What | Purpose |
|---|---|
| `theseus-union-deploy` | the deploy identity. Trusts only this repository's `production` environment; holds union's `deploy` app role and may write image archives under its own prefix, nothing else |
| `theseus-tasks-signin` | the sign-in registration: public client, one redirect (`https://<host>/signin-oidc`), assignment required, the owner assigned |
| the state storage account | this layer's own Terraform state (private, versioned, Entra-only) |

**Never recreate the deploy identity.** Its object id is the app's namespace on union: the label, the data and the image prefix belong to it. It carries `prevent_destroy`; the recovery, if it happens anyway, is in union's `RUNBOOK.md`.

Values go in the gitignored `terraform.tfvars` (see `terraform.tfvars.example`) and `backend.hcl`. Union's values come from its Terraform outputs.

## Use

```zsh
az login
cd infra/identity
terraform init -backend-config=backend.hcl
terraform plan    # read it; do not paste it anywhere public
terraform apply
```

## From nothing

The layer creates the account that holds its own state. Create the resource group by hand, add a gitignored `local_override.tf` with `terraform { backend "local" {} }`, `init`, `apply`; then delete the override, wait for the new blob role to take effect, `terraform init -migrate-state -backend-config=backend.hcl`, check that `plan` reports no changes, and delete the local state files.

## Rules for Claude
- Allowed without asking: `terraform fmt`, `terraform init -backend=false`, `terraform validate`.
- `plan`, `output`, or anything using the owner's login only when the owner asks. Never `apply`, `destroy`, `import` or `state`.
- Never destroy the state account or its container.
