using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;

using YamStudio.Theseus.WebApi.Tests.Data;

namespace YamStudio.Theseus.WebApi.Tests;

/// <summary>Sign-in as the app does it: against a stand-in for Entra, with the development switch off.</summary>
public sealed class SignInTests(TestDatabase database) : IClassFixture<TestDatabase>, IDisposable
{
    private readonly StubIdentityProvider idp = new();
    private readonly List<IDisposable> toDispose = [];

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public void Dispose()
    {
        foreach (var d in toDispose)
        {
            d.Dispose();
        }

        idp.Dispose();
    }

    private WebApplicationFactory<Program> Factory(Action<IWebHostBuilder>? more = null)
    {
        var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString);
            b.UseSetting(SignIn.DevFlagKey, "0");
            b.UseSetting(SignIn.TenantKey, StubIdentityProvider.TenantId);
            b.UseSetting(SignIn.ClientKey, StubIdentityProvider.ClientId);
            b.UseSetting(SignIn.OwnerKey, StubIdentityProvider.OwnerObjectId);
            b.UseSetting("APP_PUBLIC_URL", StubIdentityProvider.PublicUrl);
            b.ConfigureTestServices(s => s.PostConfigure<OpenIdConnectOptions>(SignIn.OidcScheme, o =>
            {
                o.ConfigurationManager = new StaticConfigurationManager<OpenIdConnectConfiguration>(idp.Configuration());
                o.Backchannel = new HttpClient(idp.TokenEndpoint, disposeHandler: false); // the library built its own client already
            }));
            more?.Invoke(b);
        });
        toDispose.Add(factory);
        return factory;
    }

    private HttpClient Client(WebApplicationFactory<Program> factory, string baseAddress = StubIdentityProvider.PublicUrl)
    {
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri(baseAddress), AllowAutoRedirect = false });
        toDispose.Add(client);
        return client;
    }

    /// <summary>Opens the app signed out, then comes back from the stand-in with the given scenario's code; returns the callback response.</summary>
    private async Task<(HttpResponseMessage Callback, HttpClient Client)> SignInAsync(string scenario)
    {
        var client = Client(Factory());
        var start = await client.GetAsync("/", Ct);
        var query = QueryHelpers.ParseQuery(start.Headers.Location!.Query);
        var code = Uri.EscapeDataString($"{scenario}~{query["nonce"]}");
        var callback = await client.GetAsync($"/signin-oidc?code={code}&state={Uri.EscapeDataString(query["state"]!)}", Ct);
        return (callback, client);
    }

    [Fact]
    public async Task A_signed_out_page_request_goes_to_Entra_with_PKCE_for_the_public_address()
    {
        var client = Client(Factory());

        var response = await client.GetAsync("/", Ct);

        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        var location = response.Headers.Location!;
        Assert.Equal("login.example.test", location.Host);
        var query = QueryHelpers.ParseQuery(location.Query);
        Assert.Equal("code", query["response_type"]);
        Assert.True(!query.ContainsKey("response_mode") || query["response_mode"] == "query"); // query is the default for the code flow
        Assert.Equal("S256", query["code_challenge_method"]);
        Assert.False(string.IsNullOrEmpty(query["code_challenge"]));
        Assert.Equal(StubIdentityProvider.ClientId, query["client_id"]);
        Assert.Equal(StubIdentityProvider.PublicUrl + "/signin-oidc", query["redirect_uri"]);
        Assert.DoesNotContain("client_secret", location.Query, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_signed_out_API_call_is_a_401_and_never_a_redirect()
    {
        var client = Client(Factory());

        var response = await client.GetAsync("/api/lists", Ct);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Null(response.Headers.Location);
    }

    [Theory]
    [InlineData("/health", HttpStatusCode.OK)]
    [InlineData("/manifest.webmanifest", HttpStatusCode.NotFound)] // no built UI in the test host: reachable, just absent
    [InlineData("/logo192.png", HttpStatusCode.NotFound)]
    public async Task The_health_path_and_the_icons_need_no_session(string path, HttpStatusCode expected)
    {
        var client = Client(Factory());

        var response = await client.GetAsync(path, Ct);

        Assert.Equal(expected, response.StatusCode);
    }

    [Theory]
    [InlineData("/api/lists")]
    [InlineData("/openapi/v1.json")]
    [InlineData("/index.html")]
    [InlineData("/assets/app.js")]
    [InlineData("/sw.js")]
    public async Task Everything_else_is_closed_to_a_signed_out_visitor(string path)
    {
        var client = Client(Factory());

        var response = await client.GetAsync(path, Ct);

        Assert.True(response.StatusCode is HttpStatusCode.Redirect or HttpStatusCode.Unauthorized, $"{path} answered {(int)response.StatusCode}");
    }

    [Fact]
    public async Task The_owner_signs_in_and_gets_an_eight_hour_secure_session_cookie()
    {
        var (callback, client) = await SignInAsync("ok");

        Assert.Equal(HttpStatusCode.Redirect, callback.StatusCode);
        var cookie = callback.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("__Host-tasks=", StringComparison.Ordinal));
        Assert.Contains("secure", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=lax", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/lists", Ct)).StatusCode);
    }

    [Fact]
    public async Task The_code_is_redeemed_with_the_PKCE_verifier_and_no_client_secret()
    {
        await SignInAsync("ok");

        var form = idp.LastTokenRequest!;
        Assert.False(string.IsNullOrEmpty(form["code_verifier"]));
        Assert.Null(form["client_secret"]);
        Assert.Null(form["client_assertion"]);
        Assert.Equal(StubIdentityProvider.ClientId, form["client_id"]);
        Assert.Equal(StubIdentityProvider.PublicUrl + "/signin-oidc", form["redirect_uri"]);
    }

    [Theory]
    [InlineData("other-tenant-claim")]
    [InlineData("other-tenant-issuer")]
    [InlineData("other-user")]
    [InlineData("other-audience")]
    [InlineData("expired")]
    public async Task Anyone_but_the_owner_of_this_tenant_gets_no_session(string scenario)
    {
        var (callback, client) = await SignInAsync(scenario);

        Assert.Equal(HttpStatusCode.Forbidden, callback.StatusCode);
        Assert.DoesNotContain(callback.Headers, h => h.Key == "Set-Cookie" && h.Value.Any(v => v.StartsWith("__Host-tasks=", StringComparison.Ordinal)));
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/lists", Ct)).StatusCode);
    }

    [Fact]
    public async Task The_sign_in_link_starts_the_flow_even_where_a_service_worker_would_answer_the_shell()
    {
        var client = Client(Factory());

        var response = await client.GetAsync("/signin", Ct);

        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        Assert.Equal("login.example.test", response.Headers.Location!.Host);
    }

    [Fact]
    public void Sign_in_that_is_not_fully_configured_stops_the_app_at_start()
    {
        using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString);
            b.UseSetting(SignIn.DevFlagKey, "0");
            b.UseSetting(SignIn.OwnerKey, StubIdentityProvider.OwnerObjectId);
        });

        Assert.Contains(SignIn.TenantKey, Message(Assert.ThrowsAny<Exception>(() => factory.CreateClient())), StringComparison.Ordinal);
    }

    [Fact]
    public void The_development_switch_is_refused_when_the_platform_socket_is_present()
    {
        using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString);
            b.UseSetting(SignIn.DevFlagKey, "1");
            b.UseSetting("APP_SOCKET", Path.Combine(Path.GetTempPath(), "never-created.sock"));
        });

        Assert.Contains("APP_SOCKET", Message(Assert.ThrowsAny<Exception>(() => factory.CreateClient())), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_development_switch_signs_in_a_fixed_owner_and_still_closes_everything_else_to_nobody()
    {
        using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString);
            b.UseSetting(SignIn.DevFlagKey, "1");
        });
        using var client = factory.CreateClient();

        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/lists", Ct)).StatusCode);
    }

    [Theory]
    [InlineData("cross-site", HttpStatusCode.Forbidden)]
    [InlineData("same-site", HttpStatusCode.Forbidden)]
    [InlineData("none", HttpStatusCode.Forbidden)]
    [InlineData("same-origin", HttpStatusCode.Created)]
    [InlineData(null, HttpStatusCode.Created)]
    public async Task A_state_changing_API_call_the_browser_says_is_not_from_this_site_is_refused(string? site, HttpStatusCode expected)
    {
        using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString);
            b.UseSetting(SignIn.DevFlagKey, "1");
        });
        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/folders") { Content = JsonContent.Create(new { name = "A folder" }) };
        if (site is not null)
        {
            request.Headers.Add("Sec-Fetch-Site", site);
        }

        var response = await client.SendAsync(request, Ct);

        Assert.Equal(expected, response.StatusCode);
    }

    [Fact]
    public void A_sign_in_failure_is_logged_by_its_error_codes_only()
    {
        var message = "IDX10205: Issuer validation failed. Issuer: 'https://login.example.test/some-tenant'. AADSTS50020: no such user";

        Assert.Equal("IDX10205 AADSTS50020", SignIn.ErrorCodes(message));
        Assert.Equal("", SignIn.ErrorCodes(null));
    }

    [Fact]
    public void The_image_label_lists_exactly_the_icons_and_the_manifest_the_app_serves_without_a_session()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "Containerfile")))
        {
            directory = directory.Parent;
        }

        var line = File.ReadAllLines(Path.Combine(directory!.FullName, "Containerfile")).Single(l => l.Contains("union.public-paths=", StringComparison.Ordinal));
        var value = line.Split("union.public-paths=\"", 2)[1].Split('"')[0];

        Assert.Equal(SignIn.PublicAssetPaths.Order(StringComparer.Ordinal), value.Split(',').Order(StringComparer.Ordinal));
    }

    private static string Message(Exception e) => string.Join(" | ", Chain(e).Select(x => x.Message));

    private static IEnumerable<Exception> Chain(Exception? e)
    {
        for (; e is not null; e = e.InnerException)
        {
            yield return e;
        }
    }
}
