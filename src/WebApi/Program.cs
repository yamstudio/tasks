using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.Core.Safety;
using YamStudio.Theseus.WebApi.Api;
using YamStudio.Theseus.WebApi.Data;

var builder = WebApplication.CreateBuilder(args);

// The connection string comes from the environment (see scripts/dev-db.zsh) and never from a file in the repo.
var connectionString = builder.Configuration["TASKS_DB_CONNECTION"]
    ?? throw new InvalidOperationException("TASKS_DB_CONNECTION is not set. Locally: set -a; source ~/.config/tasks/dev-db.env; set +a");
DatabaseGuard.EnsureAllowed(connectionString, allowRemote: builder.Environment.IsProduction());
builder.Services.AddDbContext<TasksDbContext>(o => o.UseSqlServer(connectionString));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<EntityWriter>();
builder.Services.AddProblemDetails();
// The TypeScript client generator reads OpenAPI 3.1, not the 3.2 that .NET 11 emits by default.
builder.Services.AddOpenApi(o => o.OpenApiVersion = Microsoft.OpenApi.OpenApiSpecVersion.OpenApi3_1);

var app = builder.Build();

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapApi();
app.MapOpenApi();

app.Run();

// Lets the integration tests reference the entry point.
public partial class Program;
