using System.Collections.Immutable;
using System.Linq.Expressions;
using System.Text.Json.Serialization;

using YamStudio.Theseus.Core.Sync;
using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.WebApi.Api;

public sealed record FolderDto(Guid Id, string Name, string? Rank, DateTime CreatedAt, DateTime UpdatedAt)
{
    /// <summary>The columns a read needs, as a query projection (the database returns only these, not the whole row).</summary>
    public static readonly Expression<Func<Folder, FolderDto>> Projection =
        f => new FolderDto(f.Id, f.Name, f.Rank, f.CreatedAt, f.UpdatedAt);

    private static readonly Func<Folder, FolderDto> Compiled = Projection.Compile();

    public static FolderDto From(Folder f) => Compiled(f);
}

/// <summary>
/// <c>FolderId</c> is the stored value. A list whose folder was deleted keeps pointing at it; a client treats a
/// <c>FolderId</c> that is not among the live folders as no folder.
/// </summary>
public sealed record ListDto(Guid Id, string Name, Guid? FolderId, string? Rank, DateTime CreatedAt, DateTime UpdatedAt)
{
    /// <summary>The columns a read needs, as a query projection (the database returns only these, not the whole row).</summary>
    public static readonly Expression<Func<TaskList, ListDto>> Projection =
        l => new ListDto(l.Id, l.Name, l.FolderId, l.Rank, l.CreatedAt, l.UpdatedAt);

    private static readonly Func<TaskList, ListDto> Compiled = Projection.Compile();

    public static ListDto From(TaskList l) => Compiled(l);
}

public sealed record TaskDto(
    Guid Id,
    Guid ListId,
    string Title,
    string? Notes,
    DateOnly? DueDate,
    bool Starred,
    DateTime? CompletedAt,
    string? Rank,
    DateTime CreatedAt,
    DateTime UpdatedAt)
{
    /// <summary>The columns a read needs, as a query projection (the database returns only these, not the whole row).</summary>
    public static readonly Expression<Func<TaskItem, TaskDto>> Projection =
        t => new TaskDto(t.Id, t.ListId, t.Title, t.Notes, t.DueDate, t.Starred, t.CompletedAt, t.Rank, t.CreatedAt, t.UpdatedAt);

    private static readonly Func<TaskItem, TaskDto> Compiled = Projection.Compile();

    public static TaskDto From(TaskItem t) => Compiled(t);
}

public sealed record StepDto(Guid Id, Guid TaskId, string Title, DateTime? CompletedAt, DateTime CreatedAt, DateTime UpdatedAt)
{
    /// <summary>The columns a read needs, as a query projection (the database returns only these, not the whole row).</summary>
    public static readonly Expression<Func<TaskStep, StepDto>> Projection =
        s => new StepDto(s.Id, s.TaskId, s.Title, s.CompletedAt, s.CreatedAt, s.UpdatedAt);

    private static readonly Func<TaskStep, StepDto> Compiled = Projection.Compile();

    public static StepDto From(TaskStep s) => Compiled(s);
}

/// <summary>One page of tasks. Open tasks come first, then completed ones, newest completion first.</summary>
public sealed record TaskPage(IReadOnlyList<TaskDto> Items, bool HasMore);

public sealed record CreateFolderRequest(string Name);

public sealed record CreateListRequest(string Name, Guid? FolderId = null);

public sealed record CreateTaskRequest(Guid ListId, string Title, string? Notes = null, DateOnly? DueDate = null, bool? Starred = null);

public sealed record CreateStepRequest(string Title);

/// <summary>Converts request values to the Core's field values.</summary>
internal static class Values
{
    public static FieldValue Text(string? v) => v is null ? FieldValue.Null : FieldValue.Of(v);

    public static FieldValue Date(DateOnly? v) => v is { } d ? FieldValue.Of(d) : FieldValue.Null;

    public static FieldValue Flag(bool? v) => v is { } b ? FieldValue.Of(b) : FieldValue.Null;

    public static FieldValue Instant(DateTimeOffset? v) => v is { } i ? FieldValue.Of(i.UtcDateTime) : FieldValue.Null;

    public static FieldValue Id(Guid? v) => v is { } g ? FieldValue.Of(g) : FieldValue.Null;
}

/// <summary>
/// A JSON Merge Patch body: a property that is absent is left alone, one that is present (even as <c>null</c>)
/// is written. The serializer calls a setter only for present properties, which is how presence is recorded.
/// </summary>
public abstract class PatchRequest
{
    private readonly Dictionary<Field, FieldValue> present = [];

    protected void Set(Field field, FieldValue value) => present[field] = value;

    [JsonIgnore]
    public bool IsEmpty => present.Count == 0;

    public ImmutableDictionary<Field, FieldValue> ToChanges() => present.ToImmutableDictionary();
}

public sealed class PatchFolderRequest : PatchRequest
{
    public string? Name { get => null; set => Set(Field.Name, Values.Text(value)); }

    public string? Rank { get => null; set => Set(Field.Rank, Values.Text(value)); }
}

public sealed class PatchListRequest : PatchRequest
{
    public string? Name { get => null; set => Set(Field.Name, Values.Text(value)); }

    public Guid? FolderId { get => null; set => Set(Field.FolderId, Values.Id(value)); }

    public string? Rank { get => null; set => Set(Field.Rank, Values.Text(value)); }
}

public sealed class PatchTaskRequest : PatchRequest
{
    public Guid? ListId { get => null; set => Set(Field.ListId, Values.Id(value)); }

    public string? Title { get => null; set => Set(Field.Title, Values.Text(value)); }

    public string? Notes { get => null; set => Set(Field.Notes, Values.Text(value)); }

    public DateOnly? DueDate { get => null; set => Set(Field.DueDate, Values.Date(value)); }

    public bool? Starred { get => null; set => Set(Field.Starred, Values.Flag(value)); }

    public DateTimeOffset? CompletedAt { get => null; set => Set(Field.CompletedAt, Values.Instant(value)); }

    public string? Rank { get => null; set => Set(Field.Rank, Values.Text(value)); }
}

public sealed class PatchStepRequest : PatchRequest
{
    public string? Title { get => null; set => Set(Field.Title, Values.Text(value)); }

    public DateTimeOffset? CompletedAt { get => null; set => Set(Field.CompletedAt, Values.Instant(value)); }
}

/// <summary>
/// A sync request (docs/sync.md section 4). <c>Ops</c> are operations in the JSON of the Core's wire format
/// (<c>SyncJson</c>), oldest first; <c>Cursor</c> is the highest <c>Seq</c> this device has stored.
/// </summary>
public sealed record SyncRequest(Guid DeviceId, long Cursor, List<System.Text.Json.JsonElement> Ops);

/// <summary>
/// The outcome of one operation, in request order. <c>Status</c> is Applied, Unchanged (valid, nothing to change),
/// Duplicate (already applied earlier) or Rejected (see <c>Reason</c> and <c>Detail</c>; the operation was not stored).
/// </summary>
public sealed record SyncOpResult(Guid OpId, string Status, string Reason, string Detail);

/// <summary>One row as of <c>Seq</c>, in the Core's wire format for an entity state (tombstones included).</summary>
public sealed record SyncChange(long Seq, System.Text.Json.JsonElement State);

/// <summary>
/// The answer to a sync request: a result per operation, the rows changed after the request's cursor (at most one
/// page; <c>HasMore</c> says to ask again with the new <c>Cursor</c>), and the server's schema version, which a client
/// older than the server must treat as "update the app".
/// </summary>
public sealed record SyncResponse(int SchemaVersion, List<SyncOpResult> Results, List<SyncChange> Changes, long Cursor, bool HasMore);
