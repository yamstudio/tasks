using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

using YamStudio.Theseus.Core.Safety;
using YamStudio.Theseus.WebApi;
using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.Migrate;

/// <summary>Applies every pending EF migration to the database named by the environment, then exits. Idempotent.</summary>
public static class Migrator
{
    /// <summary>0 on success, 1 when a migration failed, 2 when the database settings are missing or point somewhere not local.</summary>
    public static async Task<int> RunAsync(IConfiguration configuration, TextWriter output, TextWriter error, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        ArgumentNullException.ThrowIfNull(output);
        ArgumentNullException.ThrowIfNull(error);

        string connection;
        try
        {
            connection = DatabaseConnection.Resolve(configuration);
            // On union the database is a unix socket, which the guard counts as local; a TCP host elsewhere is refused.
            DatabaseGuard.EnsureAllowed(connection, allowRemote: RemoteDatabase.IsAllowed(configuration));
        }
        catch (InvalidOperationException e)
        {
            error.WriteLine(e.Message);
            return 2;
        }

        try
        {
            await using var db = new TasksDbContext(new DbContextOptionsBuilder<TasksDbContext>().UseNpgsql(connection).Options);
            var pending = (await db.Database.GetPendingMigrationsAsync(cancellationToken)).Count();
            await db.Database.MigrateAsync(cancellationToken);
            output.WriteLine($"migrations applied: {pending}");
            return 0;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            // The platform shows this output to the deploy job. A failed migration says which migration and why; no row data is read.
            error.WriteLine($"migration failed: {e.GetType().Name}: {e.Message}");
            return 1;
        }
    }
}
