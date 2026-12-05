using System.Collections.Immutable;

using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

using YamStudio.Theseus.Core.Sync;
using YamStudio.Theseus.WebApi.Data;

using EntityState = YamStudio.Theseus.Core.Sync.EntityState;

namespace YamStudio.Theseus.WebApi.Api;

public enum WriteOutcome
{
    Ok,
    NotFound,
    ParentMissing,
    Rejected,
}

public sealed record WriteResult(WriteOutcome Outcome, SyncEntity? Row = null, RejectReason Reason = RejectReason.None, string Detail = "");

/// <summary>
/// Applies REST writes. A REST call carries no client clock, so the server stamps one: it comes from the persisted
/// server clock in <c>Meta</c> (never goes backwards), moved past the clocks already stored on the entity so an
/// edit always supersedes what it is editing. The change then goes through <see cref="OpApplier"/> like any
/// sync operation: one set of rules.
/// </summary>
public sealed class EntityWriter(TasksDbContext db, TimeProvider time)
{
    /// <summary>The device id that owns server-stamped clocks. Fixed, and not a real device.</summary>
    public static readonly Guid ServerDevice = Guid.Parse("5e47e000-0000-4000-8000-000000000001");

    public Task<WriteResult> CreateAsync(EntityKind kind, Guid id, ImmutableDictionary<Field, FieldValue> values, CancellationToken cancellationToken) =>
        RunAsync(kind, id, values, create: true, delete: false, cancellationToken);

    public Task<WriteResult> PatchAsync(EntityKind kind, Guid id, ImmutableDictionary<Field, FieldValue> changes, CancellationToken cancellationToken) =>
        RunAsync(kind, id, changes, create: false, delete: false, cancellationToken);

    public Task<WriteResult> DeleteAsync(EntityKind kind, Guid id, CancellationToken cancellationToken) =>
        RunAsync(kind, id, ImmutableDictionary<Field, FieldValue>.Empty, create: false, delete: true, cancellationToken);

    private Task<WriteResult> RunAsync(
        EntityKind kind, Guid id, ImmutableDictionary<Field, FieldValue> values, bool create, bool delete, CancellationToken cancellationToken) =>
        db.InSerializedWriteAsync((transaction, token) => RunOnceAsync(transaction, kind, id, values, create, delete, token), cancellationToken);

    private async Task<WriteResult> RunOnceAsync(
        IDbContextTransaction transaction, EntityKind kind, Guid id, ImmutableDictionary<Field, FieldValue> values, bool create, bool delete, CancellationToken cancellationToken)
    {
        var meta = await db.Meta.SingleAsync(cancellationToken); // read after the lock is held, so it is current

        SyncEntity? row = null;
        EntityState? current = null;
        if (!create)
        {
            row = await LoadAsync(kind, id, cancellationToken);
            if (row is null || row.DeletedAt is not null)
            {
                return new WriteResult(WriteOutcome.NotFound);
            }

            if (!delete && values.IsEmpty)
            {
                return new WriteResult(WriteOutcome.Ok, row); // an empty patch changes nothing: no clock, no write, no new Seq
            }

            current = RowMapper.ToState(row);
        }

        if (!delete && await CheckParentsAsync(kind, values, cancellationToken) is { } missing)
        {
            return new WriteResult(WriteOutcome.ParentMissing, Detail: missing);
        }

        var clock = NextClock(meta, current);
        var now = new ApplyContext(time.GetUtcNow().ToUnixTimeMilliseconds());
        var state = current;
        var ops = create
            ? [Op.Create(Guid.NewGuid(), ServerDevice, clock, 0, kind, id, values)]
            : delete
                ? [Op.Delete(Guid.NewGuid(), ServerDevice, clock, 0, kind, id)]
                : values.Select(v => Op.Set(Guid.NewGuid(), ServerDevice, clock, 0, kind, id, v.Key, v.Value)).ToArray();
        foreach (var op in ops)
        {
            var result = OpApplier.Apply(state, op, now);
            if (result.Status == ApplyStatus.Rejected)
            {
                return new WriteResult(WriteOutcome.Rejected, Reason: result.Reason, Detail: result.Detail);
            }

            state = result.State;
        }

        if (create)
        {
            row = RowMapper.NewRow(kind, id);
            db.Add(row);
        }

        RowMapper.Write(row!, state!);
        meta.ServerClock = clock.ToString();
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return new WriteResult(WriteOutcome.Ok, row);
    }

    private Hlc NextClock(Meta meta, EntityState? entity)
    {
        var last = Hlc.TryParse(meta.ServerClock, out var stored) ? stored : Hlc.Zero;
        if (entity is not null)
        {
            last = entity.Clocks.Values.Append(entity.LifeClock).Aggregate(last, Hlc.Max);
        }

        return Hlc.Send(last, time.GetUtcNow().ToUnixTimeMilliseconds(), ServerDevice);
    }

    private async Task<SyncEntity?> LoadAsync(EntityKind kind, Guid id, CancellationToken cancellationToken) => kind switch
    {
        EntityKind.Folder => await db.Folders.SingleOrDefaultAsync(x => x.Id == id, cancellationToken),
        EntityKind.List => await db.Lists.SingleOrDefaultAsync(x => x.Id == id, cancellationToken),
        EntityKind.Task => await db.Tasks.SingleOrDefaultAsync(x => x.Id == id, cancellationToken),
        _ => await db.Steps.SingleOrDefaultAsync(x => x.Id == id, cancellationToken),
    };

    /// <summary>The parents a write points at must exist and be alive (the Core cannot know; it has no database).</summary>
    private async Task<string?> CheckParentsAsync(EntityKind kind, ImmutableDictionary<Field, FieldValue> values, CancellationToken cancellationToken)
    {
        if (kind == EntityKind.List && values.TryGetValue(Field.FolderId, out var folder) && folder is IdValue folderId
            && !await db.Folders.AnyAsync(f => f.Id == folderId.Value && f.DeletedAt == null, cancellationToken))
        {
            return "The folder does not exist.";
        }

        if (kind == EntityKind.Task && values.TryGetValue(Field.ListId, out var list) && list is IdValue listId
            && !await db.Lists.AnyAsync(l => l.Id == listId.Value && l.DeletedAt == null, cancellationToken))
        {
            return "The list does not exist.";
        }

        if (kind == EntityKind.Step && values.TryGetValue(Field.TaskId, out var task) && task is IdValue taskId
            && !await db.Tasks.AnyAsync(t => t.Id == taskId.Value && t.DeletedAt == null && t.List!.DeletedAt == null, cancellationToken))
        {
            return "The task does not exist.";
        }

        return null;
    }
}
