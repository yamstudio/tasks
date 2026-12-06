using YamStudio.Theseus.Core.Safety;

namespace YamStudio.Theseus.Core.Tests.Safety;

public sealed class DatabaseGuardTests
{
    [Theory]
    [InlineData("Host=127.0.0.1;Port=54329;Database=tasks")]
    [InlineData("Host=localhost;Database=tasks")]
    [InlineData("Server=LOCALHOST;Database=tasks")]
    [InlineData("Host=[::1];Database=tasks")]
    [InlineData("Host=::1;Database=tasks")]
    [InlineData("Host=/var/run/postgresql;Username=tasks;Database=tasks")]
    [InlineData("Host=/run/user/1000/pg;Database=tasks")]
    [InlineData("Host=localhost,127.0.0.1;Database=tasks")]
    public void Local_hosts_and_unix_sockets_are_allowed(string connectionString)
    {
        Assert.True(DatabaseGuard.IsLocal(connectionString));
    }

    [Theory]
    [InlineData("Host=db.example.test;Database=tasks")]
    [InlineData("Host=localhost.example.com;Database=tasks")]
    [InlineData("Host=127.0.0.1.example.com;Database=tasks")]
    [InlineData("Host=10.0.0.5;Database=tasks")]
    [InlineData("Host=localhost,example.com;Database=tasks")]
    [InlineData("Host=localhost;Host=example.com;Database=tasks")]
    [InlineData("Host=var/run/postgresql;Database=tasks")]
    [InlineData("Host=;Database=tasks")]
    [InlineData("Database=tasks")]
    [InlineData("")]
    [InlineData("not a connection string")]
    public void Everything_else_is_refused(string connectionString)
    {
        Assert.False(DatabaseGuard.IsLocal(connectionString));
    }

    [Fact]
    public void EnsureLocal_throws_for_a_remote_database()
    {
        Assert.Throws<InvalidOperationException>(() => DatabaseGuard.EnsureLocal("Host=db.example.test;Database=tasks"));
        DatabaseGuard.EnsureLocal("Host=localhost;Database=tasks");
    }
}
