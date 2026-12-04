using System.Diagnostics.CodeAnalysis;
using System.Globalization;

namespace YamStudio.Theseus.Core.Sync;

/// <summary>
/// Hybrid logical clock value: wall milliseconds, a counter for events within the same millisecond, and the
/// device id as the final tiebreaker. Ordered by those three in that order. The string form is fixed width, so
/// ordinal string order equals clock order (the Clocks JSON column and SQL can compare it directly).
/// Pure: the current time is always passed in (docs/sync.md section 2).
/// </summary>
public readonly record struct Hlc(long WallMillis, int Counter, Guid DeviceId) : IComparable<Hlc>
{
    public const int MaxCounter = 0xFFFFFF;

    /// <summary>The smallest clock: what a never-written field has.</summary>
    public static Hlc Zero => default;

    public static bool operator <(Hlc left, Hlc right) => left.CompareTo(right) < 0;

    public static bool operator >(Hlc left, Hlc right) => left.CompareTo(right) > 0;

    public static bool operator <=(Hlc left, Hlc right) => left.CompareTo(right) <= 0;

    public static bool operator >=(Hlc left, Hlc right) => left.CompareTo(right) >= 0;

    public static Hlc Max(Hlc left, Hlc right) => left >= right ? left : right;

    /// <summary>The next clock for an event on this device, strictly greater than <paramref name="last"/>.</summary>
    public static Hlc Send(Hlc last, long nowMillis, Guid deviceId)
    {
        var wall = Math.Max(last.WallMillis, nowMillis);
        var counter = wall == last.WallMillis ? last.Counter + 1 : 0;
        return Make(wall, counter, deviceId);
    }

    /// <summary>The clock after receiving <paramref name="remote"/>: strictly greater than both inputs.</summary>
    public static Hlc Receive(Hlc local, Hlc remote, long nowMillis, Guid deviceId)
    {
        var wall = Math.Max(Math.Max(local.WallMillis, remote.WallMillis), nowMillis);
        int counter;
        if (wall == local.WallMillis && wall == remote.WallMillis)
        {
            counter = Math.Max(local.Counter, remote.Counter) + 1;
        }
        else if (wall == local.WallMillis)
        {
            counter = local.Counter + 1;
        }
        else if (wall == remote.WallMillis)
        {
            counter = remote.Counter + 1;
        }
        else
        {
            counter = 0;
        }

        return Make(wall, counter, deviceId);
    }

    public static Hlc Parse(string text) =>
        TryParse(text, out var value) ? value : throw new FormatException("Not a clock value.");

    public static bool TryParse([NotNullWhen(true)] string? text, out Hlc value)
    {
        value = default;
        if (text is null || text.Length != 13 + 1 + 6 + 1 + 32 || text[13] != ':' || text[20] != ':')
        {
            return false;
        }

        if (!long.TryParse(text.AsSpan(0, 13), NumberStyles.None, CultureInfo.InvariantCulture, out var wall)
            || !int.TryParse(text.AsSpan(14, 6), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var counter)
            || !Guid.TryParseExact(text.AsSpan(21), "N", out var device))
        {
            return false;
        }

        value = new Hlc(wall, counter, device);
        return value.ToString() == text; // reject non-canonical spellings
    }

    public int CompareTo(Hlc other)
    {
        var byWall = WallMillis.CompareTo(other.WallMillis);
        if (byWall != 0)
        {
            return byWall;
        }

        var byCounter = Counter.CompareTo(other.Counter);
        if (byCounter != 0)
        {
            return byCounter;
        }

        // Compare the "N" text, not Guid.CompareTo, so the order matches the string form.
        return string.CompareOrdinal(DeviceId.ToString("N"), other.DeviceId.ToString("N"));
    }

    public override string ToString() => string.Create(
        CultureInfo.InvariantCulture, $"{WallMillis:D13}:{Counter:X6}:{DeviceId:N}");

    private static Hlc Make(long wall, int counter, Guid deviceId)
    {
        if (counter > MaxCounter)
        {
            throw new InvalidOperationException("Clock counter exhausted within one millisecond.");
        }

        return new Hlc(wall, counter, deviceId);
    }
}
