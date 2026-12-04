using Microsoft.EntityFrameworkCore;

using Tasks.Core.Safety;
using Tasks.WebApi.Api;
using Tasks.WebApi.Data;

var builder = WebApplication.CreateBuilder(args);

// The connection string comes from the environment (see scripts/dev-db.zsh) and never from a file in the repo.
var connectionString = builder.Configuration["TASKS_DB_CONNECTION"]
    ?? throw new InvalidOperationException("TASKS_DB_CONNECTION is not set. Locally: set -a; source ~/.config/tasks/dev-db.env; set +a");
DatabaseGuard.EnsureAllowed(connectionString, allowRemote: builder.Environment.IsProduction());
builder.Services.AddDbContext<TasksDbContext>(o => o.UseSqlServer(connectionString));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<EntityWriter>();
builder.Services.AddProblemDetails();
builder.Services.AddOpenApi();

var app = builder.Build();

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapApi();
app.MapOpenApi();

app.Run();

// Lets the integration tests reference the entry point.
public partial class Program;
