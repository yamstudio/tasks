namespace YamStudio.Theseus.WebApi;

/// <summary>When the process may talk to a database that is not on this machine (docs/design.md section 11).</summary>
public static class RemoteDatabase
{
    /// <summary>True only when the person set <c>TASKS_ALLOW_REMOTE_DB=1</c> for this one command. Nothing else exempts a host.</summary>
    public static bool IsAllowed(IConfiguration configuration) => configuration["TASKS_ALLOW_REMOTE_DB"] == "1";
}
