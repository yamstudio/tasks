using System.Text.RegularExpressions;

using YamStudio.Theseus.WebApi.Data;

namespace YamStudio.Theseus.WebApi.Tests;

public sealed partial class SchemaVersionTests
{
    // The server and the browser each carry the schema version; installed apps stop and ask for an update when they differ.
    [Fact]
    public void The_server_and_the_browser_agree_on_the_schema_version()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Theseus.slnx")))
        {
            dir = dir.Parent;
        }

        Assert.NotNull(dir);
        var wire = File.ReadAllText(Path.Combine(dir.FullName, "src", "UI", "src", "lib", "sync", "wire.ts"));
        var match = SchemaVersionPattern().Match(wire);

        Assert.True(match.Success, "SCHEMA_VERSION not found in wire.ts");
        Assert.Equal(Meta.CurrentSchemaVersion, int.Parse(match.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture));
    }

    [GeneratedRegex(@"export const SCHEMA_VERSION = (\d+);")]
    private static partial Regex SchemaVersionPattern();
}
