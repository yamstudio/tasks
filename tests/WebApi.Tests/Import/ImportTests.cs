using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.Importer;
using YamStudio.Theseus.WebApi.Data;
using YamStudio.Theseus.WebApi.Tests.Data;

namespace YamStudio.Theseus.WebApi.Tests.Import;

public sealed class ImportTests : IClassFixture<TestDatabase>
{
    private static readonly DateTime ImportedAt = new(2026, 12, 4, 10, 0, 0, DateTimeKind.Utc);

    private readonly TestDatabase database;

    public ImportTests(TestDatabase database) => this.database = database;

    private static ConvertedExport Sample(string suffix = "") => new(
        "20260101T000000Z",
        [
            new SourceList("list-a" + suffix, "Errands", null),
            new SourceList("list-b" + suffix, "Reading", "defaultList"),
        ],
        [
            new SourceTask(
                "task-1" + suffix, "list-a" + suffix, "  Renew library card" + suffix + "  ", "Bring ID", "high", "notStarted",
                "2027-01-15T10:00:00.0000000", null, "2025-03-01T12:30:45.1234567Z", "2025-03-02T09:00:00.0000000Z", []),
            new SourceTask(
                "task-2" + suffix, "list-a" + suffix, "Post parcel" + suffix, string.Empty, "normal", "completed",
                null, "2025-04-01T00:00:00.0000000", "2025-03-01T12:30:45.1234567Z", "2025-04-01T00:00:00.0000000Z", []),
            new SourceTask(
                "task-3" + suffix, "list-b" + suffix, "Plan picnic" + suffix, string.Empty, "normal", "notStarted",
                "2027-07-01T04:00:00.0000000", null, "2025-05-05T05:05:05.0000000Z", "2025-05-05T05:05:05.0000000Z",
                [
                    new SourceStep("step-1" + suffix, "Pick a date", true, "2025-05-05T05:06:00.0000000Z", "2025-05-06T08:00:00.0000000Z"),
                    new SourceStep("step-2" + suffix, "Buy bread", false, "2025-05-05T05:07:00.0000000Z", null),
                ]),
        ]);

    private static SourceTask Task(string id, string listId, string title) => new(
        id, listId, title, string.Empty, "normal", "notStarted", null, null,
        "2025-01-01T00:00:00.0000000Z", "2025-01-01T00:00:00.0000000Z", []);

    [Fact]
    public void Mapping_follows_the_documented_rules()
    {
        var errors = new List<string>();
        var export = Sample();

        var first = SourceMapper.MapTask(export.Tasks[0], errors);
        var second = SourceMapper.MapTask(export.Tasks[1], errors);

        Assert.Empty(errors);
        Assert.Equal("Renew library card", first.Title);
        Assert.Equal("Bring ID", first.Notes);
        Assert.Equal(new DateOnly(2027, 1, 15), first.DueDate); // UTC date part; no time-zone shift
        Assert.True(first.Starred);
        Assert.Null(first.CompletedAt);
        Assert.Equal(new DateTime(2025, 3, 1, 12, 30, 45, 123, DateTimeKind.Utc), first.CreatedAt); // truncated to ms
        Assert.Null(second.Notes);
        Assert.False(second.Starred);
        Assert.Equal(new DateTime(2025, 4, 1, 0, 0, 0, DateTimeKind.Utc), second.CompletedAt);
    }

    [Theory]
    [InlineData("2027-01-15T10:00:00.0000000", false)]
    [InlineData("2027-01-15T00:00:00.0000000", false)]
    [InlineData("2027-01-15T13:00:00.0000000", true)]
    public void Due_times_in_the_second_half_of_the_UTC_day_are_flagged(string dueDateTime, bool unexpected)
    {
        Assert.Equal(unexpected, SourceMapper.IsUnexpectedDueTime(dueDateTime));
    }

    [Fact]
    public async Task Imports_everything_with_Seq_and_verifies_against_the_file()
    {
        var ct = TestContext.Current.CancellationToken;
        var export = Sample("-import");
        await using var db = database.CreateContext();

        var summary = await ImportRunner.RunAsync(db, export, ImportedAt, dryRun: false, ct);

        Assert.Equal(2 + 3 + 2, summary.Created);
        await using var verify = database.CreateContext();
        Assert.Empty(await ImportRunner.VerifyAsync(verify, export, ct));
        var seqs = await verify.Tasks.Where(t => t.Title == "Plan picnic-import").Select(t => t.Seq).ToListAsync(ct);
        Assert.All(seqs, s => Assert.True(s > 0));
    }

    [Fact]
    public async Task Running_twice_changes_nothing_the_second_time()
    {
        var ct = TestContext.Current.CancellationToken;
        var export = Sample("-twice");
        await using (var db = database.CreateContext())
        {
            await ImportRunner.RunAsync(db, export, ImportedAt, dryRun: false, ct);
        }

        await using var again = database.CreateContext();
        var counterBefore = (await again.Meta.AsNoTracking().SingleAsync(ct)).Seq;
        var summary = await ImportRunner.RunAsync(again, export, ImportedAt, dryRun: false, ct);

        Assert.Equal(0, summary.Created);
        Assert.Equal(0, summary.Updated);
        Assert.Equal(7, summary.Skipped);
        await using var check = database.CreateContext();
        Assert.Equal(counterBefore, (await check.Meta.AsNoTracking().SingleAsync(ct)).Seq);
    }

    [Fact]
    public async Task A_newer_source_updates_but_a_newer_app_edit_is_kept()
    {
        var ct = TestContext.Current.CancellationToken;
        var export = Sample("-update");
        await using (var db = database.CreateContext())
        {
            await ImportRunner.RunAsync(db, export, ImportedAt, dryRun: false, ct);
        }

        // The app edits task 2 after the export; the source then changes task 1 (newer) and task 2 (older than the app edit).
        await using (var db = database.CreateContext())
        {
            var edited = await db.Tasks.SingleAsync(t => t.Title == "Post parcel-update", ct);
            edited.Title = "Post two parcels";
            edited.UpdatedAt = new DateTime(2026, 6, 1, 0, 0, 0, DateTimeKind.Utc);
            await db.SaveChangesAsync(ct);
        }

        var changed = export with
        {
            Tasks =
            [
                export.Tasks[0] with { Title = "Renew library card today", LastModifiedDateTime = "2025-09-09T09:09:09.0000000Z" },
                export.Tasks[1] with { Title = "Post parcel (source)", LastModifiedDateTime = "2025-04-02T00:00:00.0000000Z" },
                export.Tasks[2],
            ],
        };
        await using (var db = database.CreateContext())
        {
            var summary = await ImportRunner.RunAsync(db, changed, ImportedAt, dryRun: false, ct);
            Assert.Equal(1, summary.Updated);
        }

        await using var read = database.CreateContext();
        Assert.True(await read.Tasks.AnyAsync(t => t.Title == "Renew library card today", ct));
        Assert.True(await read.Tasks.AnyAsync(t => t.Title == "Post two parcels", ct));
    }

    [Fact]
    public async Task Source_ids_that_differ_only_by_case_are_different_items()
    {
        var ct = TestContext.Current.CancellationToken;
        var export = new ConvertedExport(
            "20260101T000000Z",
            [new SourceList("CaseList-Ab", "Upper", null), new SourceList("CaseList-aB", "Lower", null)],
            [
                Task("CaseTask-Ab", "CaseList-Ab", "First"),
                Task("CaseTask-aB", "CaseList-aB", "Second"),
            ]);
        await using var db = database.CreateContext();

        var summary = await ImportRunner.RunAsync(db, export, ImportedAt, dryRun: false, ct);

        Assert.Equal(4, summary.Created);
        await using var verify = database.CreateContext();
        Assert.Empty(await ImportRunner.VerifyAsync(verify, export, ct));
    }

    [Fact]
    public async Task A_dry_run_writes_nothing()
    {
        var ct = TestContext.Current.CancellationToken;
        var export = Sample("-dry");
        await using var db = database.CreateContext();

        var summary = await ImportRunner.RunAsync(db, export, ImportedAt, dryRun: true, ct);

        Assert.Equal(7, summary.Created);
        await using var check = database.CreateContext();
        Assert.False(await check.ImportMaps.AnyAsync(m => m.SourceId.EndsWith("-dry"), ct));
    }

    [Fact]
    public async Task A_bad_row_stops_everything_before_any_write()
    {
        var ct = TestContext.Current.CancellationToken;
        var export = Sample("-bad");
        export = export with { Tasks = [.. export.Tasks, export.Tasks[0] with { Id = "task-empty-bad", Title = "   " }] };
        await using var db = database.CreateContext();

        var error = await Assert.ThrowsAsync<ImportException>(
            () => ImportRunner.RunAsync(db, export, ImportedAt, dryRun: false, ct));

        Assert.Contains("nothing was written", error.Message, StringComparison.Ordinal);
        await using var check = database.CreateContext();
        Assert.False(await check.ImportMaps.AnyAsync(m => m.SourceId.EndsWith("-bad"), ct));
    }

    [Fact]
    public async Task A_file_with_the_flagged_emails_list_is_refused()
    {
        var ct = TestContext.Current.CancellationToken;
        var export = Sample("-flag") with { Lists = [new SourceList("flag-list", "Flagged Emails", "flaggedEmails")] };
        await using var db = database.CreateContext();

        await Assert.ThrowsAsync<ImportException>(() => ImportRunner.RunAsync(db, export, ImportedAt, dryRun: false, ct));
    }

    [Fact]
    public async Task Verify_reports_a_row_that_no_longer_matches_the_file()
    {
        var ct = TestContext.Current.CancellationToken;
        var export = Sample("-tamper");
        await using (var db = database.CreateContext())
        {
            await ImportRunner.RunAsync(db, export, ImportedAt, dryRun: false, ct);
            var row = await db.Tasks.SingleAsync(t => t.Title == "Plan picnic-tamper", ct);
            row.Starred = true;
            await db.SaveChangesAsync(ct);
        }

        await using var verify = database.CreateContext();
        var problems = await ImportRunner.VerifyAsync(verify, export, ct);

        Assert.Contains("task #2: starred differs", problems);
    }
}
