# The Entra sign-in in front of the whole app (App Service authentication, "Easy Auth"). Three parts, all in this
# owner-applied layer because they decide who may use the app:
#   1. an app registration, `theseus-web`: what the login page shows, and what the web app authenticates to;
#   2. a user-assigned managed identity, trusted by that registration, so the web app proves itself without a client
#      secret (nothing to store, leak or expire). It must be user-assigned (the web app's system-assigned identity is
#      for SQL and is a different thing) and, on Microsoft's advice, attached to nothing but this web app;
#   3. "assignment required" plus one assignment: only the owner may sign in; without it any user in the tenant could.
#
# Never delete the registration: the web app would stop accepting sign-ins. It holds no secret, so it has no
# credentials block on purpose.
resource "azuread_application" "web" {
  display_name     = "theseus-web"
  description      = "Sign-in for the web app. Managed by infra/identity; see docs/identities.md."
  sign_in_audience = "AzureADMyOrg"
  owners           = [var.app_owner_object_id]

  api {
    oauth2_permission_scope {
      # Fixed, derived from a name: an id is needed, and deriving it keeps it stable and out of the tfvars.
      id                         = uuidv5("url", "https://theseus/web/user_impersonation")
      value                      = "user_impersonation"
      type                       = "User"
      enabled                    = true
      admin_consent_display_name = "Access the web app"
      admin_consent_description  = "Allow the application to access the web app on behalf of the signed-in user."
      user_consent_display_name  = "Access the web app"
      user_consent_description   = "Allow the application to access the web app on your behalf."
    }
  }

  web {
    homepage_url  = var.web_url
    redirect_uris = ["${var.web_url}/.auth/login/aad/callback"]

    implicit_grant {
      id_token_issuance_enabled = true
    }
  }

  # Microsoft Graph, delegated User.Read (sign in and read the signed-in user's profile). Both ids are Microsoft's.
  required_resource_access {
    resource_app_id = "00000003-0000-0000-c000-000000000000"

    resource_access {
      id   = "e1fe6dd8-ba31-4d61-89e7-88639da4683d"
      type = "Scope"
    }
  }

  lifecycle {
    prevent_destroy = true
    # The identifier URI references the app's own client id, so it is its own resource below (the provider's
    # documented pattern for that).
    ignore_changes = [identifier_uris]
  }
}

resource "azuread_application_identifier_uri" "web" {
  application_id = azuread_application.web.id
  identifier_uri = "api://${azuread_application.web.client_id}"
}

resource "azurerm_user_assigned_identity" "signin" {
  name                = "theseus-web-signin"
  resource_group_name = data.azurerm_resource_group.web.name
  location            = data.azurerm_resource_group.web.location
}

# Trust: the registration accepts a token from exactly this identity.
resource "azuread_application_federated_identity_credential" "signin" {
  application_id = azuread_application.web.id
  display_name   = "web-app-managed-identity"
  description    = "theseus-web-signin (user-assigned managed identity attached to the web app)"
  issuer         = "https://login.microsoftonline.com/${var.tenant_id}/v2.0"
  subject        = azurerm_user_assigned_identity.signin.principal_id
  audiences      = ["api://AzureADTokenExchange"]
}

resource "azuread_service_principal" "web_signin" {
  client_id                    = azuread_application.web.client_id
  app_role_assignment_required = true
  owners                       = [var.app_owner_object_id]
}

resource "azuread_app_role_assignment" "owner" {
  app_role_id         = "00000000-0000-0000-0000-000000000000" # default access
  principal_object_id = var.app_owner_object_id
  resource_object_id  = azuread_service_principal.web_signin.object_id
}
