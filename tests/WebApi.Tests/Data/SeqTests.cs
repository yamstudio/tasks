using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.WebApi.Tests.Data;

public sealed class SeqTests : IClassFixture<TestDatabase>
{
    private static readonly DateTime Now = new(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc);

    private readonly TestDatabase database;

    public SeqTests(TestDatabase database) => this.database = database;

    [Fact]
    public async Task Migrations_seed_the_counter()
    {
        await using var db = database.CreateContext();

        var meta = await db.Meta.SingleAsync(TestContext.Current.CancellationToken);
        Assert.Equal(1, meta.Id);
    }

    [Fact]
    public async Task Applying_the_migrations_again_changes_nothing()
    {
        await using var db = database.CreateContext();
        var before = await db.Database.GetAppliedMigrationsAsync(TestContext.Current.CancellationToken);

        await db.Database.MigrateAsync(TestContext.Current.CancellationToken);

        Assert.Empty(await db.Database.GetPendingMigrationsAsync(TestContext.Current.CancellationToken));
        Assert.Equal(before, await db.Database.GetAppliedMigrationsAsync(TestContext.Current.CancellationToken));
        Assert.Equal(1, await db.Meta.CountAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Every_write_gets_a_new_increasing_Seq_and_the_counter_follows()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var db = database.CreateContext();
        var before = (await db.Meta.SingleAsync(ct)).Seq;

        var list = NewList("Groceries");
        var task = NewTask(list.Id, "Buy oat milk");
        db.AddRange(list, task);
        await db.SaveChangesAsync(ct);

        Assert.Equal([before + 1, before + 2], new[] { list.Seq, task.Seq }.Order());

        task.Starred = true;
        await db.SaveChangesAsync(ct);
        Assert.Equal(before + 3, task.Seq);

        task.DeletedAt = Now;
        await db.SaveChangesAsync(ct);
        Assert.Equal(before + 4, task.Seq);

        Assert.Equal(before + 4, await CounterAsync());
    }

    [Fact]
    public async Task A_save_with_nothing_to_stamp_leaves_the_counter_alone()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var db = database.CreateContext();
        var before = await CounterAsync();

        db.AppliedOps.Add(new AppliedOp { OpId = Guid.NewGuid(), DeviceId = Guid.NewGuid(), AppliedAt = Now });
        await db.SaveChangesAsync(ct);

        Assert.Equal(before, await CounterAsync());
    }

    [Fact]
    public async Task A_failed_save_rolls_back_the_counter_too()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var db = database.CreateContext();
        var before = await CounterAsync();

        db.Tasks.Add(NewTask(Guid.NewGuid(), "Orphan")); // no such list: foreign key violation
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync(ct));

        Assert.Equal(before, await CounterAsync());
    }

    [Fact]
    public async Task Dates_round_trip_as_UTC_and_due_dates_have_no_time()
    {
        var ct = TestContext.Current.CancellationToken;
        var list = NewList("Errands");
        var task = NewTask(list.Id, "Renew passport");
        task.DueDate = new DateOnly(2027, 1, 15);
        task.CompletedAt = Now;
        await using (var db = database.CreateContext())
        {
            db.AddRange(list, task);
            await db.SaveChangesAsync(ct);
        }

        await using var read = database.CreateContext();
        var loaded = await read.Tasks.SingleAsync(t => t.Id == task.Id, ct);

        Assert.Equal(new DateOnly(2027, 1, 15), loaded.DueDate);
        Assert.Equal(Now, loaded.CreatedAt);
        Assert.Equal(DateTimeKind.Utc, loaded.CreatedAt.Kind);
        Assert.Equal(Now, loaded.CompletedAt);
    }

    [Fact]
    public async Task Clocks_must_be_json()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var db = database.CreateContext();
        var list = NewList("Bad clocks");
        list.Clocks = "not json";
        db.Lists.Add(list);

        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync(ct));
    }

    internal static TaskList NewList(string name) =>
        new() { Id = Guid.NewGuid(), Name = name, CreatedAt = Now, UpdatedAt = Now };

    internal static TaskItem NewTask(Guid listId, string title) =>
        new() { Id = Guid.NewGuid(), ListId = listId, Title = title, CreatedAt = Now, UpdatedAt = Now };

    private async Task<long> CounterAsync()
    {
        await using var db = database.CreateContext();
        return (await db.Meta.AsNoTracking().SingleAsync(TestContext.Current.CancellationToken)).Seq;
    }
}
