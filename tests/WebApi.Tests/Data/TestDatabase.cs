using Microsoft.EntityFrameworkCore;

using Npgsql;

using YamStudio.Theseus.Core.Safety;
using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.WebApi.Tests.Data;

/// <summary>
/// A fresh, empty database on the local Postgres (scripts/dev-db.zsh, or a service container in CI),
/// migrated with the real migrations and dropped afterwards. Refuses non-local servers.
/// </summary>
public sealed class TestDatabase : IAsyncLifetime
{
    private readonly string name = "tasks_test_" + Guid.NewGuid().ToString("N")[..12];
    private string serverConnection = "";

    public string ConnectionString { get; private set; } = "";

    public TasksDbContext CreateContext() =>
        new(new DbContextOptionsBuilder<TasksDbContext>().UseNpgsql(ConnectionString).Options);

    public async ValueTask InitializeAsync()
    {
        var baseConnection = Environment.GetEnvironmentVariable("TASKS_DB_CONNECTION")
            ?? throw new InvalidOperationException(
                "TASKS_DB_CONNECTION is not set. Start the local database (scripts/dev-db.zsh up) and run: set -a; source ~/.config/tasks/dev-db.env; set +a");
        DatabaseGuard.EnsureAllowed(baseConnection, allowRemote: false);

        serverConnection = new NpgsqlConnectionStringBuilder(baseConnection) { Database = "postgres", Pooling = false }.ConnectionString;
        ConnectionString = new NpgsqlConnectionStringBuilder(baseConnection) { Database = name }.ConnectionString;

        await ExecuteOnServerAsync($"CREATE DATABASE \"{name}\"");
        await using var db = CreateContext();
        await db.Database.MigrateAsync();
    }

    public async ValueTask DisposeAsync()
    {
        NpgsqlConnection.ClearAllPools();
        await ExecuteOnServerAsync($"DROP DATABASE IF EXISTS \"{name}\" WITH (FORCE)");
    }

    private async Task ExecuteOnServerAsync(string sql)
    {
        await using var connection = new NpgsqlConnection(serverConnection);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }
}
