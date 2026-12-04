using System.Data.Common;

namespace YamStudio.Theseus.Core.Safety;

/// <summary>
/// Refuses database connection strings that point anywhere but this machine, so a development tool
/// or test can never touch a real database by accident (docs/design.md section 11).
/// </summary>
public static class DatabaseGuard
{
    private static readonly string[] ServerKeys = ["Server", "Data Source", "Address", "Addr", "Network Address"];

    /// <summary>True when the connection string names only a loopback or LocalDB server.</summary>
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

    private static bool IsLocalServer(string server)
    {
        var host = server.Trim();
        if (host.StartsWith("tcp:", StringComparison.OrdinalIgnoreCase))
        {
            host = host[4..];
        }

        if (host.StartsWith("(localdb)\\", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        // Drop the instance name or port: "localhost\SQLEXPRESS", "127.0.0.1,14335", "[::1],1433".
        if (host.StartsWith('['))
        {
            var close = host.IndexOf(']', StringComparison.Ordinal);
            if (close < 0)
            {
                return false;
            }

            host = host[1..close];
        }
        else
        {
            var cut = host.IndexOfAny([',', '\\']);
            if (cut >= 0)
            {
                host = host[..cut];
            }
        }

        return host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            || host == "127.0.0.1"
            || host == "::1"
            || host == ".";
    }
}
