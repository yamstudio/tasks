using Microsoft.Extensions.Configuration;

using YamStudio.Theseus.Core.Safety;

namespace YamStudio.Theseus.WebApi.Tests;

public sealed class DatabaseConnectionTests
{
    private static IConfiguration Config(params (string Key, string? Value)[] settings) =>
        new ConfigurationBuilder().AddInMemoryCollection(settings.Select(s => new KeyValuePair<string, string?>(s.Key, s.Value))).Build();

    [Fact]
    public void An_explicit_connection_string_wins_over_the_pg_variables()
    {
        var connection = DatabaseConnection.Resolve(Config(
            ("TASKS_DB_CONNECTION", "Host=127.0.0.1;Database=explicit"), ("PGHOST", "/run/pg"), ("PGUSER", "app"), ("PGDATABASE", "app")));

        Assert.Equal("Host=127.0.0.1;Database=explicit", connection);
    }

    [Fact]
    public void The_pg_variables_become_a_socket_connection_the_guard_accepts_and_it_has_no_password()
    {
        var connection = DatabaseConnection.Resolve(Config(("PGHOST", "/run/postgresql"), ("PGUSER", "app-a"), ("PGDATABASE", "app-a")));

        Assert.True(DatabaseGuard.IsLocal(connection));
        Assert.Contains("Host=/run/postgresql", connection, StringComparison.Ordinal);
        Assert.Contains("Username=app-a", connection, StringComparison.Ordinal);
        Assert.Contains("Database=app-a", connection, StringComparison.Ordinal);
        Assert.DoesNotContain("Password", connection, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void A_tcp_host_in_pghost_is_still_refused_by_the_guard()
    {
        var connection = DatabaseConnection.Resolve(Config(("PGHOST", "db.example.test"), ("PGUSER", "app"), ("PGDATABASE", "app")));

        Assert.False(DatabaseGuard.IsLocal(connection));
    }

    [Theory]
    [InlineData(null, "app")]
    [InlineData("app", null)]
    [InlineData("", "app")]
    public void Pghost_needs_a_user_and_a_database(string? user, string? database)
    {
        var configuration = Config(("PGHOST", "/run/postgresql"), ("PGUSER", user), ("PGDATABASE", database));

        Assert.Throws<InvalidOperationException>(() => DatabaseConnection.Resolve(configuration));
    }

    [Fact]
    public void Nothing_set_is_an_error_that_says_what_to_set() =>
        Assert.Contains("TASKS_DB_CONNECTION", Assert.Throws<InvalidOperationException>(() => DatabaseConnection.Resolve(Config())).Message, StringComparison.Ordinal);
}
