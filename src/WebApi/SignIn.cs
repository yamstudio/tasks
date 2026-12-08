using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.RegularExpressions;

using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace YamStudio.Theseus.WebApi;

/// <summary>
/// Who may use the app (docs/hosting.md). Union does not sign anyone in, so the app does: OpenID Connect, authorization code with PKCE,
/// as a public client (no secret exists), for one tenant and one owner. Everything except <see cref="AnonymousPaths"/> needs a session
/// whose tenant and object id are the configured ones; an API call without one is a 401, never a redirect.
/// </summary>
public static partial class SignIn
{
    /// <summary>Set to <c>1</c> to skip Entra for local development and tests. Refused when the platform's socket is present.</summary>
    public const string DevFlagKey = "TASKS_DEV_NO_AUTH";

    public const string TenantKey = "APP_ENTRA_TENANT_ID";
    public const string ClientKey = "APP_ENTRA_CLIENT_ID";
    public const string OwnerKey = "APP_ENTRA_OWNER_OBJECT_ID";

    /// <summary>The signed-in principal of a development run. Not real ids.</summary>
    public static readonly string DevTenantId = Guid.Empty.ToString();
    public static readonly string DevOwnerObjectId = new Guid(1, 0, 0, new byte[8]).ToString();

    public const string CookieScheme = "Cookies";
    public const string OidcScheme = "oidc";
    public const string DevScheme = "Dev";
    public const string CallbackPath = "/signin-oidc";
    public const string SigninPath = "/signin";

    /// <summary>
    /// Served without a session: the health path (union probes it), the sign-in start, and the icons and the manifest (the phone fetches
    /// them before anyone signs in). The image's <c>union.public-paths</c> label lists the same files; a test keeps the two equal.
    /// </summary>
    public static readonly string[] AnonymousPaths =
    [
        "/health",
        SigninPath,
        "/manifest.webmanifest",
        "/favicon.svg",
        "/favicon.ico",
        "/apple-touch-icon.png",
        "/logo192.png",
        "/logo512.png",
        "/logo-maskable512.png",
    ];

    /// <summary>The files a <c>union.public-paths</c> label may list (everything anonymous that is a static icon or the manifest).</summary>
    public static IEnumerable<string> PublicAssetPaths => AnonymousPaths.Where(p => p is not "/health" and not SigninPath);

    public static bool IsAnonymous(PathString path) =>
        AnonymousPaths.Any(p => path.Equals(p, StringComparison.OrdinalIgnoreCase));

    private static bool IsApi(PathString path) => path.StartsWithSegments("/api");

    /// <summary>The identity every request must carry: tenant and owner object id.</summary>
    private sealed record Expected(string TenantId, string OwnerObjectId);

    /// <summary>A configuration mistake found while registering; <see cref="UseSignIn"/> throws it once the host is built.</summary>
    private sealed record StartupError(string Message);

    /// <summary>
    /// Registers authentication. When sign-in is not fully configured, or the development switch is on while the platform's socket is
    /// present, the app refuses to start (fails closed). The refusal comes from <see cref="UseSignIn"/>, after the host is built, so the
    /// EF tools (which build the host to find the DbContext, with no sign-in settings) still work.
    /// </summary>
    public static void AddSignIn(this WebApplicationBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        try
        {
            Register(builder);
        }
        catch (InvalidOperationException e)
        {
            builder.Services.AddSingleton(new StartupError(e.Message));
        }
    }

    private static void Register(WebApplicationBuilder builder)
    {
        var config = builder.Configuration;

        if (config[DevFlagKey] == "1")
        {
            if (!string.IsNullOrEmpty(config["APP_SOCKET"]))
            {
                throw new InvalidOperationException($"{DevFlagKey}=1 skips sign-in and is never allowed on the platform (APP_SOCKET is set).");
            }

            builder.Services.AddSingleton(new Expected(DevTenantId, DevOwnerObjectId));
            builder.Services.AddAuthentication(DevScheme).AddScheme<AuthenticationSchemeOptions, DevAuthenticationHandler>(DevScheme, null);
            return;
        }

        var tenant = RequireGuid(config, TenantKey);
        var client = RequireGuid(config, ClientKey);
        var owner = RequireGuid(config, OwnerKey);
        if (!Uri.TryCreate(config["APP_PUBLIC_URL"], UriKind.Absolute, out var publicUrl) || publicUrl.Scheme != Uri.UriSchemeHttps)
        {
            throw new InvalidOperationException("APP_PUBLIC_URL (https) is required for sign-in.");
        }

        builder.Services.AddSingleton(new Expected(tenant, owner));
        builder.Services.AddAuthentication(o =>
        {
            o.DefaultScheme = CookieScheme;
            o.DefaultChallengeScheme = OidcScheme;
        })
        .AddCookie(CookieScheme, o =>
        {
            o.Cookie.Name = "__Host-tasks";
            o.Cookie.HttpOnly = true;
            o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
            o.Cookie.SameSite = SameSiteMode.Lax;
            o.ExpireTimeSpan = TimeSpan.FromHours(8);
            o.SlidingExpiration = false; // the same eight hours as the old host's session: then sign in again
            o.Events.OnRedirectToLogin = c => Refuse(c.Response, StatusCodes.Status401Unauthorized);
            o.Events.OnRedirectToAccessDenied = c => Refuse(c.Response, StatusCodes.Status403Forbidden);
        })
        .AddOpenIdConnect(OidcScheme, o =>
        {
            o.SignInScheme = CookieScheme;
            o.Authority = $"https://login.microsoftonline.com/{tenant}/v2.0";
            o.ClientId = client; // no ClientSecret: a public client redeems the code with the PKCE verifier alone
            o.ResponseType = OpenIdConnectResponseType.Code;
            o.ResponseMode = OpenIdConnectResponseMode.Query;
            o.UsePkce = true;
            o.CallbackPath = CallbackPath;
            o.SaveTokens = false;
            o.GetClaimsFromUserInfoEndpoint = false;
            o.MapInboundClaims = false; // keep the claims' own names: "oid", "tid"
            o.Scope.Clear();
            o.Scope.Add("openid");
            o.Scope.Add("profile");
            o.TokenValidationParameters = new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidIssuer = $"https://login.microsoftonline.com/{tenant}/v2.0",
                ValidateAudience = true,
                ValidAudience = client,
                ValidateLifetime = true,
                NameClaimType = "name",
            };
            o.Events.OnRedirectToIdentityProvider = c =>
            {
                if (IsApi(c.Request.Path))
                {
                    c.HandleResponse();
                    return Refuse(c.Response, StatusCodes.Status401Unauthorized);
                }

                // The address the browser and Entra know, not whatever host the proxy forwarded.
                c.ProtocolMessage.RedirectUri = new Uri(publicUrl, CallbackPath).AbsoluteUri;
                return Task.CompletedTask;
            };
            o.Events.OnTokenValidated = c =>
            {
                if (c.Principal is null || !IsOwner(c.Principal, new Expected(tenant, owner)))
                {
                    c.Fail("not the owner");
                }

                return Task.CompletedTask;
            };
            o.Events.OnRemoteFailure = c =>
            {
                // Only the type and the error codes go to the log; the browser gets a bare 403.
                SignInLog.Refused(c.HttpContext.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("SignIn"), c.Failure?.GetType().Name ?? "none", ErrorCodes(c.Failure?.Message));
                c.HandleResponse();
                return Refuse(c.Response, StatusCodes.Status403Forbidden);
            };
        });
    }

    /// <summary>Authentication, the sign-in gate for everything but <see cref="AnonymousPaths"/>, the owner check and the CSRF check.</summary>
    public static void UseSignIn(this WebApplication app)
    {
        ArgumentNullException.ThrowIfNull(app);
        if (app.Services.GetService<StartupError>() is { } error)
        {
            throw new InvalidOperationException(error.Message);
        }

        var expected = app.Services.GetRequiredService<Expected>();

        app.UseAuthentication();
        app.Use(async (context, next) =>
        {
            if (IsAnonymous(context.Request.Path))
            {
                await next(context);
                return;
            }

            if (context.User.Identity?.IsAuthenticated != true)
            {
                if (IsApi(context.Request.Path))
                {
                    context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                }
                else
                {
                    await context.ChallengeAsync();
                }

                return;
            }

            if (!IsOwner(context.User, expected))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }

            // The cookie is Lax, which already keeps it off a cross-site POST. A browser that says the request is not from this site
            // is refused as well (an old client that sends no such header is covered by the cookie alone).
            if (IsApi(context.Request.Path) && !HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method)
                && context.Request.Headers.TryGetValue("Sec-Fetch-Site", out var site) && site != "same-origin")
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }

            await next(context);
        });

        // The shell cannot be the answer to this URL (the service worker leaves it to the network), so a signed-out page has a real link.
        app.MapGet(SigninPath, () => Results.Challenge(new AuthenticationProperties { RedirectUri = "/" })).ExcludeFromDescription();
    }

    /// <summary>
    /// The error codes in a sign-in failure. The full message can name the tenant or a claim value, or repeat text from the
    /// request, so none of it is logged.
    /// </summary>
    public static string ErrorCodes(string? message) =>
        string.Join(' ', ErrorCode().Matches(message ?? "").Select(m => m.Value).Distinct());

    [GeneratedRegex(@"\b(AADSTS|IDX)\d+")]
    private static partial Regex ErrorCode();

    private static bool IsOwner(ClaimsPrincipal principal, Expected expected) =>
        string.Equals(principal.FindFirstValue("tid"), expected.TenantId, StringComparison.OrdinalIgnoreCase)
        && string.Equals(principal.FindFirstValue("oid"), expected.OwnerObjectId, StringComparison.OrdinalIgnoreCase);

    private static string RequireGuid(ConfigurationManager config, string key) =>
        Guid.TryParse(config[key], out var value) && value != Guid.Empty
            ? value.ToString()
            : throw new InvalidOperationException($"{key} must be set to a GUID (or set {DevFlagKey}=1 for local development).");

    private static Task Refuse(HttpResponse response, int status)
    {
        response.StatusCode = status;
        return Task.CompletedTask;
    }

    /// <summary>Signs in the fixed development owner on every request.</summary>
    private sealed class DevAuthenticationHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = new ClaimsIdentity(
                [new Claim("tid", DevTenantId), new Claim("oid", DevOwnerObjectId), new Claim("name", "Development owner")],
                DevScheme,
                "name",
                roleType: null);
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), DevScheme)));
        }
    }
}

internal static partial class SignInLog
{
    [LoggerMessage(Level = LogLevel.Warning, Message = "Sign-in refused: {Type} {Codes}")]
    public static partial void Refused(ILogger logger, string type, string codes);
}
