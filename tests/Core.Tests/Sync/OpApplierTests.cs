using System.Collections.Immutable;

using YamStudio.Theseus.Core.Sync;

namespace YamStudio.Theseus.Core.Tests.Sync;

public sealed class OpApplierTests
{
    private static readonly Guid Phone = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");
    private static readonly Guid Desktop = Guid.Parse("bbbbbbbb-0000-0000-0000-000000000002");
    private static readonly Guid TaskId = Guid.Parse("11111111-0000-0000-0000-000000000001");
    private static readonly Guid ListId = Guid.Parse("22222222-0000-0000-0000-000000000001");
    private static readonly ApplyContext Now = new(NowMillis: 10_000);

    private static Hlc At(long wall, Guid device, int counter = 0) => new(wall, counter, device);

    private static Op CreateTask(Hlc clock, string title = "Water the plants") =>
        Op.Create(
            Guid.NewGuid(), clock.DeviceId, clock, 0, EntityKind.Task, TaskId,
            ImmutableDictionary<Field, FieldValue>.Empty
                .Add(Field.ListId, FieldValue.Of(ListId))
                .Add(Field.Title, FieldValue.Of(title)));

    private static Op SetTask(Hlc clock, Field field, FieldValue value) =>
        Op.Set(Guid.NewGuid(), clock.DeviceId, clock, 0, EntityKind.Task, TaskId, field, value);

    private static Op DeleteTask(Hlc clock) =>
        Op.Delete(Guid.NewGuid(), clock.DeviceId, clock, 0, EntityKind.Task, TaskId);

    private static EntityState Apply(EntityState? state, Op op)
    {
        var result = OpApplier.Apply(state, op, Now);
        Assert.NotEqual(ApplyStatus.Rejected, result.Status);
        return result.State!;
    }

    private static EntityState NewTask(string title = "Water the plants") => Apply(null, CreateTask(At(1000, Phone), title));

    [Fact]
    public void Create_makes_the_entity_with_defaults_and_times_from_the_clock()
    {
        var state = NewTask("  Water the plants  ");

        Assert.Equal(FieldValue.Of("Water the plants"), state.Get(Field.Title)); // trimmed
        Assert.Equal(FieldValue.Of(false), state.Get(Field.Starred));
        Assert.Equal(FieldValue.Null, state.Get(Field.DueDate));
        Assert.False(state.IsDeleted);
        Assert.Equal(DateTimeOffset.FromUnixTimeMilliseconds(1000).UtcDateTime, state.CreatedAt);
        Assert.Equal(state.CreatedAt, state.UpdatedAt);
    }

    [Fact]
    public void A_later_set_wins_and_an_earlier_one_is_ignored()
    {
        var state = NewTask();

        var newer = OpApplier.Apply(state, SetTask(At(2000, Phone), Field.Title, FieldValue.Of("Newer")), Now);
        var older = OpApplier.Apply(newer.State, SetTask(At(1500, Desktop), Field.Title, FieldValue.Of("Older")), Now);

        Assert.Equal(ApplyStatus.Applied, newer.Status);
        Assert.Contains(Field.Title, newer.ChangedFields);
        Assert.Equal(ApplyStatus.Unchanged, older.Status);
        Assert.Equal(FieldValue.Of("Newer"), older.State!.Get(Field.Title));
    }

    [Fact]
    public void Different_fields_edited_on_two_devices_both_survive_in_either_order()
    {
        var state = NewTask();
        var title = SetTask(At(2000, Phone), Field.Title, FieldValue.Of("From the phone"));
        var due = SetTask(At(2001, Desktop), Field.DueDate, FieldValue.Of(new DateOnly(2027, 1, 15)));

        var one = Apply(Apply(state, title), due);
        var other = Apply(Apply(state, due), title);

        Assert.Equal(one, other);
        Assert.Equal(FieldValue.Of("From the phone"), one.Get(Field.Title));
        Assert.Equal(FieldValue.Of(new DateOnly(2027, 1, 15)), one.Get(Field.DueDate));
    }

    [Fact]
    public void The_same_operation_twice_changes_nothing_the_second_time()
    {
        var state = NewTask();
        var op = SetTask(At(2000, Phone), Field.Starred, FieldValue.Of(true));

        var first = Apply(state, op);
        var second = OpApplier.Apply(first, op, Now);

        Assert.Equal(ApplyStatus.Unchanged, second.Status);
        Assert.Equal(first, second.State);
    }

    [Fact]
    public void Create_for_an_existing_entity_merges_like_sets()
    {
        var state = NewTask("First");

        var again = OpApplier.Apply(state, CreateTask(At(3000, Desktop), "Second"), Now);

        Assert.Equal(ApplyStatus.Applied, again.Status);
        Assert.Equal(FieldValue.Of("Second"), again.State!.Get(Field.Title));
        Assert.Equal(state.CreatedAt, again.State.CreatedAt);
    }

    [Fact]
    public void Delete_marks_the_entity_deleted_and_a_second_delete_is_a_no_op()
    {
        var state = NewTask();

        var deleted = OpApplier.Apply(state, DeleteTask(At(2000, Phone)), Now);
        var again = OpApplier.Apply(deleted.State, DeleteTask(At(2000, Phone)), Now);

        Assert.True(deleted.State!.IsDeleted);
        Assert.Equal(ApplyStatus.Unchanged, again.Status);
    }

    [Fact]
    public void An_edit_later_than_the_delete_revives_the_entity()
    {
        var state = Apply(NewTask(), DeleteTask(At(2000, Desktop)));

        var revived = Apply(state, SetTask(At(3000, Phone), Field.Title, FieldValue.Of("Back")));

        Assert.False(revived.IsDeleted);
        Assert.Equal(FieldValue.Of("Back"), revived.Get(Field.Title));
    }

    [Fact]
    public void An_edit_earlier_than_the_delete_is_stored_but_does_not_revive()
    {
        var state = Apply(NewTask(), DeleteTask(At(3000, Desktop)));

        var late = Apply(state, SetTask(At(2000, Phone), Field.Title, FieldValue.Of("Typed offline")));

        Assert.True(late.IsDeleted);
        Assert.Equal(FieldValue.Of("Typed offline"), late.Get(Field.Title)); // the text is not lost
    }

    [Fact]
    public void A_delete_older_than_an_edit_does_not_delete()
    {
        var state = Apply(NewTask(), SetTask(At(3000, Phone), Field.Starred, FieldValue.Of(true)));

        var stale = Apply(state, DeleteTask(At(2000, Desktop)));

        Assert.False(stale.IsDeleted);
    }

    [Fact]
    public void A_set_for_an_unknown_entity_is_rejected()
    {
        var result = OpApplier.Apply(null, SetTask(At(2000, Phone), Field.Title, FieldValue.Of("x")), Now);

        Assert.Equal(ApplyStatus.Rejected, result.Status);
        Assert.Equal(RejectReason.UnknownEntity, result.Reason);
    }

    [Fact]
    public void A_delete_for_an_unknown_entity_is_rejected()
    {
        var result = OpApplier.Apply(null, DeleteTask(At(2000, Phone)), Now);

        Assert.Equal(RejectReason.UnknownEntity, result.Reason);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void Blank_titles_are_rejected(string title)
    {
        var result = OpApplier.Apply(NewTask(), SetTask(At(2000, Phone), Field.Title, FieldValue.Of(title)), Now);

        Assert.Equal(RejectReason.InvalidValue, result.Reason);
    }

    [Fact]
    public void A_title_over_the_limit_is_rejected_and_at_the_limit_is_accepted()
    {
        var state = NewTask();

        var over = OpApplier.Apply(state, SetTask(At(2000, Phone), Field.Title, FieldValue.Of(new string('x', 501))), Now);
        var atLimit = OpApplier.Apply(state, SetTask(At(2000, Phone), Field.Title, FieldValue.Of(new string('x', 500))), Now);

        Assert.Equal(RejectReason.InvalidValue, over.Reason);
        Assert.Equal(ApplyStatus.Applied, atLimit.Status);
    }

    [Fact]
    public void Create_without_a_required_field_is_rejected()
    {
        var op = Op.Create(
            Guid.NewGuid(), Phone, At(1000, Phone), 0, EntityKind.Task, TaskId,
            ImmutableDictionary<Field, FieldValue>.Empty.Add(Field.Title, FieldValue.Of("No list")));

        Assert.Equal(RejectReason.MissingField, OpApplier.Apply(null, op, Now).Reason);
    }

    [Fact]
    public void A_field_the_entity_does_not_have_is_rejected()
    {
        var result = OpApplier.Apply(NewTask(), SetTask(At(2000, Phone), Field.Name, FieldValue.Of("x")), Now);

        Assert.Equal(RejectReason.InvalidField, result.Reason);
    }

    [Fact]
    public void A_value_of_the_wrong_type_is_rejected()
    {
        var result = OpApplier.Apply(NewTask(), SetTask(At(2000, Phone), Field.Starred, FieldValue.Of("yes")), Now);

        Assert.Equal(RejectReason.InvalidValue, result.Reason);
    }

    [Fact]
    public void Empty_notes_become_null_and_instants_are_cut_to_milliseconds()
    {
        var state = Apply(NewTask(), SetTask(At(2000, Phone), Field.Notes, FieldValue.Of(string.Empty)));
        var done = new DateTime(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc).AddTicks(1234);
        state = Apply(state, SetTask(At(2001, Phone), Field.CompletedAt, FieldValue.Of(done)));

        Assert.Equal(FieldValue.Null, state.Get(Field.Notes));
        Assert.Equal(FieldValue.Of(new DateTime(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc)), state.Get(Field.CompletedAt));
    }

    [Fact]
    public void A_local_time_instant_is_rejected()
    {
        var local = new DateTime(2026, 12, 1, 9, 0, 0, DateTimeKind.Local);

        var result = OpApplier.Apply(NewTask(), SetTask(At(2000, Phone), Field.CompletedAt, FieldValue.Of(local)), Now);

        Assert.Equal(RejectReason.InvalidValue, result.Reason);
    }

    [Fact]
    public void A_clock_too_far_in_the_future_is_rejected()
    {
        var tooFar = At(Now.NowMillis + ApplyContext.DefaultMaxDriftMillis + 1, Phone);

        var result = OpApplier.Apply(NewTask(), SetTask(tooFar, Field.Starred, FieldValue.Of(true)), Now);

        Assert.Equal(RejectReason.ClockFromFuture, result.Reason);
    }

    [Fact]
    public void A_clock_from_another_device_is_rejected()
    {
        var op = Op.Set(Guid.NewGuid(), Phone, At(2000, Desktop), 0, EntityKind.Task, TaskId, Field.Starred, FieldValue.Of(true));

        Assert.Equal(RejectReason.InvalidOp, OpApplier.Apply(NewTask(), op, Now).Reason);
    }

    [Fact]
    public void An_operation_for_a_different_entity_kind_is_rejected()
    {
        var op = Op.Set(Guid.NewGuid(), Phone, At(2000, Phone), 0, EntityKind.List, TaskId, Field.Name, FieldValue.Of("x"));

        Assert.Equal(RejectReason.KindMismatch, OpApplier.Apply(NewTask(), op, Now).Reason);
    }

    [Fact]
    public void Updated_at_follows_the_latest_operation()
    {
        var state = Apply(NewTask(), SetTask(At(5000, Phone), Field.Starred, FieldValue.Of(true)));

        Assert.Equal(DateTimeOffset.FromUnixTimeMilliseconds(5000).UtcDateTime, state.UpdatedAt);
        Assert.Equal(DateTimeOffset.FromUnixTimeMilliseconds(1000).UtcDateTime, state.CreatedAt);
    }

    [Fact]
    public void Clocks_round_trip_through_json_and_garbage_is_refused()
    {
        var state = Apply(Apply(NewTask(), SetTask(At(2000, Phone), Field.Starred, FieldValue.Of(true))), DeleteTask(At(3000, Desktop)));

        var json = ClocksJson.Write(state);

        Assert.True(ClocksJson.TryRead(json, out var clocks, out var life));
        Assert.Equal(state.Clocks.Where(c => c.Value != Hlc.Zero).OrderBy(c => c.Key), clocks.OrderBy(c => c.Key));
        Assert.Equal(state.LifeClock, life);
        Assert.True(ClocksJson.TryRead("{}", out var empty, out var zero));
        Assert.Empty(empty);
        Assert.Equal(Hlc.Zero, zero);
        Assert.False(ClocksJson.TryRead("not json", out _, out _));
        Assert.False(ClocksJson.TryRead("""{"Nonsense":"x"}""", out _, out _));
        Assert.False(ClocksJson.TryRead("[]", out _, out _));
    }
}
