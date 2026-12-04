namespace YamStudio.Theseus.Importer;

/// <summary>The flat file written by scripts/convert-export.zsh. Graph field names are kept.</summary>
public sealed record ConvertedExport(
    string Export,
    IReadOnlyList<SourceList> Lists,
    IReadOnlyList<SourceTask> Tasks);

public sealed record SourceList(string Id, string DisplayName, string? WellknownListName);

public sealed record SourceTask(
    string Id,
    string ListId,
    string Title,
    string Body,
    string Importance,
    string Status,
    string? DueDateTime,
    string? CompletedDateTime,
    string CreatedDateTime,
    string LastModifiedDateTime,
    IReadOnlyList<SourceStep> Steps);

public sealed record SourceStep(
    string Id,
    string DisplayName,
    bool IsChecked,
    string CreatedDateTime,
    string? CheckedDateTime);
