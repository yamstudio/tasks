using System.Text.Json;

using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

using YamStudio.Theseus.Core.Sync;
using YamStudio.Theseus.WebApi.Data;

using EntityState = YamStudio.Theseus.Core.Sync.EntityState;

namespace YamStudio.Theseus.WebApi.Api;

/// <summary>
/// <c>POST /api/sync</c> (docs/sync.md section 4): a device sends the operations it has not seen acknowledged and the
/// cursor it has reached; the server applies them under the Core's rules inside one serialized transaction, then
/// returns a result per operation and every row changed after the cursor. Operations and states travel in the JSON of
/// <see cref="SyncJson"/>, the same wire format the browser's WebAssembly core speaks.
/// </summary>
public static class SyncEndpoint
{
    /// <summary>The most operations one request may carry; a device with more sends them in several requests.</summary>
    public const int MaxOps = 500;

    /// <summary>The most changed rows one response carries; <see cref="SyncResponse.HasMore"/> says there are more.</summary>
    public const int PageSize = 500;

    public static void MapSync(this IEndpointRouteBuilder app)
    {
        ArgumentNullException.ThrowIfNull(app);
        app.MapPost("/api/sync", async Task<Results<Ok<SyncResponse>, ProblemHttpResult>> (
            SyncRequest body, TasksDbContext db, TimeProvider time, ILoggerFactory loggers, CancellationToken ct) =>
        {
            if (body.DeviceId == Guid.Empty || body.DeviceId == EntityWriter.ServerDevice)
            {
                return TypedResults.Problem("deviceId must be this device's own id.", statusCode: StatusCodes.Status400BadRequest);
            }

            if (body.Cursor < 0 || body.Ops is null || body.Ops.Count > MaxOps)
            {
                return TypedResults.Problem($"cursor must not be negative and ops must hold at most {MaxOps} operations.", statusCode: StatusCodes.Status400BadRequest);
            }

            var results = body.Ops.Count == 0 ? [] : await ApplyAsync(db, time, body, ct);
            var (changes, cursor, hasMore) = await PullAsync(db, body.Cursor, ct);
            var schema = await db.Meta.AsNoTracking().Select(m => m.SchemaVersion).SingleAsync(ct);

            // Counts only: what was sent and what the server decided never goes into a log.
            var rejected = results.Count(r => r.Status == "Rejected");
            var log = loggers.CreateLogger("Sync");
            SyncLog.Synced(log, body.Ops.Count, rejected, changes.Count, hasMore);
            return TypedResults.Ok(new SyncResponse(schema, results, changes, cursor, hasMore));
        }).WithTags("Sync");
    }

    private static Task<List<SyncOpResult>> ApplyAsync(TasksDbContext db, TimeProvider time, SyncRequest body, CancellationToken ct) =>
        db.InSerializedWriteAsync((transaction, token) => ApplyOnceAsync(db, time, body, transaction, token), ct);

    private static async Task<List<SyncOpResult>> ApplyOnceAsync(
        TasksDbContext db, TimeProvider time, SyncRequest body, IDbContextTransaction transaction, CancellationToken ct)
    {
        var now = new ApplyContext(time.GetUtcNow().ToUnixTimeMilliseconds());

        var parsed = body.Ops.Select(Parse).ToList();
        var ids = parsed.Where(p => p.Op is not null).Select(p => p.Op!.OpId).ToList();
        var known = (await db.AppliedOps.Where(a => ids.Contains(a.OpId)).Select(a => a.OpId).ToListAsync(ct)).ToHashSet();
        var rows = new Dictionary<(EntityKind, Guid), SyncEntity?>();
        var results = new List<SyncOpResult>(parsed.Count);

        foreach (var (op, error) in parsed)
        {
            if (op is null)
            {
                results.Add(new SyncOpResult(Guid.Empty, "Rejected", nameof(RejectReason.InvalidOp), error));
                continue;
            }

            if (op.DeviceId != body.DeviceId)
            {
                results.Add(Reject(op, RejectReason.InvalidOp, "The operation names another device than the request."));
                continue;
            }

            if (!known.Add(op.OpId))
            {
                results.Add(new SyncOpResult(op.OpId, "Duplicate", nameof(RejectReason.None), ""));
                continue;
            }

            var row = await LoadAsync(db, rows, op.Entity, op.EntityId, ct);
            var result = OpApplier.Apply(row is null ? null : RowMapper.ToState(row), op, now);
            if (result.Status != ApplyStatus.Rejected && await MissingParentAsync(db, rows, op, ct) is { } missing)
            {
                result = ApplyResult.Reject(RejectReason.UnknownEntity, missing);
            }

            if (result.Status == ApplyStatus.Rejected)
            {
                known.Remove(op.OpId); // a rejected operation is not "applied": it is not remembered
                results.Add(Reject(op, result.Reason, result.Detail));
                continue;
            }

            if (result.Status == ApplyStatus.Applied)
            {
                if (row is null)
                {
                    row = RowMapper.NewRow(op.Entity, op.EntityId);
                    db.Add(row);
                    rows[(op.Entity, op.EntityId)] = row;
                }

                RowMapper.Write(row, result.State!);
            }

            db.AppliedOps.Add(new AppliedOp { OpId = op.OpId, DeviceId = op.DeviceId, AppliedAt = time.GetUtcNow().UtcDateTime });
            results.Add(new SyncOpResult(op.OpId, result.Status.ToString(), nameof(RejectReason.None), ""));
        }

        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return results;
    }

    private static (Op? Op, string Error) Parse(JsonElement json) =>
        SyncJson.TryReadOp(json.GetRawText(), out var op, out var error) ? (op, "") : (null, error);

    private static SyncOpResult Reject(Op op, RejectReason reason, string detail) => new(op.OpId, "Rejected", reason.ToString(), detail);

    private static async Task<SyncEntity?> LoadAsync(
        TasksDbContext db, Dictionary<(EntityKind, Guid), SyncEntity?> rows, EntityKind kind, Guid id, CancellationToken ct)
    {
        if (rows.TryGetValue((kind, id), out var cached))
        {
            return cached;
        }

        SyncEntity? row = kind switch
        {
            EntityKind.Folder => await db.Folders.SingleOrDefaultAsync(x => x.Id == id, ct),
            EntityKind.List => await db.Lists.SingleOrDefaultAsync(x => x.Id == id, ct),
            EntityKind.Task => await db.Tasks.SingleOrDefaultAsync(x => x.Id == id, ct),
            _ => await db.Steps.SingleOrDefaultAsync(x => x.Id == id, ct),
        };
        rows[(kind, id)] = row;
        return row;
    }

    /// <summary>
    /// The parent a task or step points at must exist, deleted or not (a deleted parent hides its children but does not
    /// make them invalid, docs/sync.md section 3). A device sends a parent's create before its children's.
    /// </summary>
    private static async Task<string?> MissingParentAsync(
        TasksDbContext db, Dictionary<(EntityKind, Guid), SyncEntity?> rows, Op op, CancellationToken ct)
    {
        var (parentKind, field, name) = op.Entity switch
        {
            EntityKind.List => (EntityKind.Folder, Field.FolderId, "folder"),
            EntityKind.Task => (EntityKind.List, Field.ListId, "list"),
            EntityKind.Step => (EntityKind.Task, Field.TaskId, "task"),
            _ => (EntityKind.List, Field.Name, ""),
        };
        if (name.Length == 0)
        {
            return null;
        }

        var value = op.Kind == OpKind.Create ? op.Values?.GetValueOrDefault(field) : op.Field == field ? op.Value : null;
        if (value is IdValue parent && await LoadAsync(db, rows, parentKind, parent.Value, ct) is null)
        {
            return $"The {name} does not exist.";
        }

        return null;
    }

    private static async Task<(List<SyncChange> Changes, long Cursor, bool HasMore)> PullAsync(TasksDbContext db, long cursor, CancellationToken ct)
    {
        // The four tables are read with four statements, and each statement sees whatever has been committed by then. A
        // write that commits between two of them could hand the device a change with a later Seq while an earlier Seq
        // is not visible yet, and the cursor would then step over the earlier one for good. So first read the newest
        // Seq: writers are serialised and Seq order is commit order, so everything up to it is committed and visible to
        // every statement that follows, and nothing above it is read at all.
        var high = await db.Meta.AsNoTracking().Select(m => m.Seq).SingleAsync(ct);

        var rows = new List<SyncEntity>();
        rows.AddRange(await db.Folders.AsNoTracking().Where(x => x.Seq > cursor && x.Seq <= high).OrderBy(x => x.Seq).Take(PageSize + 1).ToListAsync(ct));
        rows.AddRange(await db.Lists.AsNoTracking().Where(x => x.Seq > cursor && x.Seq <= high).OrderBy(x => x.Seq).Take(PageSize + 1).ToListAsync(ct));
        rows.AddRange(await db.Tasks.AsNoTracking().Where(x => x.Seq > cursor && x.Seq <= high).OrderBy(x => x.Seq).Take(PageSize + 1).ToListAsync(ct));
        rows.AddRange(await db.Steps.AsNoTracking().Where(x => x.Seq > cursor && x.Seq <= high).OrderBy(x => x.Seq).Take(PageSize + 1).ToListAsync(ct));
        var page = rows.OrderBy(r => r.Seq).Take(PageSize + 1).ToList();
        var hasMore = page.Count > PageSize;
        page = page.Take(PageSize).ToList();

        var changes = page.Select(r => new SyncChange(r.Seq, StateJson(RowMapper.ToState(r)))).ToList();

        // A full page ends at its last change; otherwise the device has everything up to `high` (and a cursor that was
        // already beyond it, which a client should never send, is not moved back).
        return (changes, hasMore ? page[^1].Seq : Math.Max(cursor, high), hasMore);
    }

    private static JsonElement StateJson(EntityState state)
    {
        using var document = JsonDocument.Parse(SyncJson.WriteState(state));
        return document.RootElement.Clone();
    }
}

internal static partial class SyncLog
{
    [LoggerMessage(Level = LogLevel.Information, Message = "Sync: {Ops} operations received, {Rejected} rejected, {Changes} changes returned, more: {HasMore}.")]
    public static partial void Synced(ILogger logger, int ops, int rejected, int changes, bool hasMore);
}
