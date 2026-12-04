using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.Importer;

public sealed record ImportSummary(int Created, int Updated, int Skipped, IReadOnlyList<string> Warnings);

public sealed class ImportException(string message, IReadOnlyList<string> details) : Exception(message)
{
    public IReadOnlyList<string> Details { get; } = details;
}

/// <summary>
/// Writes a converted export into the database through <see cref="TasksDbContext"/> (so every row gets its Seq)
/// in one transaction: either everything is imported or nothing is. Idempotent through ImportMap: a source
/// item already imported is skipped, or updated only when the source is newer than the stored row. Lists are
/// created only (they carry no modification time). docs/import.md sections 5 and 6.
/// </summary>
public static class ImportRunner
{
    private const string ListKind = "list";
    private const string TaskKind = "task";
    private const string StepKind = "step";

    public static async Task<ImportSummary> RunAsync(
        TasksDbContext db,
        ConvertedExport export,
        DateTime importedAt,
        bool dryRun,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(export);

        if (export.Lists.Any(l => l.WellknownListName == "flaggedEmails"))
        {
            throw new ImportException("The file still contains the Flagged Emails list; convert it again.", []);
        }

        await using var transaction = await db.BeginSerializedWriteAsync(cancellationToken);

        var errors = new List<string>();
        var warnings = new List<string>();
        var map = await db.ImportMaps.ToDictionaryAsync(m => (m.Kind, m.SourceId), m => m.EntityId, cancellationToken);
        var lists = await db.Lists.ToDictionaryAsync(l => l.Id, cancellationToken);
        var tasks = await db.Tasks.ToDictionaryAsync(t => t.Id, cancellationToken);
        var steps = await db.Steps.ToDictionaryAsync(s => s.Id, cancellationToken);
        int created = 0, updated = 0, skipped = 0;

        Guid Register(string kind, string sourceId)
        {
            var id = Guid.NewGuid();
            map[(kind, sourceId)] = id;
            db.ImportMaps.Add(new ImportMap { Kind = kind, SourceId = sourceId, EntityId = id });
            return id;
        }

        var listIds = new Dictionary<string, Guid>();
        foreach (var source in export.Lists)
        {
            var name = SourceMapper.MapList(source, errors);
            if (map.TryGetValue((ListKind, source.Id), out var existing))
            {
                listIds[source.Id] = existing;
                skipped++;
                continue;
            }

            var id = Register(ListKind, source.Id);
            listIds[source.Id] = id;
            db.Lists.Add(new TaskList { Id = id, Name = name, CreatedAt = importedAt, UpdatedAt = importedAt });
            created++;
        }

        var dueTimeWarnings = 0;
        foreach (var source in export.Tasks)
        {
            var mapped = SourceMapper.MapTask(source, errors);
            if (source.DueDateTime is not null && SourceMapper.IsUnexpectedDueTime(source.DueDateTime))
            {
                dueTimeWarnings++;
            }

            if (!listIds.TryGetValue(source.ListId, out var listId))
            {
                errors.Add($"task {source.Id}: its list is not in the file");
                continue;
            }

            Guid taskId;
            if (map.TryGetValue((TaskKind, source.Id), out taskId))
            {
                var row = tasks[taskId];
                if (mapped.UpdatedAt > row.UpdatedAt)
                {
                    Apply(row, mapped);
                    updated++;
                }
                else
                {
                    skipped++;
                }
            }
            else
            {
                taskId = Register(TaskKind, source.Id);
                var row = new TaskItem { Id = taskId, ListId = listId, CreatedAt = mapped.CreatedAt };
                Apply(row, mapped);
                db.Tasks.Add(row);
                created++;
            }

            foreach (var sourceStep in source.Steps)
            {
                var step = SourceMapper.MapStep(sourceStep, errors);
                if (map.TryGetValue((StepKind, sourceStep.Id), out var stepId))
                {
                    var row = steps[stepId];
                    if (step.UpdatedAt > row.UpdatedAt)
                    {
                        row.Title = step.Title;
                        row.CompletedAt = step.CompletedAt;
                        row.UpdatedAt = step.UpdatedAt;
                        updated++;
                    }
                    else
                    {
                        skipped++;
                    }
                }
                else
                {
                    var newId = Register(StepKind, sourceStep.Id);
                    db.Steps.Add(new TaskStep
                    {
                        Id = newId,
                        TaskId = taskId,
                        Title = step.Title,
                        CompletedAt = step.CompletedAt,
                        CreatedAt = step.CreatedAt,
                        UpdatedAt = step.UpdatedAt,
                    });
                    created++;
                }
            }
        }

        if (errors.Count > 0)
        {
            throw new ImportException($"{errors.Count} problem(s) in the file; nothing was written.", errors);
        }

        if (dueTimeWarnings > 0)
        {
            warnings.Add($"{dueTimeWarnings} due date(s) have a time in the second half of the UTC day; the UTC date was used, check them.");
        }

        if (dryRun)
        {
            return new ImportSummary(created, updated, skipped, warnings); // disposing rolls back; nothing was saved
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return new ImportSummary(created, updated, skipped, warnings);
    }

    /// <summary>
    /// Re-reads the database and compares every imported row with what the source maps to. Returns problems
    /// by kind and position only (never content), so the output is safe to look at and to paste.
    /// </summary>
    public static async Task<IReadOnlyList<string>> VerifyAsync(
        TasksDbContext db, ConvertedExport export, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(export);
        var problems = new List<string>();
        var ignored = new List<string>();
        var map = await db.ImportMaps.AsNoTracking()
            .ToDictionaryAsync(m => (m.Kind, m.SourceId), m => m.EntityId, cancellationToken);
        var lists = await db.Lists.AsNoTracking().ToDictionaryAsync(l => l.Id, cancellationToken);
        var tasks = await db.Tasks.AsNoTracking().ToDictionaryAsync(t => t.Id, cancellationToken);
        var steps = await db.Steps.AsNoTracking().ToDictionaryAsync(s => s.Id, cancellationToken);

        for (var i = 0; i < export.Lists.Count; i++)
        {
            var source = export.Lists[i];
            if (!map.TryGetValue((ListKind, source.Id), out var id) || !lists.TryGetValue(id, out var row))
            {
                problems.Add($"list #{i}: missing");
                continue;
            }

            Compare(problems, $"list #{i}", "name", row.Name, SourceMapper.MapList(source, ignored));
        }

        for (var i = 0; i < export.Tasks.Count; i++)
        {
            var source = export.Tasks[i];
            if (!map.TryGetValue((TaskKind, source.Id), out var id) || !tasks.TryGetValue(id, out var row))
            {
                problems.Add($"task #{i}: missing");
                continue;
            }

            var want = SourceMapper.MapTask(source, ignored);
            var at = $"task #{i}";
            Compare(problems, at, "list", row.ListId, map[(ListKind, source.ListId)]);
            Compare(problems, at, "title", row.Title, want.Title);
            Compare(problems, at, "notes", row.Notes, want.Notes);
            Compare(problems, at, "due", row.DueDate, want.DueDate);
            Compare(problems, at, "starred", row.Starred, want.Starred);
            Compare(problems, at, "completedAt", row.CompletedAt, want.CompletedAt);
            Compare(problems, at, "createdAt", row.CreatedAt, want.CreatedAt);
            Compare(problems, at, "updatedAt", row.UpdatedAt, want.UpdatedAt);
            Compare(problems, at, "deletedAt", row.DeletedAt, null);
            if (row.Seq <= 0)
            {
                problems.Add($"{at}: no Seq");
            }

            for (var j = 0; j < source.Steps.Count; j++)
            {
                var sourceStep = source.Steps[j];
                var stepAt = $"task #{i} step #{j}";
                if (!map.TryGetValue((StepKind, sourceStep.Id), out var stepId) || !steps.TryGetValue(stepId, out var stepRow))
                {
                    problems.Add($"{stepAt}: missing");
                    continue;
                }

                var wantStep = SourceMapper.MapStep(sourceStep, ignored);
                Compare(problems, stepAt, "task", stepRow.TaskId, id);
                Compare(problems, stepAt, "title", stepRow.Title, wantStep.Title);
                Compare(problems, stepAt, "completedAt", stepRow.CompletedAt, wantStep.CompletedAt);
                Compare(problems, stepAt, "createdAt", stepRow.CreatedAt, wantStep.CreatedAt);
            }
        }

        var meta = await db.Meta.AsNoTracking().SingleAsync(cancellationToken);
        var maxSeq = new[]
        {
            lists.Values.Select(x => x.Seq).DefaultIfEmpty().Max(),
            tasks.Values.Select(x => x.Seq).DefaultIfEmpty().Max(),
            steps.Values.Select(x => x.Seq).DefaultIfEmpty().Max(),
        }.Max();
        if (maxSeq > meta.Seq)
        {
            problems.Add("a row has a Seq above the counter");
        }

        return problems;
    }

    private static void Apply(TaskItem row, MappedTask mapped)
    {
        row.Title = mapped.Title;
        row.Notes = mapped.Notes;
        row.DueDate = mapped.DueDate;
        row.Starred = mapped.Starred;
        row.CompletedAt = mapped.CompletedAt;
        row.UpdatedAt = mapped.UpdatedAt;
    }

    private static void Compare<T>(List<string> problems, string at, string field, T actual, T expected)
    {
        if (!EqualityComparer<T>.Default.Equals(actual, expected))
        {
            problems.Add($"{at}: {field} differs");
        }
    }
}
