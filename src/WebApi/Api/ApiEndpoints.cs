using System.Collections.Immutable;

using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.Core.Sync;
using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.WebApi.Api;

/// <summary>
/// Stage 1 REST (docs/design.md section 6). <c>GET /api/tasks</c> lists open tasks by default, <c>includeCompleted</c> adds the completed ones, <c>completedOnly</c> returns just those (newest first), so a client can page through them without knowing how many tasks are open.
/// Every write goes through <see cref="EntityWriter"/> and so through the
/// Core's rules. Deleting tombstones; a tombstoned entity, and the children of one, read as not found.
/// </summary>
public static class ApiEndpoints
{
    private const int DefaultLimit = 500;
    private const int MaxLimit = 5000;

    public static void MapApi(this IEndpointRouteBuilder app)
    {
        ArgumentNullException.ThrowIfNull(app);
        var api = app.MapGroup("/api");
        MapFolders(api.MapGroup("/folders").WithTags("Folders"));
        MapLists(api.MapGroup("/lists").WithTags("Lists"));
        MapTasks(api.MapGroup("/tasks").WithTags("Tasks"));
        MapSteps(api.MapGroup("/steps").WithTags("Steps"));
        app.MapSync();
    }

    private static void MapFolders(RouteGroupBuilder g)
    {
        g.MapGet("/", async (TasksDbContext db, CancellationToken ct) =>
            TypedResults.Ok(await db.Folders.Where(f => f.DeletedAt == null).OrderBy(f => f.Name).ThenBy(f => f.Id)
                .Select(FolderDto.Projection).ToListAsync(ct)))
            .WithName("GetFolders");

        g.MapPost("/", async Task<Results<Created<FolderDto>, ProblemHttpResult>> (CreateFolderRequest body, EntityWriter writer, CancellationToken ct) =>
        {
            var id = Guid.NewGuid();
            var result = await writer.CreateAsync(EntityKind.Folder, id, Fields((Field.Name, Values.Text(body.Name))), ct);
            return result.Outcome == WriteOutcome.Ok
                ? TypedResults.Created($"/api/folders/{id}", FolderDto.From((Folder)result.Row!))
                : Problem(result);
        }).WithName("CreateFolder");

        g.MapPatch("/{id:guid}", async Task<Results<Ok<FolderDto>, NotFound, ProblemHttpResult>> (Guid id, PatchFolderRequest body, EntityWriter writer, CancellationToken ct) =>
        {
            var result = await PatchAsync(EntityKind.Folder, id, body, writer, ct);
            return result.Outcome switch
            {
                WriteOutcome.Ok => TypedResults.Ok(FolderDto.From((Folder)result.Row!)),
                WriteOutcome.NotFound => TypedResults.NotFound(),
                _ => Problem(result),
            };
        }).WithName("PatchFolder");

        // Deleting a folder only tombstones it: its lists and their tasks are untouched and read as unfoldered.
        g.MapDelete("/{id:guid}", async Task<Results<NoContent, NotFound>> (Guid id, EntityWriter writer, CancellationToken ct) =>
            (await writer.DeleteAsync(EntityKind.Folder, id, ct)).Outcome == WriteOutcome.Ok ? TypedResults.NoContent() : TypedResults.NotFound())
            .WithName("DeleteFolder");
    }

    private static void MapLists(RouteGroupBuilder g)
    {
        g.MapGet("/", async (TasksDbContext db, CancellationToken ct) =>
            TypedResults.Ok(await db.Lists.Where(l => l.DeletedAt == null).OrderBy(l => l.Name).ThenBy(l => l.Id)
                .Select(ListDto.Projection).ToListAsync(ct)))
            .WithName("GetLists");

        g.MapGet("/{id:guid}", async Task<Results<Ok<ListDto>, NotFound>> (Guid id, TasksDbContext db, CancellationToken ct) =>
            await db.Lists.Where(l => l.Id == id && l.DeletedAt == null).Select(ListDto.Projection).SingleOrDefaultAsync(ct) is { } list
                ? TypedResults.Ok(list)
                : TypedResults.NotFound())
            .WithName("GetList");

        g.MapPost("/", async Task<Results<Created<ListDto>, ProblemHttpResult>> (CreateListRequest body, EntityWriter writer, CancellationToken ct) =>
        {
            var id = Guid.NewGuid();
            var values = body.FolderId is null
                ? Fields((Field.Name, Values.Text(body.Name)))
                : Fields((Field.Name, Values.Text(body.Name)), (Field.FolderId, Values.Id(body.FolderId)));
            var result = await writer.CreateAsync(EntityKind.List, id, values, ct);
            return result.Outcome == WriteOutcome.Ok
                ? TypedResults.Created($"/api/lists/{id}", ListDto.From((TaskList)result.Row!))
                : Problem(result);
        }).WithName("CreateList");

        g.MapPatch("/{id:guid}", async Task<Results<Ok<ListDto>, NotFound, ProblemHttpResult>> (Guid id, PatchListRequest body, EntityWriter writer, TasksDbContext db, CancellationToken ct) =>
        {
            var result = await PatchAsync(EntityKind.List, id, body, writer, ct);
            return result.Outcome switch
            {
                WriteOutcome.Ok => TypedResults.Ok(ListDto.From((TaskList)result.Row!)),
                WriteOutcome.NotFound => TypedResults.NotFound(),
                _ => Problem(result),
            };
        }).WithName("PatchList");

        g.MapDelete("/{id:guid}", async Task<Results<NoContent, NotFound>> (Guid id, EntityWriter writer, CancellationToken ct) =>
            (await writer.DeleteAsync(EntityKind.List, id, ct)).Outcome == WriteOutcome.Ok ? TypedResults.NoContent() : TypedResults.NotFound())
            .WithName("DeleteList");
    }

    private static void MapTasks(RouteGroupBuilder g)
    {
        g.MapGet("/", async Task<Ok<TaskPage>> (
            TasksDbContext db, Guid? listId, bool? includeCompleted, bool? completedOnly, string? q, int? limit, int? offset, CancellationToken ct) =>
        {
            var take = Math.Clamp(limit ?? DefaultLimit, 1, MaxLimit);
            var query = db.Tasks.Where(t => t.DeletedAt == null && t.List!.DeletedAt == null);
            if (listId is { } list)
            {
                query = query.Where(t => t.ListId == list);
            }

            if (completedOnly == true)
            {
                query = query.Where(t => t.CompletedAt != null);
            }
            else if (includeCompleted != true)
            {
                query = query.Where(t => t.CompletedAt == null);
            }

            if (!string.IsNullOrWhiteSpace(q))
            {
                var text = q.Trim();
                // Case-insensitive. Escape LIKE's wildcards so the text is matched literally.
                var pattern = "%" + text.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("%", "\\%", StringComparison.Ordinal)
                    .Replace("_", "\\_", StringComparison.Ordinal) + "%";
                query = query.Where(t => EF.Functions.ILike(t.Title, pattern, "\\")
                    || (t.Notes != null && EF.Functions.ILike(t.Notes, pattern, "\\")));
            }

            var ordered = query
                .OrderBy(t => t.CompletedAt != null)
                .ThenByDescending(t => t.CompletedAt);

            // The manual order means something only within one list: open tasks never placed by hand first, then by key.
            if (listId is not null && string.IsNullOrWhiteSpace(q))
            {
                ordered = ordered
                    .ThenBy(t => t.CompletedAt == null && t.Rank != null)
                    .ThenBy(t => t.CompletedAt == null ? t.Rank : null);
            }

            var rows = await ordered
                .ThenByDescending(t => t.CreatedAt)
                .ThenBy(t => t.Id)
                .Skip(Math.Max(offset ?? 0, 0))
                .Take(take + 1)
                .Select(TaskDto.Projection)
                .ToListAsync(ct);
            return TypedResults.Ok(new TaskPage(rows.Take(take).ToList(), rows.Count > take));
        }).WithName("GetTasks");

        g.MapGet("/{id:guid}", async Task<Results<Ok<TaskDto>, NotFound>> (Guid id, TasksDbContext db, CancellationToken ct) =>
            await db.Tasks.Where(t => t.Id == id && t.DeletedAt == null && t.List!.DeletedAt == null).Select(TaskDto.Projection).SingleOrDefaultAsync(ct) is { } task
                ? TypedResults.Ok(task)
                : TypedResults.NotFound())
            .WithName("GetTask");

        g.MapPost("/", async Task<Results<Created<TaskDto>, ProblemHttpResult>> (CreateTaskRequest body, EntityWriter writer, CancellationToken ct) =>
        {
            var id = Guid.NewGuid();
            var values = Fields(
                (Field.ListId, Values.Id(body.ListId)),
                (Field.Title, Values.Text(body.Title)),
                (Field.Notes, Values.Text(body.Notes)),
                (Field.DueDate, Values.Date(body.DueDate)),
                (Field.Starred, Values.Flag(body.Starred ?? false)));
            var result = await writer.CreateAsync(EntityKind.Task, id, values, ct);
            return result.Outcome == WriteOutcome.Ok
                ? TypedResults.Created($"/api/tasks/{id}", TaskDto.From((TaskItem)result.Row!))
                : Problem(result);
        }).WithName("CreateTask");

        g.MapPatch("/{id:guid}", async Task<Results<Ok<TaskDto>, NotFound, ProblemHttpResult>> (Guid id, PatchTaskRequest body, EntityWriter writer, CancellationToken ct) =>
        {
            var result = await PatchAsync(EntityKind.Task, id, body, writer, ct);
            return result.Outcome switch
            {
                WriteOutcome.Ok => TypedResults.Ok(TaskDto.From((TaskItem)result.Row!)),
                WriteOutcome.NotFound => TypedResults.NotFound(),
                _ => Problem(result),
            };
        }).WithName("PatchTask");

        g.MapDelete("/{id:guid}", async Task<Results<NoContent, NotFound>> (Guid id, EntityWriter writer, CancellationToken ct) =>
            (await writer.DeleteAsync(EntityKind.Task, id, ct)).Outcome == WriteOutcome.Ok ? TypedResults.NoContent() : TypedResults.NotFound())
            .WithName("DeleteTask");

        g.MapGet("/{id:guid}/steps", async Task<Results<Ok<List<StepDto>>, NotFound>> (Guid id, TasksDbContext db, CancellationToken ct) =>
        {
            if (!await db.Tasks.AnyAsync(t => t.Id == id && t.DeletedAt == null && t.List!.DeletedAt == null, ct))
            {
                return TypedResults.NotFound();
            }

            var steps = await db.Steps.Where(s => s.TaskId == id && s.DeletedAt == null)
                .OrderBy(s => s.CreatedAt).ThenBy(s => s.Id).Select(StepDto.Projection).ToListAsync(ct);
            return TypedResults.Ok(steps);
        }).WithName("GetSteps");

        g.MapPost("/{id:guid}/steps", async Task<Results<Created<StepDto>, NotFound, ProblemHttpResult>> (Guid id, CreateStepRequest body, EntityWriter writer, CancellationToken ct) =>
        {
            var stepId = Guid.NewGuid();
            var result = await writer.CreateAsync(
                EntityKind.Step, stepId, Fields((Field.TaskId, Values.Id(id)), (Field.Title, Values.Text(body.Title))), ct);
            return result.Outcome switch
            {
                WriteOutcome.Ok => TypedResults.Created($"/api/steps/{stepId}", StepDto.From((TaskStep)result.Row!)),
                WriteOutcome.ParentMissing => TypedResults.NotFound(),
                _ => Problem(result),
            };
        }).WithName("CreateStep");
    }

    private static void MapSteps(RouteGroupBuilder g)
    {
        g.MapPatch("/{id:guid}", async Task<Results<Ok<StepDto>, NotFound, ProblemHttpResult>> (Guid id, PatchStepRequest body, EntityWriter writer, CancellationToken ct) =>
        {
            var result = await PatchAsync(EntityKind.Step, id, body, writer, ct);
            return result.Outcome switch
            {
                WriteOutcome.Ok => TypedResults.Ok(StepDto.From((TaskStep)result.Row!)),
                WriteOutcome.NotFound => TypedResults.NotFound(),
                _ => Problem(result),
            };
        }).WithName("PatchStep");

        g.MapDelete("/{id:guid}", async Task<Results<NoContent, NotFound>> (Guid id, EntityWriter writer, CancellationToken ct) =>
            (await writer.DeleteAsync(EntityKind.Step, id, ct)).Outcome == WriteOutcome.Ok ? TypedResults.NoContent() : TypedResults.NotFound())
            .WithName("DeleteStep");
    }

    private static ImmutableDictionary<Field, FieldValue> Fields(params (Field Field, FieldValue Value)[] values) =>
        values.ToImmutableDictionary(v => v.Field, v => v.Value);

    /// <summary>An empty patch changes nothing and returns the entity as it is (no write, no new Seq).</summary>
    private static Task<WriteResult> PatchAsync(EntityKind kind, Guid id, PatchRequest body, EntityWriter writer, CancellationToken ct) =>
        writer.PatchAsync(kind, id, body.ToChanges(), ct);

    private static ProblemHttpResult Problem(WriteResult result) => result.Outcome switch
    {
        WriteOutcome.ParentMissing => TypedResults.Problem(result.Detail, statusCode: StatusCodes.Status400BadRequest, title: "Invalid reference"),
        _ => TypedResults.Problem(result.Detail, statusCode: StatusCodes.Status400BadRequest, title: result.Reason.ToString()),
    };
}
