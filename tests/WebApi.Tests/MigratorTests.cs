using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

using YamStudio.Theseus.Migrate;
using YamStudio.Theseus.WebApi.Tests.Data;

namespace YamStudio.Theseus.WebApi.Tests;

/// <summary>The image's migrate executable: it is what union runs before a new version starts.</summary>
public sealed class MigratorTests(EmptyTestDatabase database) : IClassFixture<EmptyTestDatabase>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static IConfiguration Config(string connection) =>
        new ConfigurationBuilder().AddInMemoryCollection([new("TASKS_DB_CONNECTION", connection)]).Build();

    private static async Task<(int Code, string Out, string Err)> RunAsync(IConfiguration configuration)
    {
        using var output = new StringWriter();
        using var error = new StringWriter();
        var code = await Migrator.RunAsync(configuration, output, error, Ct);
        return (code, output.ToString(), error.ToString());
    }

    [Fact]
    public async Task It_creates_the_schema_and_a_second_run_changes_nothing()
    {
        var first = await RunAsync(Config(database.ConnectionString));
        var second = await RunAsync(Config(database.ConnectionString));

        Assert.Equal(0, first.Code);
        Assert.DoesNotContain("applied: 0", first.Out, StringComparison.Ordinal);
        Assert.Equal(0, second.Code);
        Assert.Contains("applied: 0", second.Out, StringComparison.Ordinal);

        await using var db = database.CreateContext();
        Assert.Empty(await db.Database.GetPendingMigrationsAsync(Ct));
        Assert.True(await db.Tasks.CountAsync(Ct) >= 0); // the tables exist
    }

    [Fact]
    public async Task Missing_database_settings_exit_with_2_and_say_why()
    {
        var result = await RunAsync(Config(""));

        Assert.Equal(2, result.Code);
        Assert.Contains("TASKS_DB_CONNECTION", result.Err, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_remote_database_is_refused_with_2()
    {
        var result = await RunAsync(Config("Host=db.example.test;Database=app"));

        Assert.Equal(2, result.Code);
    }

    [Fact]
    public async Task A_database_that_cannot_be_reached_exits_with_1_and_names_the_failure()
    {
        var result = await RunAsync(Config("Host=127.0.0.1;Port=1;Database=app;Timeout=2;Command Timeout=2"));

        Assert.Equal(1, result.Code);
        Assert.Contains("migration failed", result.Err, StringComparison.Ordinal);
    }
}
