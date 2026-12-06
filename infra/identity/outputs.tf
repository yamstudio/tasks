# Client ids are not secrets, but they name the owner's tenant: they go to GitHub environment secrets.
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
