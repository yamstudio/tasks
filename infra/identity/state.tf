# The Terraform state storage: a private, versioned, Entra-only account with one container per layer.
#
# This layer creates the account that holds its own state, so the very first apply uses local state and is then
# migrated (docs/identities.md, "First apply"). Losing this account loses the state: nothing here may be destroyed.
resource "azurerm_storage_account" "tfstate" {
  name                = var.tfstate_storage_account
  resource_group_name = data.azurerm_resource_group.web.name
  location            = data.azurerm_resource_group.web.location

  account_kind             = "StorageV2"
  account_tier             = "Standard"
  account_replication_type = "LRS"
  min_tls_version          = "TLS1_2"

  # No keys and no anonymous access: only Entra identities with a role on the account can read or write state.
  shared_access_key_enabled       = false
  default_to_oauth_authentication = true
  allow_nested_items_to_be_public = false

  blob_properties {
    versioning_enabled = true

    delete_retention_policy {
      days = 30
    }
    container_delete_retention_policy {
      days = 30
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

# This layer's own state. No CI identity may have any right on this container.
resource "azurerm_storage_container" "tfstate_identity" {
  name                  = "tfstate-identity"
  storage_account_id    = azurerm_storage_account.tfstate.id
  container_access_type = "private"

  lifecycle {
    prevent_destroy = true
  }
}

# The app layer's state (../theseus.tfstate). The CI identities get state roles on this container only.
resource "azurerm_storage_container" "tfstate" {
  name                  = var.tfstate_container
  storage_account_id    = azurerm_storage_account.tfstate.id
  container_access_type = "private"

  lifecycle {
    prevent_destroy = true
  }
}

# Subscription Owner does not grant access to blob data. The owner needs this role to run Terraform against
# the state in this account.
resource "azurerm_role_assignment" "owner_state" {
  scope                = azurerm_storage_account.tfstate.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = var.app_owner_object_id
}
