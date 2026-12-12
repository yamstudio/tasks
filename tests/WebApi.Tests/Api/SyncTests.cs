using System.Collections.Immutable;
using System.Net;
using System.Text;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

using YamStudio.Theseus.Core.Sync;
using YamStudio.Theseus.WebApi.Api;
using YamStudio.Theseus.WebApi.Data;
using YamStudio.Theseus.WebApi.Tests.Data;

namespace YamStudio.Theseus.WebApi.Tests.Api;

public sealed class SyncTests : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private static readonly Guid Phone = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");
    private static readonly Guid Desktop = Guid.Parse("bbbbbbbb-0000-0000-0000-000000000002");

    private readonly WebApplicationFactory<Program> factory;
    private HttpClient client = null!;

    public SyncTests(TestDatabase database) =>
        factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString));

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public ValueTask InitializeAsync()
    {
        client = factory.CreateClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        client.Dispose();
        await factory.DisposeAsync();
    }

    // Tests share one database, so every operation needs an id no other test used.
    private static Guid NextOpId() => Guid.NewGuid();

    private static Hlc At(Guid device, long wall, int counter = 0) => new(wall, counter, device);

    private static Op CreateList(Guid device, Guid id, string name, long wall) =>
        Op.Create(NextOpId(), device, At(device, wall), 0, EntityKind.List, id, ImmutableDictionary<Field, FieldValue>.Empty.Add(Field.Name, FieldValue.Of(name)));

    private static Op CreateFolder(Guid device, Guid id, string name, long wall) =>
        Op.Create(NextOpId(), device, At(device, wall), 0, EntityKind.Folder, id, ImmutableDictionary<Field, FieldValue>.Empty.Add(Field.Name, FieldValue.Of(name)));

    private static Op CreateListIn(Guid device, Guid id, string name, Guid folder, long wall) =>
        Op.Create(
            NextOpId(), device, At(device, wall), 0, EntityKind.List, id,
            ImmutableDictionary<Field, FieldValue>.Empty.Add(Field.Name, FieldValue.Of(name)).Add(Field.FolderId, FieldValue.Of(folder)));

    private static Op SetListFolder(Guid device, Guid id, FieldValue folder, long wall) =>
        Op.Set(NextOpId(), device, At(device, wall), 0, EntityKind.List, id, Field.FolderId, folder);

    private static Op CreateTask(Guid device, Guid id, Guid listId, string title, long wall) =>
        Op.Create(
            NextOpId(), device, At(device, wall), 0, EntityKind.Task, id,
            ImmutableDictionary<Field, FieldValue>.Empty.Add(Field.ListId, FieldValue.Of(listId)).Add(Field.Title, FieldValue.Of(title)));

    private static Op SetTask(Guid device, Guid id, Field field, FieldValue value, long wall) =>
        Op.Set(NextOpId(), device, At(device, wall), 0, EntityKind.Task, id, field, value);

    private static Op DeleteTask(Guid device, Guid id, long wall) => Op.Delete(NextOpId(), device, At(device, wall), 0, EntityKind.Task, id);

    private async Task<(HttpStatusCode Status, JsonElement Body)> PostAsync(Guid device, long cursor, params string[] opJson)
    {
        var json = $$"""{"deviceId":"{{device}}","cursor":{{cursor}},"ops":[{{string.Join(",", opJson)}}]}""";
        using var response = await client.PostAsync("/api/sync", new StringContent(json, Encoding.UTF8, "application/json"), Ct);
        var body = await response.Content.ReadAsStringAsync(Ct);
        return (response.StatusCode, body.StartsWith('{') ? JsonElement.Parse(body) : default);
    }

    /// <summary>The newest Seq in the database, found by paging to the end (other tests share the database).</summary>
    private async Task<long> HeadAsync()
    {
        long cursor = 0;
        while (true)
        {
            var (_, page) = await PostAsync(Desktop, cursor);
            cursor = page.GetProperty("cursor").GetInt64();
            if (!page.GetProperty("hasMore").GetBoolean())
            {
                return cursor;
            }
        }
    }

    /// <summary>Syncs from the current head, so the response holds only what these operations changed.</summary>
    private async Task<JsonElement> SyncAsync(Guid device, params Op[] ops) => await SyncFromAsync(device, await HeadAsync(), ops);

    private async Task<JsonElement> SyncFromAsync(Guid device, long cursor, params Op[] ops)
    {
        var (status, body) = await PostAsync(device, cursor, ops.Select(SyncJson.WriteOp).ToArray());
        Assert.Equal(HttpStatusCode.OK, status);
        return body;
    }

    private static string[] Statuses(JsonElement response) =>
        response.GetProperty("results").EnumerateArray().Select(r => r.GetProperty("status").GetString()!).ToArray();

    private static JsonElement ChangeOf(JsonElement response, Guid id) =>
        response.GetProperty("changes").EnumerateArray().Single(c => c.GetProperty("state").GetProperty("id").GetGuid() == id).GetProperty("state");

    private static string Field_(JsonElement state, string field) => state.GetProperty("fields").GetProperty(field).GetProperty("v").ToString();

    private async Task<HttpStatusCode> RestStatusAsync(string url) => (await client.GetAsync(url, Ct)).StatusCode;

    [Fact]
    public async Task Operations_create_a_list_a_task_and_come_back_as_changes()
    {
        var list = Guid.NewGuid();
        var task = Guid.NewGuid();

        var response = await SyncAsync(Phone, CreateList(Phone, list, "Errands", 1000), CreateTask(Phone, task, list, "Buy stamps", 1001));

        Assert.Equal(["Applied", "Applied"], Statuses(response));
        Assert.Equal("Buy stamps", Field_(ChangeOf(response, task), "Title"));
        Assert.Equal(response.GetProperty("changes").EnumerateArray().Max(c => c.GetProperty("seq").GetInt64()), response.GetProperty("cursor").GetInt64());
        Assert.Equal(HttpStatusCode.OK, await RestStatusAsync($"/api/tasks/{task}")); // the REST side sees what sync wrote
    }

    [Fact]
    public async Task The_server_reports_the_schema_that_has_task_ranks()
    {
        var response = await SyncAsync(Phone);

        Assert.Equal(4, response.GetProperty("schemaVersion").GetInt32());
    }

    [Fact]
    public async Task A_folder_and_a_list_in_it_come_back_as_changes_and_the_list_can_leave()
    {
        var folder = Guid.NewGuid();
        var list = Guid.NewGuid();

        var response = await SyncAsync(Phone, CreateFolder(Phone, folder, "Home", 1000), CreateListIn(Phone, list, "Errands", folder, 1001));

        Assert.Equal(["Applied", "Applied"], Statuses(response));
        Assert.Equal("Home", Field_(ChangeOf(response, folder), "Name"));
        Assert.Equal(folder.ToString(), Field_(ChangeOf(response, list), "FolderId"));

        var left = await SyncAsync(Phone, SetListFolder(Phone, list, FieldValue.Null, 2000));
        Assert.Equal(["Applied"], Statuses(left));
        Assert.Equal("null", ChangeOf(left, list).GetProperty("fields").GetProperty("FolderId").GetProperty("t").GetString());
        Assert.Equal(HttpStatusCode.OK, await RestStatusAsync($"/api/lists/{list}")); // REST sees what sync wrote
    }

    [Fact]
    public async Task A_rank_set_by_sync_is_stored_and_read_back_over_rest()
    {
        var folder = Guid.NewGuid();
        var list = Guid.NewGuid();
        await SyncAsync(Phone, CreateFolder(Phone, folder, "Home", 1000), CreateListIn(Phone, list, "Errands", folder, 1001));

        var response = await SyncAsync(
            Phone,
            Op.Set(NextOpId(), Phone, At(Phone, 2000), 0, EntityKind.Folder, folder, Field.Rank, FieldValue.Of("V")),
            Op.Set(NextOpId(), Phone, At(Phone, 2001), 0, EntityKind.List, list, Field.Rank, FieldValue.Of("k")));

        Assert.Equal(["Applied", "Applied"], Statuses(response));
        Assert.Equal("V", Field_(ChangeOf(response, folder), "Rank"));
        Assert.Equal("k", Field_(ChangeOf(response, list), "Rank"));
        using var rest = await client.GetAsync($"/api/lists/{list}", Ct);
        Assert.Equal("k", JsonElement.Parse(await rest.Content.ReadAsStringAsync(Ct)).GetProperty("rank").GetString());
    }

    [Fact]
    public async Task A_list_may_point_at_a_deleted_folder_but_not_at_one_that_never_existed()
    {
        var folder = Guid.NewGuid();
        await SyncAsync(Phone, CreateFolder(Phone, folder, "Home", 1000));
        await SyncAsync(Phone, Op.Delete(NextOpId(), Phone, At(Phone, 2000), 0, EntityKind.Folder, folder));

        var response = await SyncAsync(
            Phone, CreateListIn(Phone, Guid.NewGuid(), "Late arrival", folder, 3000), CreateListIn(Phone, Guid.NewGuid(), "Nowhere", Guid.NewGuid(), 3001));

        Assert.Equal(["Applied", "Rejected"], Statuses(response));
    }

    [Fact]
    public async Task Sending_the_same_operations_again_changes_nothing()
    {
        var list = Guid.NewGuid();
        var ops = new[] { CreateList(Phone, list, "Errands", 1000) };
        var first = await SyncAsync(Phone, ops);
        var cursor = first.GetProperty("cursor").GetInt64();

        var again = await SyncFromAsync(Phone, cursor, ops);

        Assert.Equal(["Duplicate"], Statuses(again));
        Assert.Empty(again.GetProperty("changes").EnumerateArray()); // no new Seq was spent
        Assert.Equal(cursor, again.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task A_device_pulls_only_what_changed_after_its_cursor_including_rest_edits()
    {
        var list = Guid.NewGuid();
        var task = Guid.NewGuid();
        var first = await SyncAsync(Phone, CreateList(Phone, list, "Errands", 1000), CreateTask(Phone, task, list, "Buy stamps", 1001));
        var cursor = first.GetProperty("cursor").GetInt64();

        using var patch = await client.PatchAsync($"/api/tasks/{task}", new StringContent("""{"title":"Buy more stamps"}""", Encoding.UTF8, "application/json"), Ct);
        patch.EnsureSuccessStatusCode();
        var pulled = await SyncFromAsync(Desktop, cursor);

        var change = Assert.Single(pulled.GetProperty("changes").EnumerateArray());
        Assert.Equal("Buy more stamps", Field_(change.GetProperty("state"), "Title"));
        Assert.True(pulled.GetProperty("cursor").GetInt64() > cursor);
    }

    [Fact]
    public async Task Different_fields_edited_on_two_devices_both_survive_in_either_arrival_order()
    {
        var list = Guid.NewGuid();
        var task = Guid.NewGuid();
        await SyncAsync(Phone, CreateList(Phone, list, "Errands", 1000), CreateTask(Phone, task, list, "Buy stamps", 1001));

        // Desktop edits the title later than the phone starred it, but the phone's batch arrives last.
        await SyncAsync(Desktop, SetTask(Desktop, task, Field.Title, FieldValue.Of("Buy stamps today"), 3000));
        var response = await SyncAsync(Phone, SetTask(Phone, task, Field.Starred, FieldValue.Of(true), 2000));

        var state = ChangeOf(response, task);
        Assert.Equal("Buy stamps today", Field_(state, "Title"));
        Assert.Equal("True", Field_(state, "Starred"));
    }

    [Fact]
    public async Task The_same_field_edited_on_two_devices_goes_to_the_greater_clock_whatever_the_order()
    {
        var list = Guid.NewGuid();
        var task = Guid.NewGuid();
        await SyncAsync(Phone, CreateList(Phone, list, "Errands", 1000), CreateTask(Phone, task, list, "Buy stamps", 1001));

        await SyncAsync(Desktop, SetTask(Desktop, task, Field.Title, FieldValue.Of("From the desktop"), 5000));
        var late = await SyncAsync(Phone, SetTask(Phone, task, Field.Title, FieldValue.Of("From the phone"), 4000)); // older clock, arrives later

        Assert.Equal(["Unchanged"], Statuses(late));
        Assert.Empty(late.GetProperty("changes").EnumerateArray()); // the losing write left no trace and spent no Seq
        using var read = await client.GetAsync($"/api/tasks/{task}", Ct);
        Assert.Equal("From the desktop", JsonElement.Parse(await read.Content.ReadAsStringAsync(Ct)).GetProperty("title").GetString());
    }

    [Fact]
    public async Task An_edit_later_than_a_delete_revives_the_task_and_an_earlier_one_does_not()
    {
        var list = Guid.NewGuid();
        var revived = Guid.NewGuid();
        var staysDeleted = Guid.NewGuid();
        await SyncAsync(
            Phone, CreateList(Phone, list, "Errands", 1000), CreateTask(Phone, revived, list, "Revive me", 1001), CreateTask(Phone, staysDeleted, list, "Stay deleted", 1002));

        await SyncAsync(
            Desktop,
            DeleteTask(Desktop, revived, 3000), DeleteTask(Desktop, staysDeleted, 3000));
        await SyncAsync(
            Phone,
            SetTask(Phone, revived, Field.Starred, FieldValue.Of(true), 4000), // after the delete
            SetTask(Phone, staysDeleted, Field.Starred, FieldValue.Of(true), 2500)); // before it

        Assert.Equal(HttpStatusCode.OK, await RestStatusAsync($"/api/tasks/{revived}"));
        Assert.Equal(HttpStatusCode.NotFound, await RestStatusAsync($"/api/tasks/{staysDeleted}"));
    }

    [Fact]
    public async Task A_rejected_operation_does_not_block_the_others_and_is_not_remembered()
    {
        var list = Guid.NewGuid();
        var missingList = Guid.NewGuid();
        var good = CreateList(Phone, list, "Errands", 1000);
        var orphan = CreateTask(Phone, Guid.NewGuid(), missingList, "No list", 1001);
        var unknown = SetTask(Phone, Guid.NewGuid(), Field.Title, FieldValue.Of("Nothing to set"), 1002);
        var foreign = CreateList(Desktop, Guid.NewGuid(), "Not yours", 1003);
        var future = CreateList(Phone, Guid.NewGuid(), "From the future", DateTimeOffset.UtcNow.AddDays(3).ToUnixTimeMilliseconds());

        var (status, response) = await PostAsync(
            Phone, 0, SyncJson.WriteOp(orphan), SyncJson.WriteOp(unknown), SyncJson.WriteOp(foreign), SyncJson.WriteOp(future), "{\"nonsense\":true}", SyncJson.WriteOp(good));

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(["Rejected", "Rejected", "Rejected", "Rejected", "Rejected", "Applied"], Statuses(response));
        var reasons = response.GetProperty("results").EnumerateArray().Select(r => r.GetProperty("reason").GetString()).ToArray();
        Assert.Equal(["UnknownEntity", "UnknownEntity", "InvalidOp", "ClockFromFuture", "InvalidOp", "None"], reasons);

        // The orphan was not remembered as applied: once its list exists, the same operation (same opId) goes through.
        var retry = await SyncAsync(Phone, CreateList(Phone, missingList, "Now it exists", 1004), orphan);
        Assert.Equal(["Applied", "Applied"], Statuses(retry));
    }

    [Fact]
    public async Task Children_may_point_at_a_deleted_parent_and_are_hidden_with_it()
    {
        var list = Guid.NewGuid();
        var task = Guid.NewGuid();
        await SyncAsync(Phone, CreateList(Phone, list, "Errands", 1000));
        await SyncAsync(Phone, Op.Delete(NextOpId(), Phone, At(Phone, 2000), 0, EntityKind.List, list));

        var response = await SyncAsync(Phone, CreateTask(Phone, task, list, "Orphaned but valid", 3000));

        Assert.Equal(["Applied"], Statuses(response));
        Assert.Equal(HttpStatusCode.NotFound, await RestStatusAsync($"/api/tasks/{task}"));
    }

    [Fact]
    public async Task A_long_history_comes_back_in_pages_and_the_cursor_walks_through_it()
    {
        var list = Guid.NewGuid();
        var ops = new List<Op> { CreateList(Phone, list, "Big list", 1000) };
        ops.AddRange(Enumerable.Range(0, SyncEndpoint.MaxOps - 1).Select(i => CreateTask(Phone, Guid.NewGuid(), list, $"Item {i}", 1001 + i)));
        await SyncAsync(Phone, [.. ops]);
        await SyncAsync(Phone, Enumerable.Range(0, 100).Select(i => CreateTask(Phone, Guid.NewGuid(), list, $"More {i}", 5000 + i)).ToArray());

        long cursor = 0;
        var seen = new HashSet<Guid>();
        var pages = 0;
        bool more;
        do
        {
            var page = await SyncFromAsync(Desktop, cursor);
            foreach (var change in page.GetProperty("changes").EnumerateArray())
            {
                seen.Add(change.GetProperty("state").GetProperty("id").GetGuid());
            }

            cursor = page.GetProperty("cursor").GetInt64();
            more = page.GetProperty("hasMore").GetBoolean();
            pages++;
        }
        while (more);

        Assert.True(pages >= 2);
        Assert.True(seen.Count >= SyncEndpoint.MaxOps + 100); // the list, 499 + 100 tasks, and whatever other tests left behind
    }

    [Fact]
    public async Task The_cursor_of_a_complete_pull_is_the_newest_committed_seq_and_never_moves_back()
    {
        await SyncAsync(Phone, CreateList(Phone, Guid.NewGuid(), "Errands", 1000));
        long newest;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TasksDbContext>();
            newest = await db.Meta.AsNoTracking().Select(m => m.Seq).SingleAsync(Ct);
        }

        var caughtUp = await SyncFromAsync(Desktop, 0);
        while (caughtUp.GetProperty("hasMore").GetBoolean())
        {
            caughtUp = await SyncFromAsync(Desktop, caughtUp.GetProperty("cursor").GetInt64());
        }

        Assert.Equal(newest, caughtUp.GetProperty("cursor").GetInt64());
        var ahead = await SyncFromAsync(Desktop, newest + 1000); // a cursor from the future is left where it is
        Assert.Empty(ahead.GetProperty("changes").EnumerateArray());
        Assert.Equal(newest + 1000, ahead.GetProperty("cursor").GetInt64());
    }

    [Fact]
    public async Task A_request_that_is_malformed_as_a_whole_is_refused()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await PostAsync(Guid.Empty, 0)).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await PostAsync(EntityWriter.ServerDevice, 0)).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await PostAsync(Phone, -1)).Status);
        var tooMany = Enumerable.Repeat("{}", SyncEndpoint.MaxOps + 1).ToArray();
        Assert.Equal(HttpStatusCode.BadRequest, (await PostAsync(Phone, 0, tooMany)).Status);
    }
}
