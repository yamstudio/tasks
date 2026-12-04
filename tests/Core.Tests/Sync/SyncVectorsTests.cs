using System.Text.Json;
using System.Text.Json.Nodes;

using YamStudio.Theseus.Core.Sync;

namespace YamStudio.Theseus.Core.Tests.Sync;

/// <summary>
/// Runs <c>tests/vectors/apply.json</c> through the C# core. The WebAssembly build runs the same file
/// (<c>tests/wasm/vectors.test.mjs</c>), so the two implementations cannot drift apart unnoticed.
/// Set <c>UPDATE_VECTORS=1</c> to rewrite the expected results from the C# core after an intended rule change.
/// </summary>
public sealed class SyncVectorsTests
{
    private static string VectorsPath()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, "tests", "vectors", "apply.json");
            if (File.Exists(candidate))
            {
                return candidate;
            }
        }

        throw new FileNotFoundException("tests/vectors/apply.json not found above the test binaries.");
    }

    private static (JsonArray Results, JsonNode? State) Run(JsonNode vector)
    {
        var now = vector["now"]!.GetValue<long>();
        EntityState? state = null;
        var results = new JsonArray();
        foreach (var opNode in vector["ops"]!.AsArray())
        {
            Assert.True(SyncJson.TryReadOp(opNode!.ToJsonString(), out var op, out var error), error);
            var result = OpApplier.Apply(state, op!, new ApplyContext(now));
            results.Add($"{result.Status}/{result.Reason}");
            if (result.Status != ApplyStatus.Rejected)
            {
                state = result.State;
            }
        }

        return (results, state is null ? null : JsonNode.Parse(SyncJson.WriteState(state)));
    }

    [Fact]
    public void The_c_sharp_core_matches_the_shared_vectors()
    {
        var path = VectorsPath();
        var root = JsonNode.Parse(File.ReadAllText(path))!;
        var update = Environment.GetEnvironmentVariable("UPDATE_VECTORS") == "1";

        foreach (var vector in root["vectors"]!.AsArray())
        {
            var (results, state) = Run(vector!);
            if (update)
            {
                vector!["expect"] = new JsonObject { ["results"] = results, ["state"] = state };
                continue;
            }

            var name = vector!["name"]!.GetValue<string>();
            var expect = vector["expect"];
            Assert.True(expect is not null, $"{name}: no expected result; run with UPDATE_VECTORS=1.");
            Assert.True(JsonNode.DeepEquals(expect!["results"], results), $"{name}: results {results.ToJsonString()}");
            Assert.True(JsonNode.DeepEquals(expect["state"], state), $"{name}: final state differs");
        }

        if (update)
        {
            File.WriteAllText(path, root.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
        }
    }
}
