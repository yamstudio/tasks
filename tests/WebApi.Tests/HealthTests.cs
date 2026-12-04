using Microsoft.AspNetCore.Mvc.Testing;

namespace YamStudio.Theseus.WebApi.Tests;

public sealed class HealthTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    [Fact]
    public async Task Health_returns_ok()
    {
        using var client = factory.WithWebHostBuilder(b => b.UseSetting("TASKS_DB_CONNECTION", "Server=127.0.0.1,14335;Database=unused")).CreateClient();

        var response = await client.GetAsync("/health", TestContext.Current.CancellationToken);

        Assert.True(response.IsSuccessStatusCode);
    }
}
