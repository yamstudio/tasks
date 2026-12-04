using System.Text.Json;
using System.Text.Json.Nodes;

using Microsoft.AspNetCore.Mvc.Testing;

namespace YamStudio.Theseus.WebApi.Tests.Api;

/// <summary>
/// The API's OpenAPI document is committed as <c>src/WebApi/openapi.json</c>; the TypeScript client is generated from
/// it. This test fails when the API no longer matches the file, so the client cannot silently drift.
/// After an intended API change, run once with <c>UPDATE_OPENAPI=1</c> and commit the new file.
/// </summary>
public sealed class OpenApiSpecTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    private static string SpecPath()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Theseus.slnx")))
            {
                return Path.Combine(dir.FullName, "src", "WebApi", "openapi.json");
            }
        }

        throw new FileNotFoundException("Theseus.slnx not found above the test binaries.");
    }

    [Fact]
    public async Task The_committed_spec_matches_the_api()
    {
        using var client = factory.WithWebHostBuilder(b => b.UseSetting("TASKS_DB_CONNECTION", "Server=127.0.0.1,14335;Database=unused")).CreateClient();
        var live = JsonNode.Parse(await client.GetStringAsync("/openapi/v1.json", TestContext.Current.CancellationToken))!;
        var path = SpecPath();

        if (Environment.GetEnvironmentVariable("UPDATE_OPENAPI") == "1")
        {
            await File.WriteAllTextAsync(path, live.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n", TestContext.Current.CancellationToken);
            return;
        }

        var committed = JsonNode.Parse(await File.ReadAllTextAsync(path, TestContext.Current.CancellationToken))!;
        Assert.True(JsonNode.DeepEquals(committed, live), "src/WebApi/openapi.json is out of date; run the tests with UPDATE_OPENAPI=1 and commit it.");
    }
}
