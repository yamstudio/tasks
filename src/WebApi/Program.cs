using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.Core.Safety;
using YamStudio.Theseus.WebApi;
using YamStudio.Theseus.WebApi.Api;
using YamStudio.Theseus.WebApi.Data;

var builder = WebApplication.CreateBuilder(args);

// The connection string comes from the environment (see scripts/dev-db.zsh) and never from a file in the repo.
var connectionString = builder.Configuration["TASKS_DB_CONNECTION"]
    ?? throw new InvalidOperationException("TASKS_DB_CONNECTION is not set. Locally: set -a; source ~/.config/tasks/dev-db.env; set +a");
// A database that is not on this machine is reachable only when a person opts in for one command. Production talks to
// Postgres over a unix socket, which counts as local. The ASP.NET environment name is not used: it defaults to Production.
DatabaseGuard.EnsureAllowed(connectionString, allowRemote: RemoteDatabase.IsAllowed(builder.Configuration));
// Retry is kept: a retry re-runs a whole unit of work, and every write goes through TasksDbContext.InSerializedWriteAsync
// (a manual transaction cannot be retried by itself), so the rule still holds. Npgsql retries its own transient errors.
builder.Services.AddDbContext<TasksDbContext>(o => o.UseNpgsql(connectionString, npgsql => npgsql.EnableRetryOnFailure()));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<EntityWriter>();
builder.Services.AddProblemDetails();
// The TypeScript client generator reads OpenAPI 3.1, not the 3.2 that .NET 11 emits by default.
builder.Services.AddOpenApi(o => o.OpenApiVersion = Microsoft.OpenApi.OpenApiSpecVersion.OpenApi3_1);

var app = builder.Build();

// An exception nobody handles becomes a logged 500 with a problem body (never the exception text), and an empty 4xx/5xx
// gets one too, so the clients always see the same error shape.
app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseHsts(); // not sent to localhost
app.UseHardening();

// The built UI is published next to the app in a `static` folder (absent in development, where Vite serves it).
var staticRoot = builder.Configuration["TASKS_UI_ROOT"] ?? Path.Combine(AppContext.BaseDirectory, "static");
if (Directory.Exists(staticRoot))
{
    app.UseStaticUi(staticRoot);
}

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapApi();
app.MapOpenApi();
if (Directory.Exists(staticRoot))
{
    app.MapStaticUiFallback(staticRoot);
}

app.Run();

// Lets the integration tests reference the entry point.
public partial class Program;
