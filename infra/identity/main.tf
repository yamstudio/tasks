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

# The grants on the app layer's resources (plan, web app, SQL server) can exist only once infra/ has created them, and
# infra/ cannot create a top-level resource from CI (see below), so the owner applies it once from the laptop first.
# Order: 1. apply this layer with app_layer_applied = false (the default); 2. apply infra/ from the laptop;
# 3. set app_layer_applied = true and apply this layer again. See docs/identities.md.
data "azurerm_service_plan" "plan" {
  count = var.app_layer_applied ? 1 : 0

  name                = local.app.plan
  resource_group_name = var.web_resource_group
}

data "azurerm_windows_web_app" "web" {
  count = var.app_layer_applied ? 1 : 0

  name                = local.app.web_app
  resource_group_name = var.web_resource_group
}

data "azurerm_mssql_server" "sql" {
  count = var.app_layer_applied ? 1 : 0

  name                = var.sql_server_name
  resource_group_name = var.web_resource_group
}

locals {
  # Names the app layer gives its resources (the SQL server's name is in the tfvars, not here). Keep in step with infra/.
  app = {
    plan    = "theseus"
    web_app = "theseusweb"
  }

  scopes = merge(
    {
      web_resource_group = data.azurerm_resource_group.web.id
      tfstate_container  = azurerm_storage_container.tfstate.resource_manager_id
      signin_identity    = azurerm_user_assigned_identity.signin.id
    },
    var.app_layer_applied ? {
      service_plan = one(data.azurerm_service_plan.plan[*].id)
      web_app      = one(data.azurerm_windows_web_app.web[*].id)
      sql_server   = one(data.azurerm_mssql_server.sql[*].id)
    } : {},
  )

  # THE access table. One row = one grant. If it is not in this list, the identity cannot do it.
  #
  # Deliberately NOT Contributor on the whole resource group: the Terraform state account lives in it, and a
  # Contributor there could re-enable shared-key access and read the state (which can hold secrets). So CI
  # gets Contributor on the specific resources it manages, and Reader on the group (needed to look it up).
  # Consequence: CI can change those resources but cannot create a new top-level resource; adding one is an
  # owner step (apply it once from the laptop, or add a row here).
  #
  # Rows whose scope is a resource of the app layer apply only once app_layer_applied is true.
  #
  # Database-level rights for the migrate identity (a SQL user in the database) cannot be expressed in Terraform:
  # see docs/identities.md, "Manual steps".
  all_grants = [
    { identity = "plan", scope = "web_resource_group", role = "Reader" },
    { identity = "plan", scope = "tfstate_container", role = "Storage Blob Data Reader" },

    { identity = "infra", scope = "web_resource_group", role = "Reader" },
    { identity = "infra", scope = "service_plan", role = "Contributor" },
    { identity = "infra", scope = "web_app", role = "Contributor" },
    { identity = "infra", scope = "sql_server", role = "Contributor" },
    { identity = "infra", scope = "tfstate_container", role = "Storage Blob Data Contributor" },
    # Lets infra attach the sign-in identity to the web app (and nothing else about it).
    { identity = "infra", scope = "signin_identity", role = "Managed Identity Operator" },

    { identity = "deploy", scope = "web_app", role = "Website Contributor" },

    { identity = "migrate", scope = "sql_server", role = local.sql_firewall_role },
  ]

  grants = [for g in local.all_grants : g if contains(keys(local.scopes), g.scope)]

  sql_firewall_role = "theseus-sql-firewall-rule-writer"
}

# The migrate identity opens and closes its own temporary SQL firewall rule for the runner and nothing else on the
# server: tighter than the built-in "SQL Server Contributor". The server holds only this app's database.
resource "azurerm_role_definition" "sql_firewall_rule_writer" {
  count = var.app_layer_applied ? 1 : 0

  name        = local.sql_firewall_role
  scope       = one(data.azurerm_mssql_server.sql[*].id)
  description = "Create, list and delete SQL server firewall rules, nothing else."

  permissions {
    actions = [
      "Microsoft.Sql/servers/read",
      "Microsoft.Sql/servers/firewallRules/read",
      "Microsoft.Sql/servers/firewallRules/write",
      "Microsoft.Sql/servers/firewallRules/delete",
    ]
  }

  assignable_scopes = [one(data.azurerm_mssql_server.sql[*].id)]
}

resource "azurerm_role_assignment" "ci" {
  for_each = { for g in local.grants : "${g.identity}/${g.scope}/${g.role}" => g }

  scope                = local.scopes[each.value.scope]
  role_definition_name = each.value.role
  principal_id         = azuread_service_principal.ci[each.value.identity].object_id

  depends_on = [azurerm_role_definition.sql_firewall_rule_writer]
}
