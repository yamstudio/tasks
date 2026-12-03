# The app registration the Microsoft To Do export script signs in with (see docs/import.md).
#
# A public client: the owner signs in interactively with the device-code flow, so there is no client secret, no
# certificate and no redirect URI. It asks for exactly one delegated permission, Microsoft Graph Tasks.Read
# (read-only), and only personal Microsoft accounts can use it. Named <app>-<purpose> like every identity here.
data "azuread_application_published_app_ids" "well_known" {}

data "azuread_service_principal" "msgraph" {
  # Microsoft Graph's well-known application id, looked up from the provider (Microsoft's, public).
  client_id = data.azuread_application_published_app_ids.well_known.result["MicrosoftGraph"]
}

resource "azuread_application" "export" {
  display_name     = "theseus-export"
  sign_in_audience = "PersonalMicrosoftAccount"
  owners           = [var.app_owner_object_id]

  # Required to be 2 for personal accounts.
  api {
    requested_access_token_version = 2
  }

  # Allows the device-code flow (a public client with no secret).
  fallback_public_client_enabled = true

  required_resource_access {
    resource_app_id = data.azuread_service_principal.msgraph.client_id

    resource_access {
      id   = data.azuread_service_principal.msgraph.oauth2_permission_scope_ids["Tasks.Read"]
      type = "Scope"
    }
  }
}
