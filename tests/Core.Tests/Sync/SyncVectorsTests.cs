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

    private static JsonNode Load() => JsonNode.Parse(File.ReadAllText(VectorsPath()))!;

    /// <summary>One test case per vector, so a failure names the vector and the rest still run.</summary>
    public static TheoryData<string> VectorNames()
    {
        var names = new TheoryData<string>();
        foreach (var vector in Load()["vectors"]!.AsArray())
        {
            names.Add(vector!["name"]!.GetValue<string>());
        }

        return names;
    }

    [Theory]
    [MemberData(nameof(VectorNames))]
    public void The_c_sharp_core_matches_the_shared_vector(string name)
    {
        var vector = Load()["vectors"]!.AsArray().Single(v => v!["name"]!.GetValue<string>() == name)!;
        var (results, state) = Run(vector);
        var expect = vector["expect"];

        Assert.True(expect is not null, $"{name}: no expected result; run with UPDATE_VECTORS=1.");
        Assert.True(JsonNode.DeepEquals(expect!["results"], results), $"{name}: results {results.ToJsonString()}");
        Assert.True(JsonNode.DeepEquals(expect["state"], state), $"{name}: final state differs");
    }

    /// <summary>Does nothing unless <c>UPDATE_VECTORS=1</c>: then it rewrites the expected results from this core.</summary>
    [Fact]
    public void Rewrite_the_expected_results_when_asked()
    {
        if (Environment.GetEnvironmentVariable("UPDATE_VECTORS") != "1")
        {
            return;
        }

        var root = Load();
        foreach (var vector in root["vectors"]!.AsArray())
        {
            var (results, state) = Run(vector!);
            vector!["expect"] = new JsonObject { ["results"] = results, ["state"] = state };
        }

        File.WriteAllText(VectorsPath(), root.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
    }
}
