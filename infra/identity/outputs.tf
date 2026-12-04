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
