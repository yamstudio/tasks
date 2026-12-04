using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.WebApi.Tests.Data;

/// <summary>
/// The cursor guarantee (docs/sync.md): a client that has read up to Seq N must never later receive a row
/// with a Seq below N. Writers here stall between taking their Seq and committing, which is exactly when
/// a plain SQL sequence would hand a reader a gap.
/// </summary>
public sealed class SeqConcurrencyTests : IClassFixture<TestDatabase>
{
    private const int Writers = 8;
    private const int SavesPerWriter = 20;

    private readonly TestDatabase database;

    public SeqConcurrencyTests(TestDatabase database) => this.database = database;

    [Fact]
    public async Task A_cursor_reader_sees_every_row_despite_stalled_concurrent_writers()
    {
        var ct = TestContext.Current.CancellationToken;
        var written = new System.Collections.Concurrent.ConcurrentBag<Guid>();
        using var stop = new CancellationTokenSource();

        var writerTasks = Enumerable.Range(0, Writers).Select(w => Task.Run(
            async () =>
            {
                var random = new Random(w);
                for (var i = 0; i < SavesPerWriter; i++)
                {
                    await using var db = database.CreateContext();
                    await using var transaction = await db.BeginSerializedWriteAsync(ct);
                    var list = SeqTests.NewList($"writer {w} item {i}");
                    db.Lists.Add(list);
                    await db.SaveChangesAsync(ct);
                    await Task.Delay(random.Next(0, 15), ct); // stall between taking Seq and committing
                    await transaction.CommitAsync(ct);
                    written.Add(list.Id);
                }
            },
            ct)).ToArray();

        var seen = new List<(Guid Id, long Seq)>();
        var cursor = 0L;
        var reader = Task.Run(
            async () =>
            {
                while (true)
                {
                    var finished = stop.IsCancellationRequested;
                    await using var db = database.CreateContext();
                    var rows = await db.Lists.AsNoTracking()
                        .Where(l => l.Seq > cursor)
                        .OrderBy(l => l.Seq)
                        .Select(l => new { l.Id, l.Seq })
                        .ToListAsync(ct);
                    foreach (var row in rows)
                    {
                        seen.Add((row.Id, row.Seq));
                    }

                    if (rows.Count > 0)
                    {
                        cursor = rows[^1].Seq; // the cursor is the highest Seq actually received
                    }

                    if (finished)
                    {
                        return;
                    }
                }
            },
            ct);

        await Task.WhenAll(writerTasks);
        await stop.CancelAsync(); // lets the reader do one last pass after the final commit
        await reader;

        Assert.Equal(Writers * SavesPerWriter, written.Count);
        Assert.Equal(written.Order(), seen.Select(s => s.Id).Order());
        Assert.Equal(seen.Count, seen.Select(s => s.Seq).Distinct().Count());
    }
}
