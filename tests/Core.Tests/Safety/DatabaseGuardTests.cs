using YamStudio.Theseus.Core.Safety;

namespace YamStudio.Theseus.Core.Tests.Safety;

public sealed class DatabaseGuardTests
{
    [Theory]
    [InlineData("Server=127.0.0.1,14335;Database=tasks")]
    [InlineData("Server=localhost;Database=tasks")]
    [InlineData("Data Source=LOCALHOST\\SQLEXPRESS;Database=tasks")]
    [InlineData("Server=tcp:localhost,1433;Database=tasks")]
    [InlineData("Server=[::1],1433;Database=tasks")]
    [InlineData("Server=(localdb)\\MSSQLLocalDB;Database=tasks")]
    [InlineData("Server=.;Database=tasks")]
    public void Local_servers_are_allowed(string connectionString)
    {
        Assert.True(DatabaseGuard.IsLocal(connectionString));
    }

    [Theory]
    [InlineData("Server=tcp:db.example.test,1433;Database=tasks")]
    [InlineData("Server=localhost.example.com;Database=tasks")]
    [InlineData("Server=127.0.0.1.example.com;Database=tasks")]
    [InlineData("Server=10.0.0.5;Database=tasks")]
    [InlineData("Server=localhost;Server=example.com;Database=tasks")]
    [InlineData("Database=tasks")]
    [InlineData("")]
    [InlineData("not a connection string")]
    public void Everything_else_is_refused(string connectionString)
    {
        Assert.False(DatabaseGuard.IsLocal(connectionString));
    }

    [Fact]
    public void EnsureAllowed_throws_for_remote_unless_allowed()
    {
        const string Remote = "Server=tcp:db.example.test;Database=tasks";

        Assert.Throws<InvalidOperationException>(() => DatabaseGuard.EnsureAllowed(Remote, allowRemote: false));
        DatabaseGuard.EnsureAllowed(Remote, allowRemote: true);
    }
}
