using System.Collections.Immutable;

namespace YamStudio.Theseus.Core.Sync;

public readonly record struct ApplyContext(long NowMillis, long MaxFutureDriftMillis = ApplyContext.DefaultMaxDriftMillis)
{
    public const long DefaultMaxDriftMillis = 24 * 60 * 60 * 1000;
}

public enum ApplyStatus
{
    /// <summary>The state changed.</summary>
    Applied,

    /// <summary>Valid, but nothing changed: a duplicate, or a write that lost to a newer clock.</summary>
    Unchanged,

    /// <summary>Not applied; see <see cref="ApplyResult.Reason"/>.</summary>
    Rejected,
}

public enum RejectReason
{
    None,
    InvalidOp,
    ClockFromFuture,
    UnknownEntity,
    KindMismatch,
    InvalidField,
    InvalidValue,
    MissingField,
}

public sealed record ApplyResult(
    ApplyStatus Status,
    EntityState? State,
    RejectReason Reason,
    string Detail,
    ImmutableHashSet<Field> ChangedFields)
{
    public static ApplyResult Reject(RejectReason reason, string detail) =>
        new(ApplyStatus.Rejected, null, reason, detail, ImmutableHashSet<Field>.Empty);
}

/// <summary>
/// Applies one operation to one entity's state under the conflict rules of docs/sync.md section 3. Pure and
/// deterministic. Per field the greater clock wins; whether the entity is deleted is decided by the greatest
/// clock among its create, set and delete operations (a later edit revives, an earlier one does not). Both
/// rules are a maximum over clocks, so applying the same operations in any order, with duplicates, converges.
/// Referential checks (does the parent exist) belong to the caller's foreign keys.
/// </summary>
public static class OpApplier
{
    public static ApplyResult Apply(EntityState? current, Op op, ApplyContext context)
    {
        ArgumentNullException.ThrowIfNull(op);

        var invalid = CheckEnvelope(op, context);
        if (invalid is not null)
        {
            return invalid;
        }

        if (current is not null && (current.Kind != op.Entity || current.Id != op.EntityId))
        {
            return ApplyResult.Reject(RejectReason.KindMismatch, "The state belongs to a different entity.");
        }

        ImmutableDictionary<Field, FieldValue> writes;
        switch (op.Kind)
        {
            case OpKind.Create:
                if (op.Field is not null || op.Value is not null)
                {
                    return ApplyResult.Reject(RejectReason.InvalidOp, "A create carries values, not a field.");
                }

                var created = NormalizeCreate(op);
                if (created.Rejection is not null)
                {
                    return created.Rejection;
                }

                writes = created.Values!;
                break;
            case OpKind.Set:
                if (current is null)
                {
                    return ApplyResult.Reject(RejectReason.UnknownEntity, "No such entity.");
                }

                var set = NormalizeSet(op);
                if (set.Rejection is not null)
                {
                    return set.Rejection;
                }

                writes = set.Values!;
                break;
            default:
                if (current is null)
                {
                    return ApplyResult.Reject(RejectReason.UnknownEntity, "No such entity.");
                }

                if (op.Field is not null || op.Value is not null || op.Values is not null)
                {
                    return ApplyResult.Reject(RejectReason.InvalidOp, "A delete carries no values.");
                }

                writes = ImmutableDictionary<Field, FieldValue>.Empty;
                break;
        }

        var wall = FromMillis(op.Clock.WallMillis);
        var state = current ?? NewState(op.Entity, op.EntityId, wall);
        var fields = state.Fields;
        var clocks = state.Clocks;
        var changed = ImmutableHashSet.CreateBuilder<Field>();
        foreach (var (field, value) in writes)
        {
            if (op.Clock > state.ClockOf(field))
            {
                if (fields[field] != value)
                {
                    changed.Add(field);
                }

                fields = fields.SetItem(field, value);
                clocks = clocks.SetItem(field, op.Clock);
            }
        }

        // The life register: the greatest clock among creates, sets and deletes decides.
        var lifeClock = state.LifeClock;
        var isDeleted = state.IsDeleted;
        if (op.Clock > lifeClock)
        {
            lifeClock = op.Clock;
            isDeleted = op.Kind == OpKind.Delete;
        }

        var next = state with
        {
            Fields = fields,
            Clocks = clocks,
            CreatedAt = op.Kind == OpKind.Create && wall < state.CreatedAt ? wall : state.CreatedAt,
            UpdatedAt = wall > state.UpdatedAt ? wall : state.UpdatedAt,
            LifeClock = lifeClock,
            IsDeleted = isDeleted,
        };

        var status = current is not null && next.Equals(current) ? ApplyStatus.Unchanged : ApplyStatus.Applied;
        return new ApplyResult(status, next, RejectReason.None, string.Empty, changed.ToImmutable());
    }

    private static ApplyResult? CheckEnvelope(Op op, ApplyContext context)
    {
        if (op.OpId == Guid.Empty || op.DeviceId == Guid.Empty || op.EntityId == Guid.Empty)
        {
            return ApplyResult.Reject(RejectReason.InvalidOp, "Operation, device and entity ids must be set.");
        }

        if (!Enum.IsDefined(op.Kind) || !Enum.IsDefined(op.Entity))
        {
            return ApplyResult.Reject(RejectReason.InvalidOp, "Unknown operation or entity kind.");
        }

        if (op.Clock.DeviceId != op.DeviceId || op.Clock.WallMillis <= 0 || op.Clock.Counter is < 0 or > Hlc.MaxCounter)
        {
            return ApplyResult.Reject(RejectReason.InvalidOp, "The clock is malformed or belongs to another device.");
        }

        if (op.Clock.WallMillis > context.NowMillis + context.MaxFutureDriftMillis)
        {
            return ApplyResult.Reject(RejectReason.ClockFromFuture, "The clock is too far in the future; check the device clock.");
        }

        return null;
    }

    private static (ImmutableDictionary<Field, FieldValue>? Values, ApplyResult? Rejection) NormalizeCreate(Op op)
    {
        if (op.Values is null)
        {
            return (null, ApplyResult.Reject(RejectReason.InvalidOp, "A create needs initial values."));
        }

        foreach (var required in FieldRules.RequiredOn(op.Entity))
        {
            if (!op.Values.ContainsKey(required))
            {
                return (null, ApplyResult.Reject(RejectReason.MissingField, $"{required} is required."));
            }
        }

        var normalized = ImmutableDictionary.CreateBuilder<Field, FieldValue>();
        foreach (var (field, value) in op.Values)
        {
            var rejection = Normalize(op.Entity, field, value, out var clean);
            if (rejection is not null)
            {
                return (null, rejection);
            }

            normalized[field] = clean;
        }

        return (normalized.ToImmutable(), null);
    }

    private static (ImmutableDictionary<Field, FieldValue>? Values, ApplyResult? Rejection) NormalizeSet(Op op)
    {
        if (op.Field is not { } field || op.Value is null || op.Values is not null)
        {
            return (null, ApplyResult.Reject(RejectReason.InvalidOp, "A set carries one field and one value."));
        }

        var rejection = Normalize(op.Entity, field, op.Value, out var clean);
        return rejection is not null
            ? (null, rejection)
            : (ImmutableDictionary<Field, FieldValue>.Empty.Add(field, clean), null);
    }

    private static ApplyResult? Normalize(EntityKind entity, Field field, FieldValue value, out FieldValue clean)
    {
        clean = value;
        if (!FieldRules.Has(entity, field))
        {
            return ApplyResult.Reject(RejectReason.InvalidField, $"{entity} has no field {field}.");
        }

        return FieldRules.TryNormalize(field, value, out clean, out var error)
            ? null
            : ApplyResult.Reject(RejectReason.InvalidValue, error);
    }

    private static EntityState NewState(EntityKind kind, Guid id, DateTime wall)
    {
        var fields = ImmutableDictionary.CreateBuilder<Field, FieldValue>();
        foreach (var field in FieldRules.FieldsOf(kind))
        {
            fields[field] = FieldRules.DefaultOf(field);
        }

        return new EntityState(
            kind, id, fields.ToImmutable(), ImmutableDictionary<Field, Hlc>.Empty, wall, wall, Hlc.Zero, IsDeleted: false);
    }

    private static DateTime FromMillis(long millis) => DateTimeOffset.FromUnixTimeMilliseconds(millis).UtcDateTime;
}
