using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.Core.Safety;
using YamStudio.Theseus.WebApi;
using YamStudio.Theseus.WebApi.Api;
using YamStudio.Theseus.WebApi.Data;

var builder = WebApplication.CreateBuilder(args);

// The connection string comes from the environment (see scripts/dev-db.zsh) and never from a file in the repo.
var connectionString = builder.Configuration["TASKS_DB_CONNECTION"]
    ?? throw new InvalidOperationException("TASKS_DB_CONNECTION is not set. Locally: set -a; source ~/.config/tasks/dev-db.env; set +a");
// A remote database is reachable only from the real host (App Service sets WEBSITE_SITE_NAME) or when a person opts in for
// one command (the release's migration step). The ASP.NET environment name is not used: it defaults to Production.
DatabaseGuard.EnsureAllowed(connectionString, allowRemote: RemoteDatabase.IsAllowed(builder.Configuration));
// Azure SQL answers now and then with a transient error (a failover, throttling): retry those. A retry re-runs a whole
// unit of work, so every write goes through TasksDbContext.InSerializedWriteAsync (a manual transaction cannot be retried
// by itself).
builder.Services.AddDbContext<TasksDbContext>(o => o.UseSqlServer(connectionString, sql => sql.EnableRetryOnFailure()));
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
