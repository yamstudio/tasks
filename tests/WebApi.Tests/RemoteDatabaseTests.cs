using Microsoft.Extensions.Configuration;

namespace YamStudio.Theseus.WebApi.Tests;

public sealed class RemoteDatabaseTests
{
    private static bool Allowed(params (string Key, string? Value)[] settings) =>
        RemoteDatabase.IsAllowed(new ConfigurationBuilder()
            .AddInMemoryCollection(settings.Select(s => new KeyValuePair<string, string?>(s.Key, s.Value)))
            .Build());

    [Fact]
    public void A_plain_run_never_allows_a_remote_database() => Assert.False(Allowed());

    [Fact]
    public void The_production_environment_name_alone_does_not_allow_it() =>
        Assert.False(Allowed(("ASPNETCORE_ENVIRONMENT", "Production")));

    [Fact]
    public void App_service_allows_it() => Assert.True(Allowed(("WEBSITE_SITE_NAME", "site")));

    [Fact]
    public void The_explicit_opt_in_allows_it_only_when_it_is_exactly_one()
    {
        Assert.True(Allowed(("TASKS_ALLOW_REMOTE_DB", "1")));
        Assert.False(Allowed(("TASKS_ALLOW_REMOTE_DB", "true")));
    }
}

public sealed class PasswordlessConnectionTests
{
    /// <summary>
    /// The deployed app signs in to Azure SQL with its managed identity ("Active Directory Default"). The driver only
    /// has that sign-in method when its Azure extension package is installed; nothing is contacted here.
    /// </summary>
    [Fact]
    public void The_driver_has_a_passwordless_sign_in_provider() =>
        Assert.NotNull(Microsoft.Data.SqlClient.SqlAuthenticationProvider.GetProvider(
            Microsoft.Data.SqlClient.SqlAuthenticationMethod.ActiveDirectoryDefault));
}
