using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.WebApi.Tests.Data;

public sealed class StepTests : IClassFixture<TestDatabase>
{
    private static readonly DateTime Now = new(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc);

    private readonly TestDatabase database;

    public StepTests(TestDatabase database) => this.database = database;

    [Fact]
    public async Task Steps_hang_off_a_task_get_a_Seq_and_keep_their_completion_time()
    {
        var ct = TestContext.Current.CancellationToken;
        var list = SeqTests.NewList("Trip");
        var task = SeqTests.NewTask(list.Id, "Pack");
        var step = new TaskStep { Id = Guid.NewGuid(), TaskId = task.Id, Title = "Charger", CreatedAt = Now, UpdatedAt = Now, CompletedAt = Now };
        await using (var db = database.CreateContext())
        {
            db.AddRange(list, task, step);
            await db.SaveChangesAsync(ct);
        }

        await using var read = database.CreateContext();
        var loaded = await read.Steps.SingleAsync(s => s.Id == step.Id, ct);

        Assert.True(loaded.Seq > 0);
        Assert.Equal(task.Id, loaded.TaskId);
        Assert.Equal(Now, loaded.CompletedAt);
    }

    [Fact]
    public async Task A_step_needs_an_existing_task()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var db = database.CreateContext();
        db.Steps.Add(new TaskStep { Id = Guid.NewGuid(), TaskId = Guid.NewGuid(), Title = "Orphan", CreatedAt = Now, UpdatedAt = Now });

        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync(ct));
    }
}
