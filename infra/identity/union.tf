# Tasks on union (docs/union.md, docs/identities.md). Applied by the owner from a laptop, like the rest of this layer.
# Everything here sits ALONGSIDE the Azure identities in main.tf; those go when the Azure hosting is retired (docs/releasing.md).
# No secret anywhere: the deploy identity trusts one GitHub environment, and the sign-in registration is a public client.
#
# What union provides is in its docs/APP-CONTRACT.md and docs/DESIGN.md sections 3.3 and 13.5. Its tenant values (the API's client
# id, the images container, the image-writer role) are variables, never values.

locals {
  blob_actions = "Microsoft.Storage/storageAccounts/blobServices/containers/blobs"

  # The union API's own application role, looked up by its value so no role id has to be copied by hand.
  union_deploy_role_id = data.azuread_service_principal.union_api.app_role_ids["deploy"]
}

data "azuread_service_principal" "union_api" {
  client_id = var.union_api_client_id
}

# --- The deploy identity ---------------------------------------------------------------------------------
# Its service principal's object id IS the app's namespace on union: the label, the data and the image prefix belong to it.
# Recreating it would orphan the app (union's RUNBOOK.md, "Rebinding a label"), hence prevent_destroy on both.

resource "azuread_application" "union_deploy" {
  display_name     = "theseus-union-deploy"
  description      = "GitHub Actions: deploy Tasks to union (label ${var.union_label}). Managed by infra/identity; see docs/identities.md."
  sign_in_audience = "AzureADMyOrg"
  owners           = [var.app_owner_object_id]

  # Declares the permission it is granted below (the grant itself is the app role assignment).
  required_resource_access {
    resource_app_id = var.union_api_client_id

    resource_access {
      id   = local.union_deploy_role_id
      type = "Role"
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "azuread_service_principal" "union_deploy" {
  client_id   = azuread_application.union_deploy.client_id
  description = "Deploy Tasks to union"
  owners      = [var.app_owner_object_id]

  lifecycle {
    prevent_destroy = true
  }
}

# The trust: only a job that runs in this repository's `production` environment can become this identity.
resource "azuread_application_federated_identity_credential" "union_deploy" {
  application_id = azuread_application.union_deploy.id
  display_name   = "github-union-deploy"
  description    = "repo:${var.github_repo}:environment:production"
  issuer         = "https://token.actions.githubusercontent.com"
  subject        = "repo:${var.github_repo}:environment:production"
  audiences      = ["api://AzureADTokenExchange"]
}

# May call union's deploy API (and only that: app-only token, role `deploy`).
resource "azuread_app_role_assignment" "union_deploy" {
  app_role_id         = local.union_deploy_role_id
  principal_object_id = azuread_service_principal.union_deploy.object_id
  resource_object_id  = data.azuread_service_principal.union_api.object_id
}

# May write image archives under its own prefix in the images container and nothing else (no read, list or delete: the role has
# none). The trailing slash matters: ids have a fixed length, so no id is a prefix of another.
resource "azurerm_role_assignment" "union_image_write" {
  scope                = var.union_images_container_id
  role_definition_name = var.union_image_writer_role_name
  principal_id         = azuread_service_principal.union_deploy.object_id
  condition_version    = "2.0"
  condition            = "((!(ActionMatches{'${local.blob_actions}/write'}) AND !(ActionMatches{'${local.blob_actions}/add/action'})) OR @Resource[${local.blob_actions}:path] StringStartsWith '${azuread_service_principal.union_deploy.object_id}/')"
}

# --- Sign-in ---------------------------------------------------------------------------------------------
# The app signs users in itself: OpenID Connect code flow with PKCE as a PUBLIC client (no secret to keep, and no federated trust).
# Single tenant, assignment required, and the owner is the one assignment; the app also checks the tenant, the audience and the
# owner's object id (src/WebApi/SignIn.cs).

resource "azuread_application" "union_signin" {
  display_name     = "theseus-tasks-signin"
  description      = "Sign-in for Tasks on union (label ${var.union_label}). Managed by infra/identity; see docs/identities.md."
  sign_in_audience = "AzureADMyOrg"
  owners           = [var.app_owner_object_id]

  # A public client: no secret, and the flows that need one are refused.
  fallback_public_client_enabled = false

  public_client {
    redirect_uris = ["https://${var.union_public_host}/signin-oidc"]
  }

  lifecycle {
    # Deleting it would stop every sign-in.
    prevent_destroy = true
  }
}

resource "azuread_service_principal" "union_signin" {
  client_id                    = azuread_application.union_signin.client_id
  app_role_assignment_required = true
  owners                       = [var.app_owner_object_id]
}

resource "azuread_app_role_assignment" "union_signin_owner" {
  app_role_id         = "00000000-0000-0000-0000-000000000000" # default access
  principal_object_id = var.app_owner_object_id
  resource_object_id  = azuread_service_principal.union_signin.object_id
}
