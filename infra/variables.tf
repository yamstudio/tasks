variable "subscription_id" {
  type        = string
  description = "Azure subscription id. Kept out of the repo: the repo is public."
}

variable "tenant_id" {
  type        = string
  description = "Entra tenant id (the sign-in's issuer, the SQL admin's tenant). Kept out of the repo."
}

variable "web_resource_group" {
  type        = string
  description = "Resource group (created by hand) holding the plan, web app and SQL server."
}

variable "sql_server_name" {
  type        = string
  description = "Name of the SQL server dedicated to this app, in the web resource group. Globally unique. Kept out of the repo."
}

variable "sql_admin_login" {
  type        = string
  description = "Entra login of the SQL server's admin (the owner). Kept out of the repo."
}

variable "sql_admin_object_id" {
  type        = string
  description = "Object id of the SQL server's Entra admin (the owner). Kept out of the repo."
}

variable "aad_client_id" {
  type        = string
  description = "Client id of the theseus-web sign-in app registration (output signin_client_id of infra/identity)."
}

variable "app_service_sku" {
  type        = string
  description = "App Service plan SKU. F1 is free but needs free-tier quota in the region (a new subscription may have none) and has no always-on; B1 is the paid fallback."
  default     = "F1"
}

variable "web_location" {
  type        = string
  description = "Azure region for the App Service plan and web app, if it must differ from the resource group's (for example where the subscription has free-tier quota). The SQL server stays in the resource group's region."
  default     = null
}
