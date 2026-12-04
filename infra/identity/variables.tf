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

variable "sql_server_name" {
  type        = string
  description = "Name of the SQL server dedicated to this app (in web_resource_group), created by the app layer. Kept out of the repo: the repo is public."
}

variable "app_layer_applied" {
  type        = bool
  description = "Set to true once infra/ has created the plan, web app and SQL server: only then can this layer grant rights on them. See docs/identities.md."
  default     = false
}

variable "web_url" {
  type        = string
  description = "The web app's public address (https://<web app name>.<Azure's App Service domain>), used as the sign-in redirect. Kept out of the repo: the repo is public."
}
