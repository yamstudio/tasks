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

variable "web_location" {
  type        = string
  description = "Region for the App Service plan and web app. Null means the resource group's region. Set it when the subscription has no App Service quota there (quota is per region)."
  default     = null
}

variable "app_service_sku" {
  type        = string
  description = "App Service plan SKU (Linux). B1 is the default. F1 is free but needs free-tier quota (a subscription may have none in a given region) and has no always-on."
  default     = "B1"
}
