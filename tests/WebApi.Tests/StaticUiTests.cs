using Microsoft.AspNetCore.Mvc.Testing;

using YamStudio.Theseus.WebApi.Tests.Data;

namespace YamStudio.Theseus.WebApi.Tests;

/// <summary>The API also serves the built PWA from a folder next to it (invented files here).</summary>
public sealed class StaticUiTests : IClassFixture<WebApplicationFactory<Program>>, IClassFixture<TestDatabase>, IDisposable
{
    private readonly string root = Path.Combine(Path.GetTempPath(), "theseus-ui-" + Guid.NewGuid().ToString("N")[..8]);
    private readonly HttpClient client;

    public StaticUiTests(WebApplicationFactory<Program> factory, TestDatabase database)
    {
        Directory.CreateDirectory(Path.Combine(root, "assets"));
        Directory.CreateDirectory(Path.Combine(root, "core"));
        File.WriteAllText(Path.Combine(root, "index.html"), "<!doctype html><title>shell</title>");
        File.WriteAllText(Path.Combine(root, "sw.js"), "// worker");
        File.WriteAllText(Path.Combine(root, "assets", "app-1a2b3c.js"), "// bundle");
        File.WriteAllBytes(Path.Combine(root, "core", "Core.wasm"), [0, 0x61, 0x73, 0x6d]);
        File.WriteAllText(Path.Combine(root, "manifest.webmanifest"), "{}");

        client = factory.WithWebHostBuilder(b =>
        {
            b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString);
            b.UseSetting("TASKS_UI_ROOT", root);
        }).CreateClient();
    }

    public void Dispose()
    {
        client.Dispose();
        Directory.Delete(root, recursive: true);
    }

    private Task<HttpResponseMessage> GetAsync(string path) => client.GetAsync(path, TestContext.Current.CancellationToken);

    [Fact]
    public async Task The_root_and_unknown_client_routes_open_the_app()
    {
        foreach (var path in new[] { "/", "/lists/abc" })
        {
            var response = await GetAsync(path);
            Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("shell", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
            Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
            Assert.Equal("no-cache", response.Headers.CacheControl?.ToString());
        }
    }

    [Fact]
    public async Task An_unknown_api_path_is_a_404_not_the_app()
    {
        var response = await GetAsync("/api/nothing-here");

        Assert.Equal(System.Net.HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task Hashed_assets_are_cached_for_good_and_fixed_names_are_always_revalidated()
    {
        var asset = await GetAsync("/assets/app-1a2b3c.js");
        Assert.Equal("public, max-age=31536000, immutable", asset.Headers.CacheControl?.ToString());

        foreach (var path in new[] { "/sw.js", "/core/Core.wasm", "/manifest.webmanifest" })
        {
            var response = await GetAsync(path);
            Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("no-cache", response.Headers.CacheControl?.ToString());
        }
    }

    [Fact]
    public async Task The_webassembly_core_and_the_manifest_have_the_right_content_types()
    {
        Assert.Equal("application/wasm", (await GetAsync("/core/Core.wasm")).Content.Headers.ContentType?.MediaType);
        Assert.Equal("application/manifest+json", (await GetAsync("/manifest.webmanifest")).Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public async Task The_health_check_still_answers()
    {
        var response = await GetAsync("/health");

        Assert.Contains("ok", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
    }
}
