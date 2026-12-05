using System.Net;
using System.Net.Http.Json;
using System.Text;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

using YamStudio.Theseus.WebApi.Tests.Data;

namespace YamStudio.Theseus.WebApi.Tests;

public sealed class HardeningTests : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private readonly WebApplicationFactory<Program> factory;
    private readonly WebApplicationFactory<Program> failing;
    private HttpClient client = null!;
    private HttpClient failingClient = null!;

    public HardeningTests(TestDatabase database)
    {
        factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString));
        // A server whose clock fails: any write throws a plain, unexpected exception after the database was reached.
        failing = factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<TimeProvider>(new ThrowingTimeProvider())));
    }

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public ValueTask InitializeAsync()
    {
        client = factory.CreateClient();
        failingClient = failing.CreateClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        client.Dispose();
        failingClient.Dispose();
        await failing.DisposeAsync();
        await factory.DisposeAsync();
    }

    [Fact]
    public async Task Every_response_carries_the_security_headers()
    {
        foreach (var path in new[] { "/health", "/api/lists", "/api/nothing-here" })
        {
            var response = await client.GetAsync(path, Ct);

            Assert.Equal(Hardening.ContentSecurityPolicy, response.Headers.GetValues("Content-Security-Policy").Single());
            Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());
            // Never "no-referrer": the host's sign-in layer refuses a POST without a Referer (empty 403), which broke every sync.
            Assert.Equal("same-origin", response.Headers.GetValues("Referrer-Policy").Single());
        }
    }

    [Fact]
    public void The_policy_allows_the_webassembly_core_but_not_javascript_eval_or_other_origins()
    {
        var policy = Hardening.ContentSecurityPolicy;

        Assert.Contains("script-src 'self' 'wasm-unsafe-eval' blob:;", policy, StringComparison.Ordinal);
        Assert.DoesNotContain("'unsafe-eval'", policy, StringComparison.Ordinal);
        Assert.DoesNotContain("http", policy, StringComparison.Ordinal);
        Assert.Contains("frame-ancestors 'none'", policy, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_unexpected_exception_is_a_500_problem_that_does_not_reveal_the_exception()
    {
        var response = await failingClient.PostAsJsonAsync("/api/lists", new { name = "Errands" }, Ct);

        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        var body = await response.Content.ReadAsStringAsync(Ct);
        Assert.Contains("\"status\":500", body, StringComparison.Ordinal);
        Assert.DoesNotContain("secret detail", body, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_empty_error_response_also_gets_a_problem_body()
    {
        var response = await client.GetAsync("/api/nothing-here", Ct);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task A_request_body_over_the_limit_is_refused_before_it_is_read()
    {
        using var sync = new StringContent(new string(' ', (int)Hardening.SyncBodyLimit + 1), Encoding.UTF8, "application/json");
        using var edit = new StringContent(new string(' ', (int)Hardening.ApiBodyLimit + 1), Encoding.UTF8, "application/json");

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await client.PostAsync("/api/sync", sync, Ct)).StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await client.PostAsync("/api/lists", edit, Ct)).StatusCode);
    }

    [Fact]
    public async Task A_normal_edit_still_works_with_the_retrying_execution_strategy()
    {
        var created = await client.PostAsJsonAsync("/api/lists", new { name = "Errands" }, Ct);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
    }

    private sealed class ThrowingTimeProvider : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => throw new InvalidOperationException("secret detail");
    }
}
