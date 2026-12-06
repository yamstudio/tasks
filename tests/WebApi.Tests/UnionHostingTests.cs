using System.Net;

using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

using YamStudio.Theseus.WebApi.Tests.Data;

namespace YamStudio.Theseus.WebApi.Tests;

/// <summary>How the app behaves on union (docs/hosting.md): the platform's variables, the edge's headers, the health path.</summary>
public sealed class UnionHostingTests(TestDatabase database) : IClassFixture<TestDatabase>, IDisposable
{
    private readonly string scratch = Path.Combine(Path.GetTempPath(), "theseus-union-" + Guid.NewGuid().ToString("N")[..8]);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public void Dispose()
    {
        if (Directory.Exists(scratch))
        {
            Directory.Delete(scratch, recursive: true);
        }
    }

    private WebApplicationFactory<Program> Factory(params (string Key, string Value)[] settings) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString);
            // Behind the platform sign-in is real: the development switch is refused there (SignInTests covers it).
            b.UseSetting(SignIn.DevFlagKey, "0");
            b.UseSetting(SignIn.TenantKey, StubIdentityProvider.TenantId);
            b.UseSetting(SignIn.ClientKey, StubIdentityProvider.ClientId);
            b.UseSetting(SignIn.OwnerKey, StubIdentityProvider.OwnerObjectId);
            b.UseSetting("APP_PUBLIC_URL", StubIdentityProvider.PublicUrl);
            foreach (var (key, value) in settings)
            {
                b.UseSetting(key, value);
            }
        });

    private static HttpRequestMessage Get(string path, string host, string? proto = null)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Host = host;
        if (proto is not null)
        {
            request.Headers.Add("X-Forwarded-Proto", proto);
        }

        return request;
    }

    [Fact]
    public async Task Health_is_200_when_the_database_answers()
    {
        await using var factory = Factory();
        using var client = factory.CreateClient();

        var response = await client.SendAsync(Get("/health", "app-a.example.com"), Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task Health_is_503_without_connection_detail_when_the_database_cannot_be_reached()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
            b.UseSetting("TASKS_DB_CONNECTION", "Host=127.0.0.1;Port=1;Database=app;Timeout=1"));
        using var client = factory.CreateClient();

        var response = await client.GetAsync("/health", Ct);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync(Ct);
        Assert.DoesNotContain("127.0.0.1", body, StringComparison.Ordinal);
        Assert.DoesNotContain("Npgsql", body, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_app_answers_only_to_the_host_in_its_public_url()
    {
        await using var factory = Factory(("APP_PUBLIC_URL", StubIdentityProvider.PublicUrl));
        using var client = factory.CreateClient();

        var own = await client.SendAsync(Get("/health", "app-a.example.com"), Ct);
        var other = await client.SendAsync(Get("/health", "other.example.org"), Ct);

        Assert.Equal(HttpStatusCode.OK, own.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, other.StatusCode);
    }

    [Fact]
    public async Task Behind_union_the_edges_forwarded_proto_is_believed_and_nothing_else_is()
    {
        await using var factory = Factory(("APP_SOCKET", Path.Combine(scratch, "app.sock")), ("APP_PUBLIC_URL", StubIdentityProvider.PublicUrl));
        using var client = factory.CreateClient();

        var secure = await client.SendAsync(Get("/health", "app-a.example.com", "https"), Ct);
        var plain = await client.SendAsync(Get("/health", "app-a.example.com"), Ct);

        // HSTS is only sent on a request the app believes was HTTPS.
        Assert.True(secure.Headers.Contains("Strict-Transport-Security"));
        Assert.False(plain.Headers.Contains("Strict-Transport-Security"));
    }

    [Fact]
    public async Task Without_the_platform_socket_a_client_cannot_make_the_app_believe_it_was_https()
    {
        await using var factory = Factory(("APP_PUBLIC_URL", StubIdentityProvider.PublicUrl));
        using var client = factory.CreateClient();

        var response = await client.SendAsync(Get("/health", "app-a.example.com", "https"), Ct);

        Assert.False(response.Headers.Contains("Strict-Transport-Security"));
    }

    [Fact]
    public async Task Data_protection_keys_are_kept_in_the_data_directory()
    {
        await using var factory = Factory(("APP_DATA", scratch));
        using var client = factory.CreateClient();
        _ = factory.Services.GetRequiredService<IDataProtectionProvider>().CreateProtector("test").Protect("x");

        Assert.NotEmpty(Directory.GetFiles(Path.Combine(scratch, "keys"), "*.xml"));
        await Task.CompletedTask;
    }
}
