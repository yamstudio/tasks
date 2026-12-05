using System.Data.Common;
using System.Net;

namespace YamStudio.Theseus.Core.Safety;

/// <summary>
/// Refuses database connection strings that point anywhere but this machine, so a development tool
/// or test can never touch a real database by accident (docs/design.md section 11).
/// </summary>
public static class DatabaseGuard
{
    private static readonly string[] ServerKeys = ["Host", "Server"];

    /// <summary>True when the connection string names only a loopback host or a unix-socket directory.</summary>
    public static bool IsLocal(string connectionString)
    {
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            return false;
        }

        DbConnectionStringBuilder builder;
        try
        {
            builder = new DbConnectionStringBuilder { ConnectionString = connectionString };
        }
        catch (ArgumentException)
        {
            return false;
        }

        string? server = null;
        foreach (var key in ServerKeys)
        {
            if (builder.TryGetValue(key, out var value))
            {
                if (server is not null)
                {
                    return false; // ambiguous: several server keys
                }

                server = value as string;
            }
        }

        return server is not null && IsLocalServer(server);
    }

    /// <summary>Throws unless <paramref name="allowRemote"/> is set or the connection string is local.</summary>
    public static void EnsureAllowed(string connectionString, bool allowRemote)
    {
        if (!allowRemote && !IsLocal(connectionString))
        {
            throw new InvalidOperationException(
                "Refusing to use a non-local database. Local development uses scripts/dev-db.zsh; "
                + "a real database is only reachable from the deployed environment.");
        }
    }

    // A unix-socket directory ("/var/run/postgresql") is local by construction: only processes on this machine can reach it.
    // Loopback means localhost or any loopback address. Several hosts (Npgsql accepts a comma-separated list) must all be local.
    private static bool IsLocalServer(string server)
    {
        var hosts = server.Split(',', StringSplitOptions.TrimEntries);
        return hosts.All(IsLocalHost);
    }

    private static bool IsLocalHost(string host)
    {
        if (host.StartsWith('/'))
        {
            return true;
        }

        if (host.StartsWith('[') && host.EndsWith(']'))
        {
            host = host[1..^1];
        }

        return host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            || (IPAddress.TryParse(host, out var address) && IPAddress.IsLoopback(address));
    }
}
