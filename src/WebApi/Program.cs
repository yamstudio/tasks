using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.Core.Safety;
using YamStudio.Theseus.WebApi;
using YamStudio.Theseus.WebApi.Api;
using YamStudio.Theseus.WebApi.Data;

var builder = WebApplication.CreateBuilder(args);

// On union (docs/union.md) the platform sets APP_SOCKET, APP_DATA and APP_PUBLIC_URL for every app, and the edge is the only thing
// that can reach the socket.
var socketPath = builder.Configuration["APP_SOCKET"];
var behindUnion = !string.IsNullOrEmpty(socketPath);
if (behindUnion)
{
    // Kestrel does not clear a stale socket file left by a crashed container; a restart must not fail on it.
    if (File.Exists(socketPath))
    {
        File.Delete(socketPath);
    }
    builder.WebHost.ConfigureKestrel(o => o.ListenUnixSocket(socketPath!));
}

// The app answers only to its own public host name. The probe and the edge both send it as the Host header.
if (Uri.TryCreate(builder.Configuration["APP_PUBLIC_URL"], UriKind.Absolute, out var publicUrl) && publicUrl.Scheme == Uri.UriSchemeHttps)
{
    builder.Configuration["AllowedHosts"] = publicUrl.Host;
}

// The sign-in cookie's keys (PR 2) must survive a restart, and the root filesystem is read-only: they live in the data directory.
if (builder.Configuration["APP_DATA"] is { Length: > 0 } dataDirectory)
{
    builder.Services.AddDataProtection().SetApplicationName("tasks").PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(dataDirectory, "keys")));
}

// The edge sends X-Forwarded-Proto: https and sets X-Real-IP itself; X-Forwarded-For is never read. A unix socket has no remote
// address, so the default "known proxies" check would skip the header: it is cleared, which is safe only because nothing but the edge
// can reach the socket (union keeps it in a directory only the edge can enter).
if (behindUnion)
{
    builder.Services.Configure<ForwardedHeadersOptions>(o =>
    {
        o.ForwardedHeaders = ForwardedHeaders.XForwardedProto;
        o.KnownProxies.Clear();
        o.KnownIPNetworks.Clear();
    });
}

// The connection string comes from the environment (see scripts/dev-db.zsh; on union, the PG* variables) and never from a file in the repo.
var connectionString = DatabaseConnection.Resolve(builder.Configuration);
// A database that is not on this machine is reachable only when a person opts in for one command. Production talks to
// Postgres over a unix socket, which counts as local. The ASP.NET environment name is not used: it defaults to Production.
DatabaseGuard.EnsureAllowed(connectionString, allowRemote: RemoteDatabase.IsAllowed(builder.Configuration));
// Retry is kept: a retry re-runs a whole unit of work, and every write goes through TasksDbContext.InSerializedWriteAsync
// (a manual transaction cannot be retried by itself), so the rule still holds. Npgsql retries its own transient errors.
builder.Services.AddDbContext<TasksDbContext>(o => o.UseNpgsql(connectionString, npgsql => npgsql.EnableRetryOnFailure()));
builder.AddSignIn();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<EntityWriter>();
builder.Services.AddProblemDetails();
// The TypeScript client generator reads OpenAPI 3.1, not the 3.2 that .NET 11 emits by default.
builder.Services.AddOpenApi(o => o.OpenApiVersion = Microsoft.OpenApi.OpenApiSpecVersion.OpenApi3_1);

var app = builder.Build();

// Building the EF model takes seconds on a small CPU; do it at start so the first health probe is not the one that pays for it.
app.Lifetime.ApplicationStarted.Register(() =>
{
    using var scope = app.Services.CreateScope();
    _ = scope.ServiceProvider.GetRequiredService<TasksDbContext>().Model;
});

if (behindUnion)
{
    app.UseForwardedHeaders();
}

// An exception nobody handles becomes a logged 500 with a problem body (never the exception text), and an empty 4xx/5xx
// gets one too, so the clients always see the same error shape.
app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseHsts(); // not sent to localhost
app.UseHardening();
app.UseSignIn();

// The built UI is published next to the app in a `static` folder (absent in development, where Vite serves it).
var staticRoot = builder.Configuration["TASKS_UI_ROOT"] ?? Path.Combine(AppContext.BaseDirectory, "static");
if (Directory.Exists(staticRoot))
{
    app.UseStaticUi(staticRoot);
}

// Healthy only when the database answers (docs/union.md: union probes this path over the socket, without sign-in). No detail in the
// response; the reason goes to the log, which the platform shows to the deploy job.
app.MapGet("/health", async (TasksDbContext db, ILogger<Program> logger, CancellationToken cancellationToken) =>
{
    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
    timeout.CancelAfter(TimeSpan.FromSeconds(4));
    try
    {
        await db.Database.OpenConnectionAsync(timeout.Token);
        await db.Database.CloseConnectionAsync();
        return Results.Ok(new { status = "ok" });
    }
    catch (Exception e) when (e is not OutOfMemoryException)
    {
        HealthLog.Failed(logger, e.GetType().Name, e.Message);
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
    }
});
app.MapApi();
app.MapOpenApi();
if (Directory.Exists(staticRoot))
{
    app.MapStaticUiFallback(staticRoot);
}

app.Run();

// Lets the integration tests reference the entry point.
public partial class Program;
