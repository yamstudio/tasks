using System.Collections.Immutable;
using System.Text.Json.Serialization;

using Tasks.Core.Sync;
using Tasks.WebApi.Data;

namespace Tasks.WebApi.Api;

public sealed record ListDto(Guid Id, string Name, DateTime CreatedAt, DateTime UpdatedAt)
{
    public static ListDto From(TaskList l) => new(l.Id, l.Name, l.CreatedAt, l.UpdatedAt);
}

public sealed record TaskDto(
    Guid Id,
    Guid ListId,
    string Title,
    string? Notes,
    DateOnly? DueDate,
    bool Starred,
    DateTime? CompletedAt,
    DateTime CreatedAt,
    DateTime UpdatedAt)
{
    public static TaskDto From(TaskItem t) => new(t.Id, t.ListId, t.Title, t.Notes, t.DueDate, t.Starred, t.CompletedAt, t.CreatedAt, t.UpdatedAt);
}

public sealed record StepDto(Guid Id, Guid TaskId, string Title, DateTime? CompletedAt, DateTime CreatedAt, DateTime UpdatedAt)
{
    public static StepDto From(TaskStep s) => new(s.Id, s.TaskId, s.Title, s.CompletedAt, s.CreatedAt, s.UpdatedAt);
}

/// <summary>One page of tasks. Open tasks come first, then completed ones, newest completion first.</summary>
public sealed record TaskPage(IReadOnlyList<TaskDto> Items, bool HasMore);

public sealed record CreateListRequest(string Name);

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

public sealed class PatchListRequest : PatchRequest
{
    public string? Name { get => null; set => Set(Field.Name, Values.Text(value)); }
}

public sealed class PatchTaskRequest : PatchRequest
{
    public Guid? ListId { get => null; set => Set(Field.ListId, Values.Id(value)); }

    public string? Title { get => null; set => Set(Field.Title, Values.Text(value)); }

    public string? Notes { get => null; set => Set(Field.Notes, Values.Text(value)); }

    public DateOnly? DueDate { get => null; set => Set(Field.DueDate, Values.Date(value)); }

    public bool? Starred { get => null; set => Set(Field.Starred, Values.Flag(value)); }

    public DateTimeOffset? CompletedAt { get => null; set => Set(Field.CompletedAt, Values.Instant(value)); }
}

public sealed class PatchStepRequest : PatchRequest
{
    public string? Title { get => null; set => Set(Field.Title, Values.Text(value)); }

    public DateTimeOffset? CompletedAt { get => null; set => Set(Field.CompletedAt, Values.Instant(value)); }
}
