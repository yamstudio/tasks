using Microsoft.AspNetCore.Mvc.Testing;

using YamStudio.Theseus.WebApi.Tests.Data;

namespace YamStudio.Theseus.WebApi.Tests;

public sealed class HealthTests(WebApplicationFactory<Program> factory, TestDatabase database)
    : IClassFixture<WebApplicationFactory<Program>>, IClassFixture<TestDatabase>
{
    [Fact]
    public async Task Health_returns_ok()
    {
        using var client = factory.WithWebHostBuilder(b => b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString)).CreateClient();

        var response = await client.GetAsync("/health", TestContext.Current.CancellationToken);

        Assert.True(response.IsSuccessStatusCode);
    }
}
