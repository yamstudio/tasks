using System.Collections.Immutable;

using YamStudio.Theseus.Core.Sync;

namespace YamStudio.Theseus.Core.Tests.Sync;

public sealed class SyncJsonTests
{
    private static readonly Guid Phone = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");
    private static readonly Guid TaskId = Guid.Parse("11111111-0000-0000-0000-000000000001");
    private static readonly Guid ListId = Guid.Parse("22222222-0000-0000-0000-000000000001");
    private static readonly ApplyContext Now = new(NowMillis: 10_000);

    private static Op Create() =>
        Op.Create(
            Guid.NewGuid(), Phone, new Hlc(1000, 2, Phone), 0, EntityKind.Task, TaskId,
            ImmutableDictionary<Field, FieldValue>.Empty
                .Add(Field.ListId, FieldValue.Of(ListId))
                .Add(Field.Title, FieldValue.Of("Water the plants \"twice\" é"))
                .Add(Field.DueDate, FieldValue.Of(new DateOnly(2027, 3, 9))));

    [Fact]
    public void An_op_survives_a_round_trip_unchanged()
    {
        var ops = new[]
        {
            Create(),
            Op.Set(Guid.NewGuid(), Phone, new Hlc(2000, 0, Phone), 7, EntityKind.Task, TaskId, Field.Starred, FieldValue.Of(true)),
            Op.Set(Guid.NewGuid(), Phone, new Hlc(3000, 0, Phone), 0, EntityKind.Task, TaskId, Field.DueDate, FieldValue.Null),
            Op.Delete(Guid.NewGuid(), Phone, new Hlc(4000, 0, Phone), 0, EntityKind.Task, TaskId),
        };

        foreach (var op in ops)
        {
            var json = SyncJson.WriteOp(op);
            Assert.True(SyncJson.TryReadOp(json, out var back, out var error), error);
            Assert.Equal(json, SyncJson.WriteOp(back!)); // canonical: one value, one spelling
            Assert.Equal(op.Clock, back!.Clock);
            Assert.Equal(op.Kind, back.Kind);
            Assert.Equal(op.Value, back.Value);
        }
    }

    [Fact]
    public void A_state_survives_a_round_trip_unchanged()
    {
        var state = OpApplier.Apply(null, Create(), Now).State!;
        state = OpApplier.Apply(state, Op.Set(Guid.NewGuid(), Phone, new Hlc(2000, 0, Phone), 0, EntityKind.Task, TaskId, Field.Starred, FieldValue.Of(true)), Now).State!;

        var json = SyncJson.WriteState(state);

        Assert.True(SyncJson.TryReadState(json, out var back, out var error), error);
        Assert.Equal(state, back);
        Assert.Equal(json, SyncJson.WriteState(back!));
    }

    [Fact]
    public void A_result_names_its_status_and_carries_the_state()
    {
        var result = OpApplier.Apply(null, Create(), Now);

        var json = SyncJson.WriteResult(result);

        Assert.Contains("\"status\":\"Applied\"", json, StringComparison.Ordinal);
        Assert.Contains("\"state\":{", json, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("")]
    [InlineData("[]")]
    [InlineData("{}")]
    [InlineData("{\"kind\":\"Nope\"}")]
    [InlineData("not json")]
    public void Garbage_is_reported_as_an_error_not_thrown(string json)
    {
        Assert.False(SyncJson.TryReadOp(json, out var op, out var error));
        Assert.Null(op);
        Assert.NotEmpty(error);
        Assert.False(SyncJson.TryReadState(json, out _, out _));
    }

    [Fact]
    public void A_value_of_the_wrong_shape_is_refused()
    {
        var json = SyncJson.WriteOp(Create()).Replace("\"t\":\"date\",\"v\":\"2027-03-09\"", "\"t\":\"date\",\"v\":\"9 March\"", StringComparison.Ordinal);

        Assert.False(SyncJson.TryReadOp(json, out _, out var error));
        Assert.Contains("date", error, StringComparison.OrdinalIgnoreCase);
    }
}
