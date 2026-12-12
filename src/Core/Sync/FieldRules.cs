using System.Collections.Immutable;

namespace YamStudio.Theseus.Core.Sync;

/// <summary>
/// Which fields each entity has, which are required on create, their defaults, and the validation and
/// normalization of values. One place, so the client and the server cannot disagree (docs/design.md section 5).
/// </summary>
public static class FieldRules
{
    public const int MaxName = 200;
    public const int MaxTitle = 500;

    /// <summary>Longest sort key. Clients rebalance long before this (UI <c>rank.ts</c> keeps keys short).</summary>
    public const int MaxRank = 64;

    private static readonly ImmutableDictionary<EntityKind, ImmutableArray<Field>> Fields =
        new Dictionary<EntityKind, ImmutableArray<Field>>
        {
            [EntityKind.List] = [Field.Name, Field.FolderId, Field.Rank],
            [EntityKind.Task] = [Field.ListId, Field.Title, Field.Notes, Field.DueDate, Field.Starred, Field.CompletedAt, Field.Rank],
            [EntityKind.Step] = [Field.TaskId, Field.Title, Field.CompletedAt],
            [EntityKind.Folder] = [Field.Name, Field.Rank],
        }.ToImmutableDictionary();

    private static readonly ImmutableDictionary<EntityKind, ImmutableArray<Field>> Required =
        new Dictionary<EntityKind, ImmutableArray<Field>>
        {
            [EntityKind.List] = [Field.Name],
            [EntityKind.Task] = [Field.ListId, Field.Title],
            [EntityKind.Step] = [Field.TaskId, Field.Title],
            [EntityKind.Folder] = [Field.Name],
        }.ToImmutableDictionary();

    public static ImmutableArray<Field> FieldsOf(EntityKind kind) => Fields[kind];

    public static ImmutableArray<Field> RequiredOn(EntityKind kind) => Required[kind];

    public static bool Has(EntityKind kind, Field field) => Fields[kind].Contains(field);

    /// <summary>The value an optional field has before anything sets it.</summary>
    public static FieldValue DefaultOf(Field field) => field switch
    {
        Field.Starred => FieldValue.Of(false),
        _ => FieldValue.Null,
    };

    /// <summary>
    /// Checks <paramref name="value"/> for <paramref name="field"/> and returns its normalized form: text is trimmed
    /// (titles and names), empty notes become null, instants are cut to millisecond precision.
    /// </summary>
    public static bool TryNormalize(Field field, FieldValue value, out FieldValue normalized, out string error)
    {
        ArgumentNullException.ThrowIfNull(value);
        normalized = value;
        error = string.Empty;
        switch (field)
        {
            case Field.Name:
                return Trimmed(value, MaxName, field, out normalized, out error);
            case Field.Title:
                return Trimmed(value, MaxTitle, field, out normalized, out error);
            case Field.Notes:
                if (value is NullValue)
                {
                    return true;
                }

                if (value is TextValue notes)
                {
                    normalized = notes.Value.Length == 0 ? FieldValue.Null : notes;
                    return true;
                }

                error = "Notes must be text or null.";
                return false;
            case Field.DueDate:
                if (value is DateValue or NullValue)
                {
                    return true;
                }

                error = "DueDate must be a date or null.";
                return false;
            case Field.Starred:
                if (value is FlagValue)
                {
                    return true;
                }

                error = "Starred must be true or false.";
                return false;
            case Field.CompletedAt:
                if (value is NullValue)
                {
                    return true;
                }

                if (value is InstantValue instant && instant.Value.Kind == DateTimeKind.Utc)
                {
                    var ticks = instant.Value.Ticks - (instant.Value.Ticks % TimeSpan.TicksPerMillisecond);
                    normalized = FieldValue.Of(new DateTime(ticks, DateTimeKind.Utc));
                    return true;
                }

                error = "CompletedAt must be a UTC instant or null.";
                return false;
            case Field.FolderId:
                if (value is NullValue || (value is IdValue folder && folder.Value != Guid.Empty))
                {
                    return true;
                }

                error = "FolderId must be a non-empty id or null.";
                return false;
            case Field.Rank:
                if (value is NullValue || (value is TextValue rank && IsRank(rank.Value)))
                {
                    return true;
                }

                error = $"Rank must be null or 1 to {MaxRank} letters and digits.";
                return false;
            case Field.ListId:
            case Field.TaskId:
                if (value is IdValue id && id.Value != Guid.Empty)
                {
                    return true;
                }

                error = $"{field} must be a non-empty id.";
                return false;
            default:
                error = $"Unknown field {field}.";
                return false;
        }
    }

    /// <summary>A sort key: compared as plain text, so only ASCII letters and digits, never padded or trimmed.</summary>
    private static bool IsRank(string text) =>
        text.Length is >= 1 and <= MaxRank && text.All(char.IsAsciiLetterOrDigit);

    private static bool Trimmed(FieldValue value, int max, Field field, out FieldValue normalized, out string error)
    {
        normalized = value;
        error = string.Empty;
        if (value is not TextValue text)
        {
            error = $"{field} must be text.";
            return false;
        }

        var trimmed = text.Value.Trim();
        if (trimmed.Length == 0 || trimmed.Length > max)
        {
            error = $"{field} must be 1 to {max} characters.";
            return false;
        }

        normalized = FieldValue.Of(trimmed);
        return true;
    }
}
