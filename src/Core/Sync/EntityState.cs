using System.Collections.Immutable;

namespace YamStudio.Theseus.Core.Sync;

/// <summary>
/// The converged state of one entity: its field values, a clock per field (absent means never written), and a
/// "life" register that decides whether it is deleted. Immutable; <see cref="OpApplier"/> produces new values.
/// <c>CreatedAt</c> and <c>UpdatedAt</c> are derived from the clocks' wall time, so they converge too.
/// </summary>
public sealed record EntityState(
    EntityKind Kind,
    Guid Id,
    ImmutableDictionary<Field, FieldValue> Fields,
    ImmutableDictionary<Field, Hlc> Clocks,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    Hlc LifeClock,
    bool IsDeleted)
{
    public FieldValue Get(Field field) => Fields[field];

    public Hlc ClockOf(Field field) => Clocks.GetValueOrDefault(field);

    // Immutable dictionaries compare by reference, so equality is written out: tests and the sync layer
    // compare converged states.
    public bool Equals(EntityState? other) =>
        other is not null
        && Kind == other.Kind
        && Id == other.Id
        && CreatedAt == other.CreatedAt
        && UpdatedAt == other.UpdatedAt
        && LifeClock == other.LifeClock
        && IsDeleted == other.IsDeleted
        && SameEntries(Fields, other.Fields)
        && SameEntries(Clocks, other.Clocks);

    public override int GetHashCode() => HashCode.Combine(Kind, Id, UpdatedAt, LifeClock, IsDeleted, Fields.Count, Clocks.Count);

    private static bool SameEntries<TValue>(ImmutableDictionary<Field, TValue> left, ImmutableDictionary<Field, TValue> right)
    {
        if (left.Count != right.Count)
        {
            return false;
        }

        foreach (var (key, value) in left)
        {
            if (!right.TryGetValue(key, out var other) || !EqualityComparer<TValue>.Default.Equals(value, other))
            {
                return false;
            }
        }

        return true;
    }
}
