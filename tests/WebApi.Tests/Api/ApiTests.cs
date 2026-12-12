using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using YamStudio.Theseus.Core.Sync;
using YamStudio.Theseus.WebApi.Data;
using YamStudio.Theseus.WebApi.Tests.Data;

namespace YamStudio.Theseus.WebApi.Tests.Api;

public sealed class ApiTests : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private static readonly Guid Phone = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");

    private readonly TestDatabase database;
    private readonly WebApplicationFactory<Program> factory;
    private HttpClient client = null!;

    public ApiTests(TestDatabase database)
    {
        this.database = database;
        factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b.UseSetting("TASKS_DB_CONNECTION", database.ConnectionString));
    }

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

    private async Task<JsonElement> SendAsync(HttpMethod method, string url, string? json, HttpStatusCode expected)
    {
        using var request = new HttpRequestMessage(method, url);
        if (json is not null)
        {
            request.Content = new StringContent(json, Encoding.UTF8, "application/json");
        }

        using var response = await client.SendAsync(request, Ct);
        var body = await response.Content.ReadAsStringAsync(Ct);
        Assert.True(expected == response.StatusCode, $"{method} {url}: expected {(int)expected}, got {(int)response.StatusCode}: {body}");
        return body.Length > 0 && body[0] is '{' or '[' ? JsonElement.Parse(body) : default;
    }

    private async Task<Guid> NewListAsync(string name = "Errands") =>
        (await SendAsync(HttpMethod.Post, "/api/lists", $$"""{"name":"{{name}}"}""", HttpStatusCode.Created)).GetProperty("id").GetGuid();

    private async Task<JsonElement> NewTaskAsync(Guid listId, string title = "Water the plants", string extra = "") =>
        await SendAsync(HttpMethod.Post, "/api/tasks", $$"""{"listId":"{{listId}}","title":"{{title}}"{{extra}}}""", HttpStatusCode.Created);

    [Fact]
    public async Task A_list_can_be_created_read_renamed_and_deleted()
    {
        var id = await NewListAsync("  Errands ");

        var read = await SendAsync(HttpMethod.Get, $"/api/lists/{id}", null, HttpStatusCode.OK);
        Assert.Equal("Errands", read.GetProperty("name").GetString()); // trimmed by the Core
        var renamed = await SendAsync(HttpMethod.Patch, $"/api/lists/{id}", """{"name":"Chores"}""", HttpStatusCode.OK);
        Assert.Equal("Chores", renamed.GetProperty("name").GetString());
        await SendAsync(HttpMethod.Delete, $"/api/lists/{id}", null, HttpStatusCode.NoContent);

        await SendAsync(HttpMethod.Get, $"/api/lists/{id}", null, HttpStatusCode.NotFound);
        await SendAsync(HttpMethod.Delete, $"/api/lists/{id}", null, HttpStatusCode.NotFound);
        Assert.DoesNotContain(
            (await SendAsync(HttpMethod.Get, "/api/lists", null, HttpStatusCode.OK)).EnumerateArray(),
            l => l.GetProperty("id").GetGuid() == id);
    }

    private async Task<Guid> NewFolderAsync(string name = "Home") =>
        (await SendAsync(HttpMethod.Post, "/api/folders", $$"""{"name":"{{name}}"}""", HttpStatusCode.Created)).GetProperty("id").GetGuid();

    private async Task<JsonElement> ListAsync(Guid id) => await SendAsync(HttpMethod.Get, $"/api/lists/{id}", null, HttpStatusCode.OK);

    private async Task<bool> FolderIsListedAsync(Guid id) =>
        (await SendAsync(HttpMethod.Get, "/api/folders", null, HttpStatusCode.OK)).EnumerateArray().Any(f => f.GetProperty("id").GetGuid() == id);

    [Fact]
    public async Task A_folder_can_be_created_renamed_and_deleted()
    {
        var id = await NewFolderAsync("  Home ");
        Assert.True(await FolderIsListedAsync(id));

        var renamed = await SendAsync(HttpMethod.Patch, $"/api/folders/{id}", """{"name":"Work"}""", HttpStatusCode.OK);
        Assert.Equal("Work", renamed.GetProperty("name").GetString());
        await SendAsync(HttpMethod.Delete, $"/api/folders/{id}", null, HttpStatusCode.NoContent);

        Assert.False(await FolderIsListedAsync(id));
        await SendAsync(HttpMethod.Delete, $"/api/folders/{id}", null, HttpStatusCode.NotFound);
        await SendAsync(HttpMethod.Patch, $"/api/folders/{id}", """{"name":"Again"}""", HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_folder_needs_a_name()
    {
        await SendAsync(HttpMethod.Post, "/api/folders", """{"name":"   "}""", HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Folders_come_back_sorted_by_name()
    {
        var second = await NewFolderAsync("Sort-b");
        var first = await NewFolderAsync("Sort-a");

        var ids = (await SendAsync(HttpMethod.Get, "/api/folders", null, HttpStatusCode.OK)).EnumerateArray()
            .Select(f => f.GetProperty("id").GetGuid()).ToList();

        Assert.True(ids.IndexOf(first) < ids.IndexOf(second));
    }

    [Fact]
    public async Task A_folder_and_a_list_can_be_ranked_and_unranked_and_the_rank_survives_other_edits()
    {
        var folder = await NewFolderAsync("Ranked");
        var list = (await SendAsync(HttpMethod.Post, "/api/lists", """{"name":"Ranked list"}""", HttpStatusCode.Created)).GetProperty("id").GetGuid();
        Assert.Equal(JsonValueKind.Null, (await ListAsync(list)).GetProperty("rank").ValueKind); // never placed by hand

        var folderRanked = await SendAsync(HttpMethod.Patch, $"/api/folders/{folder}", """{"rank":"V"}""", HttpStatusCode.OK);
        var listRanked = await SendAsync(HttpMethod.Patch, $"/api/lists/{list}", """{"rank":"k"}""", HttpStatusCode.OK);
        Assert.Equal("V", folderRanked.GetProperty("rank").GetString());
        Assert.Equal("k", listRanked.GetProperty("rank").GetString());

        var renamed = await SendAsync(HttpMethod.Patch, $"/api/lists/{list}", """{"name":"Renamed"}""", HttpStatusCode.OK);
        Assert.Equal("k", renamed.GetProperty("rank").GetString()); // absent: untouched

        var cleared = await SendAsync(HttpMethod.Patch, $"/api/lists/{list}", """{"rank":null}""", HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("rank").ValueKind);
    }

    [Theory]
    [InlineData("a b")]
    [InlineData("")]
    [InlineData("é")]
    public async Task A_rank_must_be_plain_letters_and_digits(string rank)
    {
        var list = (await SendAsync(HttpMethod.Post, "/api/lists", """{"name":"Strict"}""", HttpStatusCode.Created)).GetProperty("id").GetGuid();

        await SendAsync(HttpMethod.Patch, $"/api/lists/{list}", $$"""{"rank":"{{rank}}"}""", HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Open_tasks_of_a_list_come_unranked_first_then_by_rank_and_search_ignores_the_rank()
    {
        var list = (await SendAsync(HttpMethod.Post, "/api/lists", """{"name":"Ordered tasks"}""", HttpStatusCode.Created)).GetProperty("id").GetGuid();
        foreach (var title in new[] { "ordered one", "ordered two", "ordered three" })
        {
            var body = $$"""{"listId":"{{list}}","title":"{{title}}"}""";
            await SendAsync(HttpMethod.Post, "/api/tasks", body, HttpStatusCode.Created);
        }

        var unranked = await TaskIdsAsync($"/api/tasks?listId={list}&q=ordered");

        // By code point an upper-case key sorts before a lower-case one, whatever the database's locale says.
        await SendAsync(HttpMethod.Patch, $"/api/tasks/{unranked[0]}", """{"rank":"a"}""", HttpStatusCode.OK);
        var ranked = await SendAsync(HttpMethod.Patch, $"/api/tasks/{unranked[1]}", """{"rank":"V"}""", HttpStatusCode.OK);
        Assert.Equal("V", ranked.GetProperty("rank").GetString());

        Assert.Equal([unranked[2], unranked[1], unranked[0]], await TaskIdsAsync($"/api/tasks?listId={list}"));
        Assert.Equal(unranked, await TaskIdsAsync($"/api/tasks?listId={list}&q=ordered"));
    }

    private async Task<List<Guid>> TaskIdsAsync(string path) =>
        (await SendAsync(HttpMethod.Get, path, null, HttpStatusCode.OK)).GetProperty("items").EnumerateArray()
            .Select(t => t.GetProperty("id").GetGuid()).ToList();

    [Fact]
    public async Task A_list_can_join_a_folder_move_to_another_and_leave()
    {
        var home = await NewFolderAsync("Home");
        var work = await NewFolderAsync("Work");
        var created = await SendAsync(HttpMethod.Post, "/api/lists", $$"""{"name":"Errands","folderId":"{{home}}"}""", HttpStatusCode.Created);
        var id = created.GetProperty("id").GetGuid();
        Assert.Equal(home, created.GetProperty("folderId").GetGuid());

        var moved = await SendAsync(HttpMethod.Patch, $"/api/lists/{id}", $$"""{"folderId":"{{work}}"}""", HttpStatusCode.OK);
        Assert.Equal(work, moved.GetProperty("folderId").GetGuid());
        var renamed = await SendAsync(HttpMethod.Patch, $"/api/lists/{id}", """{"name":"Chores"}""", HttpStatusCode.OK);
        Assert.Equal(work, renamed.GetProperty("folderId").GetGuid()); // absent: untouched

        var left = await SendAsync(HttpMethod.Patch, $"/api/lists/{id}", """{"folderId":null}""", HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, left.GetProperty("folderId").ValueKind);
    }

    [Fact]
    public async Task A_list_cannot_point_at_a_missing_or_deleted_folder()
    {
        var id = await NewListAsync();
        var gone = await NewFolderAsync("Gone");
        await SendAsync(HttpMethod.Delete, $"/api/folders/{gone}", null, HttpStatusCode.NoContent);

        var missing = await SendAsync(HttpMethod.Patch, $"/api/lists/{id}", $$"""{"folderId":"{{Guid.NewGuid()}}"}""", HttpStatusCode.BadRequest);
        Assert.Equal("Invalid reference", missing.GetProperty("title").GetString());
        await SendAsync(HttpMethod.Patch, $"/api/lists/{id}", $$"""{"folderId":"{{gone}}"}""", HttpStatusCode.BadRequest);
        await SendAsync(HttpMethod.Post, "/api/lists", $$"""{"name":"Late","folderId":"{{gone}}"}""", HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Deleting_a_folder_leaves_its_lists_and_tasks_alone()
    {
        var folder = await NewFolderAsync("Doomed");
        var list = (await SendAsync(HttpMethod.Post, "/api/lists", $$"""{"name":"Kept","folderId":"{{folder}}"}""", HttpStatusCode.Created))
            .GetProperty("id").GetGuid();
        var task = (await NewTaskAsync(list, "Still here")).GetProperty("id").GetGuid();

        await SendAsync(HttpMethod.Delete, $"/api/folders/{folder}", null, HttpStatusCode.NoContent);

        Assert.Equal("Kept", (await ListAsync(list)).GetProperty("name").GetString());
        await SendAsync(HttpMethod.Get, $"/api/tasks/{task}", null, HttpStatusCode.OK);
        Assert.False(await FolderIsListedAsync(folder)); // the list's stored folderId is stale; a client reads it as no folder
    }

    [Fact]
    public async Task A_patch_writes_only_the_properties_it_names_and_null_clears()
    {
        var list = await NewListAsync();
        var task = await NewTaskAsync(list, "Water the plants", ",\"notes\":\"Fern first\",\"dueDate\":\"2027-03-09\"");
        var id = task.GetProperty("id").GetGuid();

        var starred = await SendAsync(HttpMethod.Patch, $"/api/tasks/{id}", """{"starred":true}""", HttpStatusCode.OK);
        Assert.True(starred.GetProperty("starred").GetBoolean());
        Assert.Equal("Fern first", starred.GetProperty("notes").GetString()); // absent: untouched
        Assert.Equal("2027-03-09", starred.GetProperty("dueDate").GetString());

        var cleared = await SendAsync(HttpMethod.Patch, $"/api/tasks/{id}", """{"dueDate":null}""", HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("dueDate").ValueKind); // present and null: cleared
        Assert.Equal("Water the plants", cleared.GetProperty("title").GetString());
        Assert.True(cleared.GetProperty("starred").GetBoolean());
    }

    [Fact]
    public async Task Completing_sets_a_time_and_reopening_clears_it()
    {
        var id = (await NewTaskAsync(await NewListAsync())).GetProperty("id").GetGuid();

        var done = await SendAsync(HttpMethod.Patch, $"/api/tasks/{id}", """{"completedAt":"2026-12-01T10:00:00.5+02:00"}""", HttpStatusCode.OK);
        var reopened = await SendAsync(HttpMethod.Patch, $"/api/tasks/{id}", """{"completedAt":null}""", HttpStatusCode.OK);

        Assert.Equal(new DateTime(2026, 12, 1, 8, 0, 0, 500, DateTimeKind.Utc), done.GetProperty("completedAt").GetDateTime().ToUniversalTime());
        Assert.Equal(JsonValueKind.Null, reopened.GetProperty("completedAt").ValueKind);
    }

    [Fact]
    public async Task Invalid_input_is_a_400_problem_and_changes_nothing()
    {
        var list = await NewListAsync();

        var empty = await SendAsync(HttpMethod.Post, "/api/tasks", $$"""{"listId":"{{list}}","title":"   "}""", HttpStatusCode.BadRequest);
        var noList = await SendAsync(HttpMethod.Post, "/api/tasks", $$"""{"listId":"{{Guid.NewGuid()}}","title":"Orphan"}""", HttpStatusCode.BadRequest);
        var task = (await NewTaskAsync(list)).GetProperty("id").GetGuid();
        var nullTitle = await SendAsync(HttpMethod.Patch, $"/api/tasks/{task}", """{"title":null}""", HttpStatusCode.BadRequest);

        Assert.Equal("InvalidValue", empty.GetProperty("title").GetString());
        Assert.Equal("Invalid reference", noList.GetProperty("title").GetString());
        Assert.Equal("InvalidValue", nullTitle.GetProperty("title").GetString());
        Assert.Equal("Water the plants", (await SendAsync(HttpMethod.Get, $"/api/tasks/{task}", null, HttpStatusCode.OK)).GetProperty("title").GetString());
    }

    [Fact]
    public async Task Open_tasks_are_listed_first_and_completed_ones_only_on_request()
    {
        var list = await NewListAsync();
        var open = (await NewTaskAsync(list, "Open one")).GetProperty("id").GetGuid();
        var done = (await NewTaskAsync(list, "Done one")).GetProperty("id").GetGuid();
        await SendAsync(HttpMethod.Patch, $"/api/tasks/{done}", """{"completedAt":"2026-12-01T10:00:00Z"}""", HttpStatusCode.OK);

        var defaults = await SendAsync(HttpMethod.Get, $"/api/tasks?listId={list}", null, HttpStatusCode.OK);
        var all = await SendAsync(HttpMethod.Get, $"/api/tasks?listId={list}&includeCompleted=true", null, HttpStatusCode.OK);
        var page = await SendAsync(HttpMethod.Get, $"/api/tasks?listId={list}&includeCompleted=true&limit=1", null, HttpStatusCode.OK);
        var found = await SendAsync(HttpMethod.Get, $"/api/tasks?listId={list}&includeCompleted=true&q=done", null, HttpStatusCode.OK);

        Assert.Equal([open], defaults.GetProperty("items").EnumerateArray().Select(t => t.GetProperty("id").GetGuid()));
        Assert.Equal([open, done], all.GetProperty("items").EnumerateArray().Select(t => t.GetProperty("id").GetGuid()));
        Assert.False(all.GetProperty("hasMore").GetBoolean());
        Assert.Single(page.GetProperty("items").EnumerateArray());
        Assert.True(page.GetProperty("hasMore").GetBoolean());
        Assert.Equal([done], found.GetProperty("items").EnumerateArray().Select(t => t.GetProperty("id").GetGuid()));
        var onlyDone = await SendAsync(HttpMethod.Get, $"/api/tasks?listId={list}&completedOnly=true", null, HttpStatusCode.OK);
        Assert.Equal([done], onlyDone.GetProperty("items").EnumerateArray().Select(t => t.GetProperty("id").GetGuid()));
    }

    [Fact]
    public async Task Search_ignores_case_matches_notes_and_treats_wildcards_literally()
    {
        var list = await NewListAsync();
        var plain = (await NewTaskAsync(list, "Call the plumber")).GetProperty("id").GetGuid();
        var inNotes = (await NewTaskAsync(list, "Errand", ",\"notes\":\"Ask about the BOILER\"")).GetProperty("id").GetGuid();
        var percent = (await NewTaskAsync(list, "Save 50% on tiles")).GetProperty("id").GetGuid();
        var underscore = (await NewTaskAsync(list, "Rename file_a")).GetProperty("id").GetGuid();
        await NewTaskAsync(list, "Rename fileXa");

        async Task<Guid[]> Find(string q) =>
            (await SendAsync(HttpMethod.Get, $"/api/tasks?listId={list}&q={Uri.EscapeDataString(q)}", null, HttpStatusCode.OK))
                .GetProperty("items").EnumerateArray().Select(t => t.GetProperty("id").GetGuid()).ToArray();

        Assert.Equal([plain], await Find("PLUMBER"));
        Assert.Equal([inNotes], await Find("boiler"));
        Assert.Equal([percent], await Find("50%"));
        Assert.Equal([underscore], await Find("file_a"));
        Assert.Empty(await Find("\\"));
    }

    [Fact]
    public async Task Steps_belong_to_a_task_and_vanish_with_it()
    {
        var list = await NewListAsync();
        var task = (await NewTaskAsync(list)).GetProperty("id").GetGuid();

        var step = await SendAsync(HttpMethod.Post, $"/api/tasks/{task}/steps", """{"title":"Fern"}""", HttpStatusCode.Created);
        var stepId = step.GetProperty("id").GetGuid();
        await SendAsync(HttpMethod.Patch, $"/api/steps/{stepId}", """{"completedAt":"2026-12-01T10:00:00Z"}""", HttpStatusCode.OK);
        var steps = await SendAsync(HttpMethod.Get, $"/api/tasks/{task}/steps", null, HttpStatusCode.OK);
        await SendAsync(HttpMethod.Post, $"/api/tasks/{Guid.NewGuid()}/steps", """{"title":"Lost"}""", HttpStatusCode.NotFound);
        await SendAsync(HttpMethod.Delete, $"/api/lists/{list}", null, HttpStatusCode.NoContent);

        Assert.Equal(JsonValueKind.String, steps[0].GetProperty("completedAt").ValueKind);
        await SendAsync(HttpMethod.Get, $"/api/tasks/{task}", null, HttpStatusCode.NotFound); // hidden with its list
        await SendAsync(HttpMethod.Get, $"/api/tasks/{task}/steps", null, HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Each_write_gets_a_new_Seq_and_an_empty_patch_does_not()
    {
        var id = (await NewTaskAsync(await NewListAsync())).GetProperty("id").GetGuid();
        var before = await SeqOfAsync(id);

        await SendAsync(HttpMethod.Patch, $"/api/tasks/{id}", "{}", HttpStatusCode.OK);
        var afterEmpty = await SeqOfAsync(id);
        await SendAsync(HttpMethod.Patch, $"/api/tasks/{id}", """{"starred":true}""", HttpStatusCode.OK);
        var afterEdit = await SeqOfAsync(id);

        Assert.Equal(before, afterEmpty);
        Assert.True(afterEdit > before);
    }

    [Fact]
    public async Task A_rest_edit_beats_a_future_dated_stored_edit_and_the_server_clock_moves_past_it()
    {
        var list = await NewListAsync();
        var id = (await NewTaskAsync(list, "From the phone")).GetProperty("id").GetGuid();
        var future = DateTimeOffset.UtcNow.AddMinutes(10).ToUnixTimeMilliseconds();
        await using (var db = database.CreateContext())
        {
            // A phone whose clock runs ten minutes fast has already synced a title edit.
            var row = await db.Tasks.SingleAsync(t => t.Id == id, Ct);
            var state = RowMapper.ToState(row);
            var phoneEdit = OpApplier.Apply(
                state,
                Op.Set(Guid.NewGuid(), Phone, new Hlc(future, 0, Phone), 0, EntityKind.Task, id, Field.Title, FieldValue.Of("Phone title")),
                new ApplyContext(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
            RowMapper.Write(row, phoneEdit.State!);
            await db.SaveChangesAsync(Ct);
        }

        var edited = await SendAsync(HttpMethod.Patch, $"/api/tasks/{id}", """{"title":"From the web"}""", HttpStatusCode.OK);

        Assert.Equal("From the web", edited.GetProperty("title").GetString()); // not silently lost
        await using var read = database.CreateContext();
        var serverClock = Hlc.Parse((await read.Meta.SingleAsync(Ct)).ServerClock);
        Assert.True(serverClock.WallMillis >= future);
        Assert.Equal(EntityWriter_ServerDevice, serverClock.DeviceId);
    }

    private static readonly Guid EntityWriter_ServerDevice = YamStudio.Theseus.WebApi.Api.EntityWriter.ServerDevice;

    private async Task<long> SeqOfAsync(Guid taskId)
    {
        await using var db = database.CreateContext();
        return await db.Tasks.Where(t => t.Id == taskId).Select(t => t.Seq).SingleAsync(Ct);
    }
}
