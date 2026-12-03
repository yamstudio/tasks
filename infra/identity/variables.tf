variable "tenant_id" {
  type        = string
  description = "Entra tenant id. Kept out of the repo: the repo is public."
}

variable "app_owner_object_id" {
  type        = string
  description = "Object id of the owner of the app registrations. Kept out of the repo: the repo is public."
}
