using System.Collections.Immutable;

using FsCheck;
using FsCheck.Fluent;

using YamStudio.Theseus.Core.Sync;

namespace YamStudio.Theseus.Core.Tests.Sync;

/// <summary>
/// Property tests (docs/sync.md section 10): whatever one to three devices do, in whatever order the operations
/// are delivered, with duplicates, every replica ends in the same state, and that state is what an independent
/// oracle (the greatest clock wins) predicts.
/// </summary>
public sealed class ConvergenceTests
{
    private static readonly Guid[] Devices =
    [
        Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001"),
        Guid.Parse("bbbbbbbb-0000-0000-0000-000000000002"),
        Guid.Parse("cccccccc-0000-0000-0000-000000000003"),
    ];

    private static readonly Guid TaskId = Guid.Parse("11111111-0000-0000-0000-000000000001");
    private static readonly ApplyContext Context = new(NowMillis: 1_000_000, MaxFutureDriftMillis: 1_000_000);

    /// <summary>One thing a device does: edit, delete, or sync with what it has seen. Small value domains force collisions.</summary>
    public sealed record Move(int Device, int Action, int Wall, int Pick);

    public sealed record Scenario(IReadOnlyList<Move> Moves, int Seed);

    private static Arbitrary<Scenario> Scenarios()
    {
        var move =
            from device in Gen.Choose(0, 2)
            from action in Gen.Choose(0, 9)
            from wall in Gen.Choose(0, 2)
            from pick in Gen.Choose(0, 3)
            select new Move(device, action, wall, pick);
        var scenario =
            from moves in Gen.ListOf(move)
            from seed in Gen.Choose(0, int.MaxValue - 1)
            select new Scenario(moves.ToList(), seed);
        return Arb.From(scenario);
    }

    /// <summary>Turns moves into the operations the devices would send: a create first, then edits, deletes and syncs.</summary>
    private static List<Op> Build(IReadOnlyList<Move> moves)
    {
        var last = new Hlc[3];
        var ops = new List<Op>();
        var seen = Hlc.Zero;
        long now = 10_000;

        var first = Hlc.Send(Hlc.Zero, now, Devices[0]);
        last[0] = first;
        seen = first;
        ops.Add(Op.Create(
            Guid.NewGuid(), Devices[0], first, 0, EntityKind.Task, TaskId,
            ImmutableDictionary<Field, FieldValue>.Empty
                .Add(Field.ListId, FieldValue.Of(Guid.Parse("22222222-0000-0000-0000-000000000001")))
                .Add(Field.Title, FieldValue.Of("start"))));

        foreach (var move in moves)
        {
            now += move.Wall; // often zero: devices act within the same millisecond
            var device = Devices[move.Device];
            if (move.Action >= 8)
            {
                last[move.Device] = Hlc.Receive(last[move.Device], seen, now, device); // sync: learn the greatest clock so far
                continue;
            }

            var clock = Hlc.Send(last[move.Device], now, device);
            last[move.Device] = clock;
            seen = Hlc.Max(seen, clock);
            ops.Add(move.Action == 7
                ? Op.Delete(Guid.NewGuid(), device, clock, 0, EntityKind.Task, TaskId)
                : Op.Set(Guid.NewGuid(), device, clock, 0, EntityKind.Task, TaskId, EditedField(move), EditedValue(move)));
        }

        return ops;
    }

    private static Field EditedField(Move move) => move.Action switch
    {
        0 => Field.Title,
        1 => Field.Notes,
        2 => Field.DueDate,
        3 => Field.Starred,
        4 => Field.CompletedAt,
        _ => Field.ListId,
    };

    private static FieldValue EditedValue(Move move) => move.Action switch
    {
        0 => FieldValue.Of("title " + move.Pick),
        1 => move.Pick == 0 ? FieldValue.Null : FieldValue.Of("note " + move.Pick),
        2 => move.Pick == 0 ? FieldValue.Null : FieldValue.Of(new DateOnly(2027, 1, move.Pick)),
        3 => FieldValue.Of(move.Pick % 2 == 0),
        4 => move.Pick == 0 ? FieldValue.Null : FieldValue.Of(new DateTime(2026, 12, 1, move.Pick, 0, 0, DateTimeKind.Utc)),
        _ => FieldValue.Of(Guid.Parse($"22222222-0000-0000-0000-00000000000{move.Pick + 1}")),
    };

    private static EntityState Fold(IEnumerable<Op> ops)
    {
        EntityState? state = null;
        foreach (var op in ops)
        {
            var result = OpApplier.Apply(state, op, Context);
            Assert.NotEqual(ApplyStatus.Rejected, result.Status);
            state = result.State;
        }

        return state!;
    }

    /// <summary>The create first (a device only edits what it has seen), the rest shuffled, some delivered twice.</summary>
    private static List<Op> Scramble(List<Op> ops, int seed)
    {
        var random = new Random(seed);
        var rest = ops.Skip(1).ToList();
        var delivery = new List<Op>(rest);
        delivery.AddRange(rest.Where(_ => random.Next(3) == 0));
        return [ops[0], .. delivery.OrderBy(_ => random.Next())];
    }

    [Fact]
    public void Any_delivery_order_with_duplicates_converges_to_the_same_state()
    {
        Prop.ForAll(Scenarios(), scenario =>
        {
            var ops = Build(scenario.Moves);
            var inOrder = Fold(ops);
            return inOrder.Equals(Fold(Scramble(ops, scenario.Seed)))
                && inOrder.Equals(Fold(Scramble(ops, scenario.Seed + 1)))
                && inOrder.Equals(Fold(ops.Concat(ops.Skip(1)))); // everything delivered twice
        }).QuickCheckThrowOnFailure();
    }

    [Fact]
    public void The_converged_state_is_what_the_greatest_clock_predicts()
    {
        Prop.ForAll(Scenarios(), scenario =>
        {
            var ops = Build(scenario.Moves);
            var state = Fold(Scramble(ops, scenario.Seed));

            foreach (var field in FieldRules.FieldsOf(EntityKind.Task))
            {
                var writers = ops.Where(o => WritesField(o, field)).ToList();
                var expected = writers.Count == 0
                    ? FieldRules.DefaultOf(field)
                    : Written(writers.MaxBy(o => o.Clock)!, field);
                if (!state.Get(field).Equals(expected))
                {
                    return false;
                }
            }

            var newest = ops.MaxBy(o => o.Clock)!;
            return state.IsDeleted == (newest.Kind == OpKind.Delete)
                && state.UpdatedAt == DateTimeOffset.FromUnixTimeMilliseconds(newest.Clock.WallMillis).UtcDateTime
                && state.CreatedAt == DateTimeOffset.FromUnixTimeMilliseconds(ops[0].Clock.WallMillis).UtcDateTime;
        }).QuickCheckThrowOnFailure();
    }

    [Fact]
    public void Applying_an_operation_twice_is_the_same_as_once()
    {
        Prop.ForAll(Scenarios(), scenario =>
        {
            var ops = Build(scenario.Moves);
            var state = Fold(ops);
            return ops.All(op => OpApplier.Apply(state, op, Context) is { Status: ApplyStatus.Unchanged } result && result.State!.Equals(state));
        }).QuickCheckThrowOnFailure();
    }

    [Fact]
    public void Two_devices_that_each_see_a_different_half_converge_after_exchanging_everything()
    {
        Prop.ForAll(Scenarios(), scenario =>
        {
            var ops = Build(scenario.Moves);
            var random = new Random(scenario.Seed);
            var rest = ops.Skip(1).ToList();
            var mine = rest.Where(_ => random.Next(2) == 0).ToList();
            var theirs = rest.Except(mine).ToList();
            var replicaA = Fold([ops[0], .. mine, .. theirs]);
            var replicaB = Fold([ops[0], .. theirs, .. mine]);
            return replicaA.Equals(replicaB);
        }).QuickCheckThrowOnFailure();
    }

    [Fact]
    public void Sent_and_received_clocks_only_move_forward_and_sort_like_their_text()
    {
        Prop.ForAll(Scenarios(), scenario =>
        {
            var clocks = Build(scenario.Moves).Select(o => o.Clock).ToList();
            var byClock = clocks.Order().Select(c => c.ToString());
            var byText = clocks.Select(c => c.ToString()).Order(StringComparer.Ordinal);
            return byClock.SequenceEqual(byText) && clocks.All(c => Hlc.Parse(c.ToString()) == c);
        }).QuickCheckThrowOnFailure();
    }

    private static bool WritesField(Op op, Field field) => op.Kind switch
    {
        OpKind.Create => op.Values!.ContainsKey(field),
        OpKind.Set => op.Field == field,
        _ => false,
    };

    private static FieldValue Written(Op op, Field field) => op.Kind == OpKind.Create ? op.Values![field] : op.Value!;
}
