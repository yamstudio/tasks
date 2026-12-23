variable "subscription_id" {
  type        = string
  description = "Azure subscription id. Kept out of the repo: the repo is public."
}

variable "tenant_id" {
  type        = string
  description = "Entra tenant id. Kept out of the repo: the repo is public."
}

variable "state_resource_group" {
  type        = string
  description = "Resource group (created by hand) holding the Terraform state account."
}

variable "tfstate_storage_account" {
  type        = string
  description = "Name of the storage account this layer creates to hold its Terraform state (in state_resource_group). Globally unique, 3 to 24 lowercase letters and digits. Kept out of the repo: the repo is public."
}

variable "github_repo" {
  type        = string
  description = "The repository part of the OIDC subject (the immutable form, owner@id/name@id) whose `production` environment may deploy."
  default     = "yamstudio/tasks"
}

variable "app_owner_object_id" {
  type        = string
  description = "Object id of the one user allowed to sign in to the app. Kept out of the repo."
}

variable "admin_object_id" {
  type        = string
  description = "Object id of the account that runs Terraform: reads and writes the state. Not the sign-in user's day-to-day account."
}

# --- Tasks on union (union.tf). Values come from the owner's gitignored terraform.tfvars; see terraform.tfvars.example. ---

variable "union_label" {
  type        = string
  description = "The app's hostname label on union (also the unix user and the database name). Must match the image's union.label (the Containerfile's UNION_LABEL)."

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,23}$", var.union_label))
    error_message = "union_label must match ^[a-z][a-z0-9-]{1,23}$."
  }
}

variable "union_public_host" {
  type        = string
  description = "The app's public host name, <label>.<union's domain>. It is the sign-in redirect's host. Kept out of the repo: the repo is public."

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,23}\\.[a-z0-9.-]+$", var.union_public_host)) && startswith(var.union_public_host, "${var.union_label}.")
    error_message = "union_public_host must be <union_label>.<domain>, host name only (no scheme, no path)."
  }
}

variable "union_api_client_id" {
  type        = string
  description = "Client id of union's API registration (published by union's identity layer). The deploy identity is granted its `deploy` role. Kept out of the repo: the repo is public."
}

variable "union_images_container_id" {
  type        = string
  description = "Resource id of union's images container (the platform output images_container_id). The deploy identity may write under its own prefix there."
}

variable "union_image_writer_role_name" {
  type        = string
  description = "Name of union's custom write-only role (the platform output image_writer_role_name)."
}
