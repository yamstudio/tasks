using System.Runtime.InteropServices.JavaScript;

using YamStudio.Theseus.Core.Sync;

namespace YamStudio.Theseus.Wasm;

/// <summary>
/// The sync core as the browser sees it: strings in, strings out (the JSON of <see cref="SyncJson"/>).
/// No state lives here; the caller owns the replica and passes the current entity state with every call.
/// </summary>
public static partial class CoreExports
{
    /// <summary>
    /// Applies one operation to an entity state (or null for "does not exist yet") and returns the result as JSON.
    /// A malformed input never throws: it returns a Rejected result with the parse error as its detail.
    /// </summary>
    [JSExport("apply")]
    public static string Apply(string? stateJson, string opJson, double nowMillis)
    {
        EntityState? state = null;
        if (!string.IsNullOrEmpty(stateJson) && !SyncJson.TryReadState(stateJson, out state, out var stateError))
        {
            return Malformed($"state: {stateError}");
        }

        if (!SyncJson.TryReadOp(opJson, out var op, out var opError))
        {
            return Malformed($"op: {opError}");
        }

        return SyncJson.WriteResult(OpApplier.Apply(state, op!, new ApplyContext((long)nowMillis)));
    }

    /// <summary>
    /// The clock for the next local edit: after this device's last clock and the wall time. An empty last clock
    /// means a fresh device. Returns an empty string when an argument is malformed.
    /// </summary>
    [JSExport("tick")]
    public static string Tick(string lastClock, string deviceId, double nowMillis)
    {
        var parsed = Hlc.TryParse(lastClock, out var last);
        if ((lastClock.Length > 0 && !parsed) || !Guid.TryParse(deviceId, out var device))
        {
            return string.Empty;
        }

        return Hlc.Send(last, (long)nowMillis, device).ToString();
    }

    private static string Malformed(string detail) =>
        SyncJson.WriteResult(ApplyResult.Reject(RejectReason.InvalidOp, detail));
}
