# Not secrets: client ids are public identifiers. They become GitHub *variables* (AZURE_CLIENT_ID_PLAN at repo
# level, AZURE_CLIENT_ID per environment); see docs/identities.md. They name the owner's tenant, so they are never
# committed.
output "client_ids" {
  description = "Client id of each CI identity, keyed by name (plan, infra, deploy, migrate)."
  value       = { for k, a in azuread_application.ci : k => a.client_id }
}

output "tenant_id" {
  value = var.tenant_id
}

output "subscription_id" {
  value = var.subscription_id
}

output "export_client_id" {
  description = "Client id of the export app registration (TASKS_CLIENT_ID for scripts/export-todo.zsh)."
  value       = azuread_application.export.client_id
}

output "signin_client_id" {
  description = "Client id of the sign-in app registration: the aad_client_id value for infra/ (TF_VARS)."
  value       = azuread_application.web.client_id
}

# --- Tasks on union (union.tf). Client ids are not secrets, but they name the owner's tenant: they go to GitHub environment secrets. ---
output "union_deploy_client_id" {
  description = "Client id of the deploy identity: the UNION_DEPLOY_CLIENT_ID environment secret for `production` (docs/releasing.md)."
  value       = azuread_application.union_deploy.client_id
}

output "union_deploy_object_id" {
  description = "Object id of the deploy identity's service principal: the app's namespace on union and its image prefix. Never recreate the identity."
  value       = azuread_service_principal.union_deploy.object_id
}

output "union_signin_client_id" {
  description = "Client id of the sign-in registration: APP_ENTRA_CLIENT_ID in the UNION_APP_ENV environment secret."
  value       = azuread_application.union_signin.client_id
}
