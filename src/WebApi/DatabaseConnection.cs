using Npgsql;

namespace YamStudio.Theseus.WebApi;

/// <summary>
/// Where the connection string comes from. Locally and in CI it is <c>TASKS_DB_CONNECTION</c> (scripts/dev-db.zsh). On union
/// (docs/hosting.md) the platform injects the standard libpq variables instead, because a deploy cannot set a <c>TASKS_*</c> key:
/// <c>PGHOST</c> is the unix-socket directory, <c>PGUSER</c> and <c>PGDATABASE</c> both the app's label, and there is no password
/// (peer authentication).
/// </summary>
public static class DatabaseConnection
{
    public const string ExplicitKey = "TASKS_DB_CONNECTION";

    /// <summary>The explicit connection string if one is set, otherwise one built from <c>PGHOST</c>, <c>PGUSER</c> and <c>PGDATABASE</c>.</summary>
    public static string Resolve(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);

        var explicitConnection = configuration[ExplicitKey];
        if (!string.IsNullOrWhiteSpace(explicitConnection))
        {
            return explicitConnection;
        }

        var host = configuration["PGHOST"];
        if (string.IsNullOrWhiteSpace(host))
        {
            throw new InvalidOperationException(
                $"{ExplicitKey} is not set. Locally: set -a; source ~/.config/tasks/dev-db.env; set +a");
        }

        var user = configuration["PGUSER"];
        var database = configuration["PGDATABASE"];
        if (string.IsNullOrWhiteSpace(user) || string.IsNullOrWhiteSpace(database))
        {
            throw new InvalidOperationException("PGHOST is set, so PGUSER and PGDATABASE must be too.");
        }

        // Spelled out (not left to Npgsql's own environment defaults) so the local-database guard can read the host.
        return new NpgsqlConnectionStringBuilder { Host = host, Username = user, Database = database }.ConnectionString;
    }
}
