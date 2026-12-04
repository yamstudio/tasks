using YamStudio.Theseus.Core.Sync;

namespace YamStudio.Theseus.Core.Tests.Sync;

public sealed class HlcTests
{
    private static readonly Guid DeviceA = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");
    private static readonly Guid DeviceB = Guid.Parse("bbbbbbbb-0000-0000-0000-000000000002");

    [Fact]
    public void Send_follows_wall_time_and_counts_within_a_millisecond()
    {
        var first = Hlc.Send(Hlc.Zero, 1000, DeviceA);
        var sameMillisecond = Hlc.Send(first, 1000, DeviceA);
        var later = Hlc.Send(sameMillisecond, 1005, DeviceA);

        Assert.Equal(new Hlc(1000, 0, DeviceA), first);
        Assert.Equal(new Hlc(1000, 1, DeviceA), sameMillisecond);
        Assert.Equal(new Hlc(1005, 0, DeviceA), later);
    }

    [Fact]
    public void Send_never_goes_backwards_when_the_wall_clock_does()
    {
        var first = Hlc.Send(Hlc.Zero, 5000, DeviceA);

        var next = Hlc.Send(first, 1000, DeviceA); // the phone's clock jumped back

        Assert.True(next > first);
    }

    [Fact]
    public void Receive_is_greater_than_both_the_local_and_the_remote_clock()
    {
        var local = new Hlc(2000, 3, DeviceA);
        var remote = new Hlc(2000, 7, DeviceB);

        var after = Hlc.Receive(local, remote, 1500, DeviceA);

        Assert.True(after > local);
        Assert.True(after > remote);
        Assert.Equal(DeviceA, after.DeviceId);
    }

    [Fact]
    public void A_remote_clock_far_ahead_pulls_the_local_clock_forward()
    {
        var after = Hlc.Receive(new Hlc(1000, 0, DeviceA), new Hlc(9000, 2, DeviceB), 1200, DeviceA);

        Assert.Equal(new Hlc(9000, 3, DeviceA), after);
    }

    [Fact]
    public void The_device_id_breaks_ties()
    {
        Assert.True(new Hlc(1000, 0, DeviceB) > new Hlc(1000, 0, DeviceA));
    }

    [Fact]
    public void The_string_form_round_trips_and_sorts_like_the_clock()
    {
        var clocks = new[]
        {
            new Hlc(1000, 0, DeviceA), new Hlc(1000, 0, DeviceB), new Hlc(1000, 15, DeviceA),
            new Hlc(999, 0xFFFFFF, DeviceB), new Hlc(1_764_806_400_000, 1, DeviceA), Hlc.Zero,
        };

        foreach (var clock in clocks)
        {
            Assert.Equal(clock, Hlc.Parse(clock.ToString()));
        }

        Assert.Equal(
            clocks.Order().Select(c => c.ToString()),
            clocks.Select(c => c.ToString()).Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData("")]
    [InlineData("not a clock")]
    [InlineData("0000000001000:000000:AAAAAAAA000000000000000000000001")] // upper-case device
    [InlineData("0000000001000:00000g:aaaaaaaa000000000000000000000001")]
    [InlineData("1000:0:aaaaaaaa000000000000000000000001")]
    public void Garbage_is_not_a_clock(string text)
    {
        Assert.False(Hlc.TryParse(text, out _));
    }

    [Fact]
    public void The_counter_has_a_ceiling()
    {
        var last = new Hlc(1000, Hlc.MaxCounter, DeviceA);

        Assert.Throws<InvalidOperationException>(() => Hlc.Send(last, 1000, DeviceA));
    }
}
