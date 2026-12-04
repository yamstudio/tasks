using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;
using Microsoft.Net.Http.Headers;

namespace YamStudio.Theseus.WebApi;

/// <summary>Serves the built PWA from the API (one App Service for both).</summary>
public static class StaticUi
{
    public static void UseStaticUi(this WebApplication app, string root)
    {
        var types = new FileExtensionContentTypeProvider();
        types.Mappings[".webmanifest"] = "application/manifest+json";
        types.Mappings[".mjs"] = "text/javascript";
        types.Mappings[".wasm"] = "application/wasm";

        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = new PhysicalFileProvider(root),
            ContentTypeProvider = types,
            OnPrepareResponse = context => SetCacheHeaders(context.Context.Request.Path, context.Context.Response),
        });
    }

    /// <summary>Any other path that is not the API opens the app (the router is client-side).</summary>
    public static void MapStaticUiFallback(this WebApplication app, string root)
    {
        var provider = new PhysicalFileProvider(root);
        app.MapFallback(context =>
        {
            if (context.Request.Path.StartsWithSegments("/api") || context.Request.Path.StartsWithSegments("/.auth"))
            {
                context.Response.StatusCode = StatusCodes.Status404NotFound;
                return Task.CompletedTask;
            }

            SetCacheHeaders("/index.html", context.Response);
            context.Response.ContentType = "text/html; charset=utf-8";
            return context.Response.SendFileAsync(provider.GetFileInfo("index.html"));
        });
    }

    // Only the bundler's output under /assets has a content hash in its name and may be cached for good. Everything else
    // (the shell, the service worker, the manifest, the WebAssembly core) keeps its name between releases, so it is
    // revalidated each time; otherwise a new release would not reach the phone.
    private static void SetCacheHeaders(PathString path, HttpResponse response)
    {
        response.Headers[HeaderNames.CacheControl] = path.StartsWithSegments("/assets")
            ? "public, max-age=31536000, immutable"
            : "no-cache";
    }
}
