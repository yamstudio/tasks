variable "subscription_id" {
  type        = string
  description = "Azure subscription id. Kept out of the repo: the repo is public."
}

variable "tenant_id" {
  type        = string
  description = "Entra tenant id. Kept out of the repo: the repo is public."
}

variable "web_resource_group" {
  type        = string
  description = "Resource group (created by hand) holding the app's resources and the Terraform state account."
}

variable "tfstate_storage_account" {
  type        = string
  description = "Name of the storage account this layer creates to hold Terraform state (in web_resource_group). Globally unique, 3 to 24 lowercase letters and digits. Kept out of the repo: the repo is public."
}

variable "tfstate_container" {
  type        = string
  description = "Blob container (created here) for the APP layer's state (infra/theseus.tfstate). This layer's own state is in tfstate-identity."
  default     = "tfstate"
}

variable "github_repo" {
  type        = string
  description = "GitHub repository (owner/name) whose workflows may use the CI identities."
  default     = "yamstudio/tasks"
}

variable "app_owner_object_id" {
  type        = string
  description = "Object id of the owner of the app registrations. Kept out of the repo: the repo is public."
}
