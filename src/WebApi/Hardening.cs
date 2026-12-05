using Microsoft.AspNetCore.Http.Features;

namespace YamStudio.Theseus.WebApi;

/// <summary>Response headers and request limits that keep a mistake or a misconfigured host from doing harm.</summary>
public static class Hardening
{
    /// <summary>A sync request carries at most 500 operations (<c>SyncEndpoint.MaxOps</c>); 8 MiB is far more than that needs.</summary>
    public const long SyncBodyLimit = 8 * 1024 * 1024;

    /// <summary>Every other API request is one small edit.</summary>
    public const long ApiBodyLimit = 1024 * 1024;

    // The app is one origin: its own scripts, styles, API and service worker, nothing from elsewhere. WebAssembly needs
    // 'wasm-unsafe-eval' (not 'unsafe-eval': no JavaScript eval), and the WebAssembly loader checks its files and then
    // imports its module from a blob: URL, so scripts may come from blob: too (found by loading the built app: without
    // it the offline layer silently turned off). Styles may be inline because the loading placeholder and the components
    // use style attributes. The sign-in redirect is a navigation, which these directives do not restrict.
    public const string ContentSecurityPolicy =
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        "connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; " +
        "frame-ancestors 'none'";

    public static void UseHardening(this WebApplication app)
    {
        app.Use(async (context, next) =>
        {
            var headers = context.Response.Headers;
            headers["Content-Security-Policy"] = ContentSecurityPolicy;
            headers["X-Content-Type-Options"] = "nosniff";
            // Not "no-referrer": the host's sign-in layer (App Service authentication) refuses a POST that carries no
            // Referer, with an empty 403 that never reaches the app (found in production after v0.5.0: every sync
            // failed). "same-origin" still sends nothing to other sites, and sends the Referer on this site's own requests.
            headers["Referrer-Policy"] = "same-origin";

            if (context.Request.Path.StartsWithSegments("/api") && (HttpMethods.IsPost(context.Request.Method) || HttpMethods.IsPatch(context.Request.Method)))
            {
                var limit = context.Request.Path.StartsWithSegments("/api/sync") ? SyncBodyLimit : ApiBodyLimit;
                if (context.Request.ContentLength > limit)
                {
                    context.Response.StatusCode = StatusCodes.Status413PayloadTooLarge;
                    return;
                }

                // A chunked body has no length up front; the server stops reading at the limit instead.
                var feature = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
                if (feature is { IsReadOnly: false })
                {
                    feature.MaxRequestBodySize = limit;
                }
            }

            await next(context);
        });
    }
}
