# The identities GitHub Actions uses for this app, and exactly what each may do.
# Read docs/identities.md first. There are NO passwords or keys here: GitHub proves who it is with a
# short-lived OIDC token, and each identity trusts only one subject (a PR, or one GitHub environment).
#
# Applied by the owner from a laptop. CI must never be able to change this file's effects, otherwise the
# thing that changes infrastructure could also change who is allowed to.

locals {
  # name => the GitHub context allowed to become this identity.
  identities = {
    plan = {
      purpose = "terraform plan on pull requests (read-only)"
      subject = "repo:${var.github_repo}:pull_request"
    }
    infra = {
      purpose = "terraform apply on release (approval-gated environment)"
      subject = "repo:${var.github_repo}:environment:production-infra"
    }
    deploy = {
      purpose = "publish the app to the web app"
      subject = "repo:${var.github_repo}:environment:production"
    }
    migrate = {
      purpose = "apply schema migrations to the database (approval-gated environment)"
      subject = "repo:${var.github_repo}:environment:production-migrations"
    }
  }
}

# --- Lookup: the resource group is created and permissioned by hand and is not managed here -------------

data "azurerm_resource_group" "web" {
  name = var.web_resource_group
}

# --- The identities --------------------------------------------------------------------------------

resource "azuread_application" "ci" {
  for_each = local.identities

  display_name     = "theseus-${each.key}"
  description      = "GitHub Actions: ${each.value.purpose}. Managed by infra/identity; see docs/identities.md."
  sign_in_audience = "AzureADMyOrg"
  owners           = [var.app_owner_object_id]
}

resource "azuread_service_principal" "ci" {
  for_each = local.identities

  client_id   = azuread_application.ci[each.key].client_id
  description = each.value.purpose
  owners      = [var.app_owner_object_id]
}

# The trust: Entra will hand out a token for theseus-<name> ONLY to a GitHub job whose token says it is
# exactly this subject. A workflow on any other branch or environment gets refused.
resource "azuread_application_federated_identity_credential" "ci" {
  for_each = local.identities

  application_id = azuread_application.ci[each.key].id
  display_name   = "github-${each.key}"
  description    = each.value.subject
  issuer         = "https://token.actions.githubusercontent.com"
  subject        = each.value.subject
  audiences      = ["api://AzureADTokenExchange"]
}

# --- Rights ----------------------------------------------------------------------------------------

locals {
  scopes = {
    web_resource_group = data.azurerm_resource_group.web.id
    tfstate_container  = azurerm_storage_container.tfstate.resource_manager_id
  }

  # THE access table. One row = one grant. If it is not in this list, the identity cannot do it.
  #
  # Deliberately NOT Contributor on the whole resource group: the Terraform state account lives in it, and a
  # Contributor there could re-enable shared-key access and read the state (which can hold secrets). So CI
  # gets Contributor on the specific resources it manages, and Reader on the group (needed to look it up).
  # Consequence: CI can change those resources but cannot create a new top-level resource; adding one is an
  # owner step (apply it once from the laptop, or add a row here).
  #
  # Not yet here, because the resources do not exist until the app layer (infra/) creates them: the infra
  # identity's Contributor on the App Service plan, web app and SQL server, the deploy identity's Website
  # Contributor on the web app, the migrate identity's custom SQL firewall-rule role on the SQL server, and
  # the sign-in app registration, its managed identity and the "assignment required" setting. They are added
  # with the app layer, as rows here (and files next to this one).
  grants = [
    { identity = "plan", scope = "web_resource_group", role = "Reader" },
    { identity = "plan", scope = "tfstate_container", role = "Storage Blob Data Reader" },

    { identity = "infra", scope = "web_resource_group", role = "Reader" },
    { identity = "infra", scope = "tfstate_container", role = "Storage Blob Data Contributor" },
  ]
}

resource "azurerm_role_assignment" "ci" {
  for_each = { for g in local.grants : "${g.identity}/${g.scope}/${g.role}" => g }

  scope                = local.scopes[each.value.scope]
  role_definition_name = each.value.role
  principal_id         = azuread_service_principal.ci[each.value.identity].object_id
}
