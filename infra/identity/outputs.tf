# Not a secret, but it identifies the owner's tenant, so it goes into ~/.config/tasks/export.env (outside the repo),
# never into a committed file.
output "export_client_id" {
  description = "Client id of the export app registration (TASKS_CLIENT_ID for scripts/export-todo.zsh)."
  value       = azuread_application.export.client_id
}
