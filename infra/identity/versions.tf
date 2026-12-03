terraform {
  required_version = ">= 1.15.0"

  required_providers {
    azuread = {
      source  = "hashicorp/azuread"
      version = "~> 3.0"
    }
  }

  # Own state, in its OWN container (tfstate-theseus-identity), separate from the app layer: this layer is applied by the
  # owner from a laptop, never by CI, and no CI identity may have any right on this container.
  # Names come from -backend-config=backend.hcl.
  backend "azurerm" {
    use_azuread_auth = true
  }
}

provider "azuread" {
  tenant_id = var.tenant_id
}
