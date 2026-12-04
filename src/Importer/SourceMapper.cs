using System.Globalization;

using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.Importer;

/// <summary>Pure mapping from the converted Graph shapes to our columns (docs/import.md section 5).</summary>
public static class SourceMapper
{
    public const int MaxName = 200;
    public const int MaxTitle = 500;

    public static string MapList(SourceList list, ICollection<string> errors)
    {
        ArgumentNullException.ThrowIfNull(list);
        ArgumentNullException.ThrowIfNull(errors);
        var name = list.DisplayName.Trim();
        if (name.Length == 0 || name.Length > MaxName)
        {
            errors.Add($"list {list.Id}: name must be 1 to {MaxName} characters");
        }

        return name;
    }

    public static MappedTask MapTask(SourceTask task, ICollection<string> errors)
    {
        ArgumentNullException.ThrowIfNull(task);
        ArgumentNullException.ThrowIfNull(errors);
        var title = task.Title.Trim();
        if (title.Length == 0 || title.Length > MaxTitle)
        {
            errors.Add($"task {task.Id}: title must be 1 to {MaxTitle} characters");
        }

        var completed = task.Status == "completed";
        DateTime? completedAt = null;
        if (completed)
        {
            if (task.CompletedDateTime is null)
            {
                errors.Add($"task {task.Id}: completed but has no completion time");
            }
            else
            {
                completedAt = ParseInstant(task.CompletedDateTime);
            }
        }

        return new MappedTask(
            title,
            task.Body.Length == 0 ? null : task.Body,
            task.DueDateTime is null ? null : ParseDueDate(task.DueDateTime),
            task.Importance == "high",
            completedAt,
            ParseInstant(task.CreatedDateTime),
            ParseInstant(task.LastModifiedDateTime));
    }

    public static MappedStep MapStep(SourceStep step, ICollection<string> errors)
    {
        ArgumentNullException.ThrowIfNull(step);
        ArgumentNullException.ThrowIfNull(errors);
        var title = step.DisplayName.Trim();
        if (title.Length == 0 || title.Length > MaxTitle)
        {
            errors.Add($"step {step.Id}: title must be 1 to {MaxTitle} characters");
        }

        DateTime? completedAt = null;
        if (step.IsChecked)
        {
            if (step.CheckedDateTime is null)
            {
                errors.Add($"step {step.Id}: checked but has no check time");
            }
            else
            {
                completedAt = ParseInstant(step.CheckedDateTime);
            }
        }

        var created = ParseInstant(step.CreatedDateTime);
        var updated = completedAt is { } c && c > created ? c : created;
        return new MappedStep(title, completedAt, created, updated);
    }

    /// <summary>
    /// The export stores a due date as local midnight expressed in UTC (for a zone west of UTC that is a
    /// morning hour on the same calendar day), so the UTC date part is the intended day. No time-zone
    /// conversion: converting would shift the date.
    /// </summary>
    public static DateOnly ParseDueDate(string dateTime) =>
        DateOnly.ParseExact(dateTime[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>
    /// True when a due time is in the second half of the UTC day. That would be local midnight east of UTC,
    /// where the UTC date part is the day before the intended one (reported, not fatal).
    /// </summary>
    public static bool IsUnexpectedDueTime(string dateTime) =>
        !(dateTime.Length >= 13 && int.Parse(dateTime[11..13], CultureInfo.InvariantCulture) < 12);

    /// <summary>Instants are stored with millisecond precision; the raw export keeps the full 100 ns.</summary>
    public static DateTime ParseInstant(string value)
    {
        var parsed = DateTime.Parse(
            value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal);
        return Truncate(parsed);
    }

    public static DateTime Truncate(DateTime value) =>
        new(value.Ticks - (value.Ticks % TimeSpan.TicksPerMillisecond), DateTimeKind.Utc);
}

public sealed record MappedTask(
    string Title,
    string? Notes,
    DateOnly? DueDate,
    bool Starred,
    DateTime? CompletedAt,
    DateTime CreatedAt,
    DateTime UpdatedAt);

public sealed record MappedStep(string Title, DateTime? CompletedAt, DateTime CreatedAt, DateTime UpdatedAt);
