using System.Collections.Immutable;

using YamStudio.Theseus.Core.Sync;

namespace YamStudio.Theseus.WebApi.Data;

/// <summary>Converts between database rows and the Core's <see cref="EntityState"/>, so REST and sync share one set of rules.</summary>
public static class RowMapper
{
    public static EntityState ToState(SyncEntity row)
    {
        ArgumentNullException.ThrowIfNull(row);
        if (!ClocksJson.TryRead(row.Clocks, out var clocks, out var life))
        {
            throw new InvalidOperationException($"Row {row.Id} has malformed clocks.");
        }

        var (kind, fields) = row switch
        {
            Folder f => (EntityKind.Folder, new Dictionary<Field, FieldValue>
            {
                [Field.Name] = FieldValue.Of(f.Name),
                [Field.Rank] = f.Rank is null ? FieldValue.Null : FieldValue.Of(f.Rank),
            }),
            TaskList l => (EntityKind.List, new Dictionary<Field, FieldValue>
            {
                [Field.Name] = FieldValue.Of(l.Name),
                [Field.FolderId] = l.FolderId is { } folder ? FieldValue.Of(folder) : FieldValue.Null,
                [Field.Rank] = l.Rank is null ? FieldValue.Null : FieldValue.Of(l.Rank),
            }),
            TaskItem t => (EntityKind.Task, new Dictionary<Field, FieldValue>
            {
                [Field.ListId] = FieldValue.Of(t.ListId),
                [Field.Title] = FieldValue.Of(t.Title),
                [Field.Notes] = t.Notes is null ? FieldValue.Null : FieldValue.Of(t.Notes),
                [Field.DueDate] = t.DueDate is { } due ? FieldValue.Of(due) : FieldValue.Null,
                [Field.Starred] = FieldValue.Of(t.Starred),
                [Field.CompletedAt] = Instant(t.CompletedAt),
                [Field.Rank] = t.Rank is null ? FieldValue.Null : FieldValue.Of(t.Rank),
            }),
            TaskStep s => (EntityKind.Step, new Dictionary<Field, FieldValue>
            {
                [Field.TaskId] = FieldValue.Of(s.TaskId),
                [Field.Title] = FieldValue.Of(s.Title),
                [Field.CompletedAt] = Instant(s.CompletedAt),
            }),
            _ => throw new ArgumentException($"Unknown row type {row.GetType().Name}.", nameof(row)),
        };
        return new EntityState(
            kind, row.Id, fields.ToImmutableDictionary(), clocks, row.CreatedAt, row.UpdatedAt, life, row.DeletedAt is not null);
    }

    /// <summary>Writes the converged state back onto the row. Unchanged values leave the row unmodified for EF.</summary>
    public static void Write(SyncEntity row, EntityState state)
    {
        ArgumentNullException.ThrowIfNull(row);
        ArgumentNullException.ThrowIfNull(state);
        switch (row)
        {
            case Folder f:
                f.Name = Text(state, Field.Name)!;
                f.Rank = Text(state, Field.Rank);
                break;
            case TaskList l:
                l.Name = Text(state, Field.Name)!;
                l.FolderId = state.Get(Field.FolderId) is IdValue folderId ? folderId.Value : null;
                l.Rank = Text(state, Field.Rank);
                break;
            case TaskItem t:
                t.ListId = ((IdValue)state.Get(Field.ListId)).Value;
                t.Title = Text(state, Field.Title)!;
                t.Notes = Text(state, Field.Notes);
                t.DueDate = state.Get(Field.DueDate) is DateValue due ? due.Value : null;
                t.Starred = ((FlagValue)state.Get(Field.Starred)).Value;
                t.CompletedAt = CompletedAt(state);
                t.Rank = Text(state, Field.Rank);
                break;
            case TaskStep s:
                s.TaskId = ((IdValue)state.Get(Field.TaskId)).Value;
                s.Title = Text(state, Field.Title)!;
                s.CompletedAt = CompletedAt(state);
                break;
            default:
                throw new ArgumentException($"Unknown row type {row.GetType().Name}.", nameof(row));
        }

        row.Clocks = ClocksJson.Write(state);
        row.CreatedAt = state.CreatedAt;
        row.UpdatedAt = state.UpdatedAt;
        row.DeletedAt = state.IsDeleted ? row.DeletedAt ?? state.UpdatedAt : null;
    }

    public static SyncEntity NewRow(EntityKind kind, Guid id) => kind switch
    {
        EntityKind.Folder => new Folder { Id = id },
        EntityKind.List => new TaskList { Id = id },
        EntityKind.Task => new TaskItem { Id = id },
        EntityKind.Step => new TaskStep { Id = id },
        _ => throw new ArgumentOutOfRangeException(nameof(kind)),
    };

    private static FieldValue Instant(DateTime? value) => value is { } v ? FieldValue.Of(DateTime.SpecifyKind(v, DateTimeKind.Utc)) : FieldValue.Null;

    private static string? Text(EntityState state, Field field) => state.Get(field) is TextValue t ? t.Value : null;

    private static DateTime? CompletedAt(EntityState state) => state.Get(Field.CompletedAt) is InstantValue i ? i.Value : null;
}
