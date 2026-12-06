// One-time importer: reads the file written by scripts/convert-export.zsh and writes it to the database.
// Usage: dotnet run --project src/Importer -- <converted.json> [-n|--dry-run] [--allow-remote]
// The connection string comes from TASKS_DB_CONNECTION (scripts/dev-db.zsh), or from PGHOST, PGUSER and PGDATABASE on union. It refuses a non-local database
// unless the owner passes --allow-remote. Output is counts only: never task content.
using System.Text.Json;

using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

using YamStudio.Theseus.Core.Safety;
using YamStudio.Theseus.WebApi;
using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.Importer;

public static class Cli
{
    public static async Task<int> RunAsync(string[] args)
    {
        ArgumentNullException.ThrowIfNull(args);
        var flags = args.Where(a => a.StartsWith('-')).ToHashSet();
        var paths = args.Where(a => !a.StartsWith('-')).ToList();
        if (flags.Contains("-h") || flags.Contains("--help") || paths.Count != 1)
        {
            Console.Error.WriteLine("usage: importer <converted.json> [-n|--dry-run] [--allow-remote]");
            return paths.Count == 1 ? 0 : 2;
        }

        var dryRun = flags.Contains("-n") || flags.Contains("--dry-run");
        string connection;
        try
        {
            connection = DatabaseConnection.Resolve(new ConfigurationBuilder().AddEnvironmentVariables().Build());
        }
        catch (InvalidOperationException e)
        {
            Console.Error.WriteLine(e.Message);
            return 2;
        }

        DatabaseGuard.EnsureAllowed(connection, allowRemote: flags.Contains("--allow-remote"));

        var json = await File.ReadAllTextAsync(paths[0]);
        var export = JsonSerializer.Deserialize<ConvertedExport>(json, JsonSerializerOptions.Web)
            ?? throw new InvalidOperationException("Empty file.");

        await using var db = new TasksDbContext(new DbContextOptionsBuilder<TasksDbContext>().UseNpgsql(connection).Options);
        if ((await db.Database.GetPendingMigrationsAsync()).Any())
        {
            Console.Error.WriteLine("The database has pending migrations. Locally: dotnet ef database update --project src/WebApi");
            return 2;
        }

        try
        {
            var summary = await ImportRunner.RunAsync(db, export, DateTime.UtcNow, dryRun, CancellationToken.None);
            Console.WriteLine($"{(dryRun ? "dry run: would create" : "created")} {summary.Created}, update {summary.Updated}, skip {summary.Skipped}");
            foreach (var warning in summary.Warnings)
            {
                Console.WriteLine($"warning: {warning}");
            }

            if (dryRun)
            {
                return 0;
            }

            await using var verifyDb = new TasksDbContext(new DbContextOptionsBuilder<TasksDbContext>().UseNpgsql(connection).Options);
            var problems = await ImportRunner.VerifyAsync(verifyDb, export, CancellationToken.None);
            if (problems.Count > 0)
            {
                Console.Error.WriteLine($"VERIFY FAILED: {problems.Count} problem(s)");
                foreach (var problem in problems.Take(50))
                {
                    Console.Error.WriteLine($"  {problem}");
                }

                return 1;
            }

            Console.WriteLine($"verified: {export.Lists.Count} lists, {export.Tasks.Count} tasks, {export.Tasks.Sum(t => t.Steps.Count)} steps match the file");
            return 0;
        }
        catch (ImportException ex)
        {
            Console.Error.WriteLine(ex.Message);
            foreach (var detail in ex.Details.Take(50))
            {
                Console.Error.WriteLine($"  {detail}");
            }

            return 1;
        }
    }
}
