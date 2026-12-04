namespace YamStudio.Theseus.WebApi;

/// <summary>When the process may talk to a database that is not on this machine (docs/design.md section 11).</summary>
public static class RemoteDatabase
{
    /// <summary>True on Azure App Service, or when the person set <c>TASKS_ALLOW_REMOTE_DB=1</c> for this one command.</summary>
    public static bool IsAllowed(IConfiguration configuration) =>
        !string.IsNullOrEmpty(configuration["WEBSITE_SITE_NAME"]) || configuration["TASKS_ALLOW_REMOTE_DB"] == "1";
}
