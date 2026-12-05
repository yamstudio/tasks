using System.Collections.Immutable;

namespace YamStudio.Theseus.Core.Sync;

public enum EntityKind
{
    List,
    Task,
    Step,
    Folder,
}

/// <summary>Every synced field. Which fields exist on which entity is decided by <see cref="FieldRules"/>.</summary>
public enum Field
{
    Name,
    ListId,
    Title,
    Notes,
    DueDate,
    Starred,
    CompletedAt,
    TaskId,
    FolderId,
    Rank,
}

public enum OpKind
{
    Create,
    Set,
    Delete,
}

/// <summary>A field value: a small closed set of types, so validation and serialization stay simple.</summary>
public abstract record FieldValue
{
    internal FieldValue()
    {
    }

    public static FieldValue Null { get; } = new NullValue();

    public static FieldValue Of(string value) => new TextValue(value);

    public static FieldValue Of(bool value) => new FlagValue(value);

    public static FieldValue Of(DateOnly value) => new DateValue(value);

    public static FieldValue Of(DateTime value) => new InstantValue(value);

    public static FieldValue Of(Guid value) => new IdValue(value);
}

public sealed record NullValue : FieldValue;

public sealed record TextValue(string Value) : FieldValue;

public sealed record FlagValue(bool Value) : FieldValue;

public sealed record DateValue(DateOnly Value) : FieldValue;

/// <summary>A UTC instant.</summary>
public sealed record InstantValue(DateTime Value) : FieldValue;

public sealed record IdValue(Guid Value) : FieldValue;

/// <summary>
/// A small, self-describing change (docs/sync.md section 2). <c>Create</c> carries <see cref="Values"/>,
/// <c>Set</c> carries one <see cref="Field"/> and <see cref="Value"/>, <c>Delete</c> carries neither.
/// </summary>
public sealed record Op(
    Guid OpId,
    Guid DeviceId,
    Hlc Clock,
    long BaseSeq,
    OpKind Kind,
    EntityKind Entity,
    Guid EntityId,
    Field? Field = null,
    FieldValue? Value = null,
    ImmutableDictionary<Field, FieldValue>? Values = null)
{
    public static Op Create(
        Guid opId, Guid deviceId, Hlc clock, long baseSeq, EntityKind entity, Guid entityId, ImmutableDictionary<Field, FieldValue> values) =>
        new(opId, deviceId, clock, baseSeq, OpKind.Create, entity, entityId, Values: values);

    public static Op Set(
        Guid opId, Guid deviceId, Hlc clock, long baseSeq, EntityKind entity, Guid entityId, Field field, FieldValue value) =>
        new(opId, deviceId, clock, baseSeq, OpKind.Set, entity, entityId, field, value);

    public static Op Delete(Guid opId, Guid deviceId, Hlc clock, long baseSeq, EntityKind entity, Guid entityId) =>
        new(opId, deviceId, clock, baseSeq, OpKind.Delete, entity, entityId);
}
